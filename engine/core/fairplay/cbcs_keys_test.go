package fairplay

import (
	"bufio"
	"bytes"
	"testing"

	"engine/core/hls"
)

func TestEffectiveKeyURI(t *testing.T) {
	keys := []string{cbcsPrefetchKey, "skd://real", "", "", "skd://next", ""}
	for i, want := range []string{cbcsPrefetchKey, "skd://real", "skd://real", "skd://real", "skd://next", "skd://next"} {
		if got := effectiveKeyURI(keys, i); got != want {
			t.Errorf("fragment %d: %q, want %q", i, got, want)
		}
	}
	if got := effectiveKeyURI(keys, 99); got != "skd://next" {
		t.Errorf("past end: %q", got)
	}
	if got := effectiveKeyURI(nil, 3); got != "" {
		t.Errorf("no keys: %q", got)
	}
}

// A handshake on a fresh connection starts with the adamID length byte —
// never with SwitchKeys' four zero bytes, which the server would misread.
func TestSendKeyHandshakeBytes(t *testing.T) {
	var buf bytes.Buffer
	rw := bufio.NewReadWriter(bufio.NewReader(&bytes.Buffer{}), bufio.NewWriter(&buf))
	if err := sendKeyHandshake(rw, "1440833098", "skd://real"); err != nil {
		t.Fatal(err)
	}
	rw.Flush()
	// Exactly the wrapper's handle() header: [len][adamID][len][keyURI].
	want := append(append([]byte{10}, "1440833098"...), append([]byte{10}, "skd://real"...)...)
	if !bytes.Equal(buf.Bytes(), want) {
		t.Fatalf("handshake bytes = %q, want %q", buf.Bytes(), want)
	}

	buf.Reset()
	sendKeyHandshake(rw, "1440833098", cbcsPrefetchKey)
	rw.Flush()
	if buf.Bytes()[0] != 1 || buf.Bytes()[1] != '0' {
		t.Fatalf("prefetch key must be sent under adamID \"0\": %q", buf.Bytes())
	}
}

func TestSendFragKeyStartsWithFragmentZeroKey(t *testing.T) {
	var buf bytes.Buffer
	rw := bufio.NewReadWriter(bufio.NewReader(&bytes.Buffer{}), bufio.NewWriter(&buf))
	src := &cbcsSource{
		adamID:  "1440833098",
		keyURIs: []string{cbcsPrefetchKey, "skd://real"},
	}

	src.sendFragKey(0, rw)
	rw.Flush()
	want := append(append([]byte{1, '0'}, byte(len(cbcsPrefetchKey))), cbcsPrefetchKey...)
	if !bytes.Equal(buf.Bytes(), want) {
		t.Fatalf("fragment 0 key bytes = %q, want %q", buf.Bytes(), want)
	}

	buf.Reset()
	src.sendFragKey(1, rw)
	rw.Flush()
	wantReal := append([]byte{0, 0, 0, 0, byte(len(src.adamID))}, src.adamID...)
	// The playlist URI goes out bare, as upstream sends it: no ",<kid>" suffix.
	wantReal = append(wantReal, byte(len("skd://real")))
	wantReal = append(wantReal, "skd://real"...)
	if !bytes.Equal(buf.Bytes(), wantReal) {
		t.Fatalf("fragment 1 must switch away from sentinel first, got %q", buf.Bytes())
	}
}

// All key URIs declared in the playlist (including key rotations at seg >= 2) are preserved without mutating input.
func TestUpstreamKeyURIs(t *testing.T) {
	in := []string{cbcsPrefetchKey, "skd://real", "", "skd://later"}
	got := upstreamKeyURIs(in)
	want := []string{cbcsPrefetchKey, "skd://real", "", "skd://later"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("key %d = %q, want %q", i, got[i], want[i])
		}
	}
	got[1] = "mutated"
	if in[1] != "skd://real" {
		t.Fatal("upstreamKeyURIs must not share backing array with playlist slice")
	}
	if len(upstreamKeyURIs([]string{"skd://only"})) != 1 || len(upstreamKeyURIs(nil)) != 0 {
		t.Fatal("short inputs must keep their length")
	}
	if got := FirstAudioKeyURI(in); got != "skd://real" {
		t.Fatalf("FirstAudioKeyURI = %q", got)
	}
}

func TestCBCSSourceFromPastEnd(t *testing.T) {
	src := CBCSSeekableSource("1", nil, &hls.CBCSMedia{SegmentDurations: []float64{10, 10, 10}}, 0)
	skip, actual := src.SourceFrom(999)
	if s := skip.(*cbcsSkipSource); s.startFrag != 2 || actual != 20 {
		t.Fatalf("startFrag=%d actual=%.1f, want last segment (2) at 20.0", s.startFrag, actual)
	}
}

func TestSendSeekFragKeyHandlesRotationAndSkipsDuplicate(t *testing.T) {
	var buf bytes.Buffer
	rw := bufio.NewReadWriter(bufio.NewReader(&bytes.Buffer{}), bufio.NewWriter(&buf))
	src := &cbcsSkipSource{
		adamID:    "6839623927",
		keyURIs:   []string{cbcsPrefetchKey, "skd://k1", "skd://k1", "skd://k2"},
		startFrag: 1,
		startKey:  "skd://k1",
	}
	// Fragment 2 repeats k1: must not emit SwitchKeys.
	if err := src.sendSeekFragKey(2, rw); err != nil {
		t.Fatalf("seg 2: %v", err)
	}
	rw.Flush()
	if buf.Len() != 0 {
		t.Fatalf("expected no key switch for repeated key on seg 2, got %x", buf.Bytes())
	}
	// Fragment 3 rotates to k2: must switch keys and send k2.
	if err := src.sendSeekFragKey(3, rw); err != nil {
		t.Fatalf("seg 3: %v", err)
	}
	rw.Flush()
	if !bytes.Contains(buf.Bytes(), []byte("skd://k2")) {
		t.Fatalf("expected key switch to skd://k2 on seg 3, got %q", buf.Bytes())
	}
}
