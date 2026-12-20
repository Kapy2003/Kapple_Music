package main

import (
	"context"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"engine/core/diskcache"
	"engine/core/media"
	"engine/core/pipeline"
	"engine/core/playback"
)

func TestInvalidateALACCacheRemovesOnlyALACFilesOnce(t *testing.T) {
	dir := t.TempDir()
	keep := []string{"123-aac.m4a", "456.mp4", "notes.txt"}
	drop := []string{"123-alac.m4a", "789-alac.m4a"}
	for _, n := range append(append([]string{}, keep...), drop...) {
		os.WriteFile(filepath.Join(dir, n), []byte("x"), 0o600)
	}
	os.WriteFile(filepath.Join(dir, "in-progress-alac.m4a.tmp"), []byte("x"), 0o600)

	invalidateALACCacheIfStale(dir)

	for _, n := range drop {
		if _, err := os.Stat(filepath.Join(dir, n)); !os.IsNotExist(err) {
			t.Errorf("%s from an older decrypt path must be deleted", n)
		}
	}
	for _, n := range append(keep, "in-progress-alac.m4a.tmp") {
		if _, err := os.Stat(filepath.Join(dir, n)); err != nil {
			t.Errorf("%s must be kept: %v", n, err)
		}
	}
	ver, _ := os.ReadFile(filepath.Join(dir, ".alac_ver"))
	if strings.TrimSpace(string(ver)) != alacCacheVersion {
		t.Fatalf("version marker = %q, want %q", ver, alacCacheVersion)
	}

	// Files committed after the migration survive later startups.
	fresh := filepath.Join(dir, "999-alac.m4a")
	os.WriteFile(fresh, []byte("x"), 0o600)
	invalidateALACCacheIfStale(dir)
	if _, err := os.Stat(fresh); err != nil {
		t.Fatalf("a current-version cache file was deleted on the next start: %v", err)
	}
}

func TestInvalidateALACCacheToleratesMissingDir(t *testing.T) {
	invalidateALACCacheIfStale(filepath.Join(t.TempDir(), "absent"))
}

// Without libvlc every VLC endpoint must answer 503, not panic on a nil player.
func TestVLCEndpointsWithoutLibVLC(t *testing.T) {
	s := &APIServer{}
	for name, h := range map[string]http.HandlerFunc{
		"load":   s.handleVLCLoad,
		"pause":  s.handleVLCPause,
		"resume": s.handleVLCResume,
		"time":   s.handleVLCTime,
		"seek":   s.handleVLCSeek,
		"stop":   s.handleVLCStop,
		"volume": s.handleVLCVolume,
	} {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodPost, "/api/v1/vlc/"+name, strings.NewReader(`{"volume":50}`)))
		if rec.Code != http.StatusServiceUnavailable {
			t.Errorf("%s: status %d, want 503", name, rec.Code)
		}
	}
}

type precacheTestSource struct {
	started chan struct{}
	release chan struct{}
	payload []byte
}

func (s *precacheTestSource) Stream(ctx context.Context, w io.Writer) error {
	close(s.started)
	select {
	case <-s.release:
	case <-ctx.Done():
		return ctx.Err()
	}
	_, err := w.Write(s.payload)
	return err
}

type precacheTestProvider struct{ src *precacheTestSource }

func (p *precacheTestProvider) Open(context.Context, media.OpenRequest) (*media.Session, error) {
	return &media.Session{
		Kind: "song",
		Tracks: []media.Track{{
			Kind:  pipeline.KindAudio,
			Codec: pipeline.CodecALAC,
			Open: func(context.Context) (*pipeline.Stream, error) {
				return &pipeline.Stream{Kind: pipeline.KindAudio, Codec: pipeline.CodecALAC, Source: p.src}, nil
			},
		}},
	}, nil
}

func TestPrecacheDownloadIsReadableByVLC(t *testing.T) {
	dc, err := diskcache.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	src := &precacheTestSource{
		started: make(chan struct{}),
		release: make(chan struct{}),
		payload: []byte("alac stream bytes"),
	}
	s := &APIServer{
		pm:          playback.NewWithProvider(&precacheTestProvider{src: src}),
		diskCache:   dc,
		alac:        newALACGate(),
		shutdownCtx: ctx,
	}
	sess, err := s.pm.Open(ctx, playback.OpenRequest{AssetID: "precache-vlc", Lossless: true})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/playback/"+sess.ID+"/precache", nil)
	req.SetPathValue("id", sess.ID)
	rec := httptest.NewRecorder()
	s.handlePlaybackPrecache(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("precache status = %d, body=%s", rec.Code, rec.Body.String())
	}
	select {
	case <-src.started:
	case <-time.After(2 * time.Second):
		t.Fatal("precache download did not start")
	}
	released := false
	defer func() {
		if !released {
			close(src.release)
		}
	}()
	source, err := s.openVLCSource(sess.ID, sess.AssetID, sess.Codec)
	if err != nil {
		t.Fatalf("openVLCSource: %v", err)
	}
	if source == nil {
		t.Fatal("openVLCSource returned nil during precache; VLC would fall back to the HTTP endpoint")
	}
	released = true
	close(src.release)
	got, err := io.ReadAll(source)
	source.Close()
	if err != nil {
		t.Fatalf("read precache source: %v", err)
	}
	if string(got) != string(src.payload) {
		t.Fatalf("precache source bytes = %q, want %q", got, src.payload)
	}
	f, ok := dc.Get(sess.AssetID, sess.Codec)
	if !ok {
		t.Fatal("precache did not commit the cache file")
	}
	defer f.Close()
	cached, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	if string(cached) != string(src.payload) {
		t.Fatalf("committed cache = %q, want %q", cached, src.payload)
	}
}

func TestOpenVLCSourceWithoutCacheFails(t *testing.T) {
	s := &APIServer{}
	src, err := s.openVLCSource("session", "asset", "alac")
	if err == nil {
		t.Fatal("openVLCSource without a disk cache returned no error")
	}
	if src != nil {
		src.Close()
		t.Fatal("openVLCSource without a disk cache returned a source")
	}
}

func TestHandshakeNoiseFilterDropsOnlyEOFHandshakes(t *testing.T) {
	var buf strings.Builder
	prev := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(prev)
	f := handshakeNoiseFilter{}
	f.Write([]byte("2026/10/13 http: TLS handshake error from 127.0.0.1:45758: EOF\n"))
	if buf.Len() != 0 {
		t.Fatalf("EOF handshake noise was logged: %q", buf.String())
	}
	f.Write([]byte("2026/10/13 http: TLS handshake error from 127.0.0.1:1: tls: bad certificate\n"))
	f.Write([]byte("2026/10/13 http: panic serving 127.0.0.1:1: boom\n"))
	if !strings.Contains(buf.String(), "bad certificate") || !strings.Contains(buf.String(), "panic serving") {
		t.Fatalf("real server errors must pass through: %q", buf.String())
	}
}
