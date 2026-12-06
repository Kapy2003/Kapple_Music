package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"engine/core/drm"
	"engine/core/media"
	"engine/core/pipeline"
	"engine/core/playback"
	"engine/core/prefetch"
	"engine/internal/ring"
	"engine/utils/ampapi"
)

type storefrontCatalogTransport func(*http.Request) (*http.Response, error)

func (f storefrontCatalogTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type storefrontProvider chan media.OpenRequest

func (p storefrontProvider) Open(ctx context.Context, req media.OpenRequest) (*media.Session, error) {
	select {
	case p <- req:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	return &media.Session{Kind: "song", Tracks: []media.Track{
		{
			Kind: pipeline.KindAudio, Codec: pipeline.CodecAAC,
			Open: func(context.Context) (*pipeline.Stream, error) {
				return &pipeline.Stream{Kind: pipeline.KindAudio, Codec: pipeline.CodecAAC}, nil
			},
		},
	}}, nil
}

func storefrontRequest(h http.HandlerFunc, method, url, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h(w, httptest.NewRequest(method, url, strings.NewReader(body)))
	return w
}

func TestWebAccountStorefrontRouting(t *testing.T) {
	provider := make(storefrontProvider, 4)
	done := make(chan prefetch.Event, 4)
	epoch := newEpochManager()
	dir := t.TempDir()
	s := &APIServer{
		session:     drm.NewSessionManager(dir),
		pm:          playback.NewWithProvider(provider),
		openLatency: ring.New(10),
		openCB:      newCircuitBreaker(3, time.Minute),
		events:      newEventBus(epoch),
	}
	s.scheduler = prefetch.NewScheduler(s.pm, s.token, s.musicUserToken, func(ev prefetch.Event) {
		if ev.Kind == prefetch.EventJobDone {
			done <- ev
		}
	}, 1)
	t.Cleanup(s.scheduler.Stop)

	var catalogPath string
	client := artworkClient
	artworkClient = &http.Client{Transport: storefrontCatalogTransport(func(r *http.Request) (*http.Response, error) {
		catalogPath = r.URL.Path
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"data":[]}`))}, nil
	})}
	t.Cleanup(func() { artworkClient = client })
	catalog := func(query, want string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/catalog/artists/123"+query, nil)
		req.SetPathValue("id", "123")
		w := httptest.NewRecorder()
		s.handleCatalogArtist(w, req)
		if w.Code != http.StatusOK || catalogPath != want {
			t.Fatalf("catalog response %d, upstream path %q, want 200 and %q", w.Code, catalogPath, want)
		}
	}
	handoff := func(body string, status int) {
		t.Helper()
		w := storefrontRequest(s.handleLibraryToken, http.MethodPost, "/api/v1/library/token", body)
		if w.Code != status {
			t.Fatalf("token handoff returned %d, want %d: %s", w.Code, status, w.Body)
		}
	}
	open := func(asset, want string) {
		t.Helper()
		w := storefrontRequest(s.handleCreatePlayback, http.MethodPost, "/api/v1/playback", `{"assetId":"`+asset+`"}`)
		var sess playback.Session
		if w.Code != http.StatusCreated || json.Unmarshal(w.Body.Bytes(), &sess) != nil || sess.Storefront != want {
			t.Fatalf("playback returned %d, want 201 and storefront %q: %s", w.Code, want, w.Body)
		}
	}
	checkProvider := func(sf, mut string) {
		t.Helper()
		select {
		case req := <-provider:
			if req.Storefront != sf || req.MUT != mut {
				t.Fatalf("provider received storefront %q and token %q, want %q and %q", req.Storefront, req.MUT, sf, mut)
			}
		default:
			t.Fatal("provider did not open the track")
		}
	}
	warm := func(asset string, status int) {
		t.Helper()
		w := storefrontRequest(s.handlePlaybackContext, http.MethodPut, "/api/v1/playback/context", `{"tracks":[{"assetId":"`+asset+`"}]}`)
		if w.Code != status {
			t.Fatalf("prewarm returned %d, want %d: %s", w.Code, status, w.Body)
		}
		if status == http.StatusAccepted {
			select {
			case <-done:
			case <-time.After(3 * time.Second):
				t.Fatal("prewarm job did not finish")
			}
		}
	}

	var headers http.Header
	fakeApple(t, http.StatusOK, `{"data":[]}`, &headers, nil)
	w := storefrontRequest(s.handleCreatePlayback, http.MethodPost, "/api/v1/playback",
		`{"assetId":"cold","storefront":"in","token":"dev","mediaUserToken":"cold-start"}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("cold-start playback returned %d: %s", w.Code, w.Body)
	}
	checkProvider("in", "cold-start")
	w = storefrontRequest(s.recommendationsHandler(ampapi.KindRecommendations), http.MethodGet, "/api/v1/recommendations", "")
	if w.Code != http.StatusOK || headers.Get("Music-User-Token") != "cold-start" {
		t.Fatalf("cold-start recommendations returned %d: %s", w.Code, w.Body)
	}

	handoff(`{"developerToken":"dev","musicUserToken":"india","storefront":"IN"}`, http.StatusOK)
	catalog("", "/v1/catalog/in/artists/123")
	catalog("?sf=JP", "/v1/catalog/jp/artists/123")
	warm("123", http.StatusAccepted)
	checkProvider("in", "india")
	open("123", "in")
	if len(provider) != 0 {
		t.Fatal("playback opened a second session instead of using the Indian prewarm")
	}

	warm("456", http.StatusAccepted)
	checkProvider("in", "india")
	handoff(`{"musicUserToken":"britain","storefront":"GB"}`, http.StatusOK)
	handoff(`{"musicUserToken":"invalid","storefront":"../us"}`, http.StatusBadRequest)
	w = storefrontRequest(s.handleCreatePlayback, http.MethodPost, "/api/v1/playback",
		`{"assetId":"explicit","storefront":"in","mediaUserToken":"old-account"}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("playback with request credentials returned %d: %s", w.Code, w.Body)
	}
	checkProvider("in", "old-account")
	catalog("", "/v1/catalog/gb/artists/123")
	open("456", "gb")
	checkProvider("gb", "britain")

	s.catalogStorefront = "ca"
	handoff(`{"musicUserToken":"another-account"}`, http.StatusOK)
	catalog("", "/v1/catalog/ca/artists/123")
	warm("789", http.StatusNoContent)
	w = storefrontRequest(s.handleCreatePlayback, http.MethodPost, "/api/v1/playback", `{"assetId":"789"}`)
	if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "storefront unavailable") {
		t.Fatalf("regionless playback returned %d: %s", w.Code, w.Body)
	}
	if err := os.WriteFile(filepath.Join(dir, "STOREFRONT_ID"), []byte("143467-2,31\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	open("native-fallback", "143467")
	checkProvider("143467", "another-account")

	handoff(`{"musicUserToken":"","storefront":"gb"}`, http.StatusOK)
	if mut, sf := s.webSessionTokens(); mut != "" || sf != "" {
		t.Fatalf("cleared web session still has token %q or storefront %q", mut, sf)
	}
}

func TestNativeAndConfiguredCatalogStorefront(t *testing.T) {
	dir := t.TempDir()
	s := &APIServer{session: drm.NewSessionManager(dir), catalogStorefront: "ca"}
	catalog := func(want string, status int) {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/v1/catalog/artists/123", nil)
		r.SetPathValue("id", "123")
		w := httptest.NewRecorder()
		sf, _, ok := s.catalogParams(w, r)
		if w.Code != status || sf != want || ok != (status == http.StatusOK) {
			t.Fatalf("catalog resolution returned %d and %q, want %d and %q: %s", w.Code, sf, status, want, w.Body)
		}
	}
	catalog("ca", http.StatusOK)
	s.catalogStorefront = ""
	catalog("", http.StatusBadRequest)

	for name, contents := range map[string]string{"MUSIC_TOKEN": "native-fixture", "STOREFRONT_ID": "143467-2,31\n"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	catalog("143467", http.StatusOK)
	if got := s.session.ReadStorefrontID(); got != "143467-2,31" {
		t.Fatalf("native storefront = %q, want raw ID with suffix", got)
	}
	s.setWebSession("india", "in")
	catalog("in", http.StatusOK)
	s.setWebSession("another-account", "")
	catalog("143467", http.StatusOK)
}
