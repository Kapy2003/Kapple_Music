package aacstream

import (
	"bytes"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	cdm "engine/utils/aacstream/cdm"

	"github.com/go-resty/resty/v2"
	"github.com/itouakirai/mp4ff/mp4"
	"google.golang.org/protobuf/proto"
)

func TestGetPSSHPreservesPaddedAndUnpaddedKID(t *testing.T) {
	kid := []byte("0123456789abcdef")
	padded := base64.StdEncoding.EncodeToString(kid)
	unpadded := base64.RawStdEncoding.EncodeToString(kid)

	for _, tc := range []struct {
		name string
		kid  string
	}{
		{name: "padded", kid: padded},
		{name: "unpadded", kid: unpadded},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pssh, err := getPSSH("", tc.kid)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := base64.StdEncoding.DecodeString(pssh)
			if err != nil {
				t.Fatal(err)
			}
			if len(raw) < 32 {
				t.Fatalf("generated init data is %d bytes, want at least 32", len(raw))
			}

			var header cdm.WidevineCencHeader
			if err := proto.Unmarshal(raw[32:], &header); err != nil {
				t.Fatal(err)
			}
			if len(header.KeyId) != 1 || string(header.KeyId[0]) != string(kid) {
				t.Fatalf("generated KID = %x, want %x", header.KeyId, kid)
			}
		})
	}
}

func TestGetPSSHRejectsInvalidKIDLength(t *testing.T) {
	short := base64.StdEncoding.EncodeToString([]byte("short"))
	if _, err := getPSSH("", short); err == nil {
		t.Fatal("getPSSH accepted a KID that is not 16 bytes")
	}
}

// A refused licence is reported with a sentinel so callers can tell a refusal from a request that failed in transit,
// and the message keeps its familiar form.
func TestAfterRequestMarksARefusedLicence(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"errorCode":-42604,"status":-1021}`))
	}))
	defer ts.Close()
	resp, err := resty.New().R().Get(ts.URL)
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = AfterRequest(resp)
	if !errors.Is(err, ErrLicenceRefused) {
		t.Fatalf("err = %v, want ErrLicenceRefused", err)
	}
	if want := "error in license response, code: -42604, status: -1021"; err.Error() != want {
		t.Errorf("message = %q, want %q", err.Error(), want)
	}
}

func TestPatchFragTfdtMultiTrunAndMissingTfdt(t *testing.T) {
	traf := &mp4.TrafBox{}
	tfhd := mp4.CreateTfhd(2)
	tfhd.Flags = 0x020000 // default-base-is-moof
	_ = traf.AddChild(tfhd)

	trun1 := &mp4.TrunBox{Flags: 0x0001 | 0x0100, DataOffset: 100}
	trun1.AddSample(mp4.NewSample(0, 1024, 16, 0))
	trun2 := &mp4.TrunBox{Flags: 0x0001 | 0x0100, DataOffset: 116}
	trun2.AddSample(mp4.NewSample(0, 2048, 16, 0))
	_ = traf.AddChild(trun1)
	_ = traf.AddChild(trun2)

	moof := &mp4.MoofBox{}
	_ = moof.AddChild(&mp4.MfhdBox{SequenceNumber: 1})
	_ = moof.AddChild(traf)
	frag := mp4.NewFragment()
	frag.AddChild(moof)

	oldSize := frag.Moof.Size()
	next := patchFragTfdt(frag, 48000, 48000)
	if next != 48000+3072 {
		t.Fatalf("next tfdt = %d, want %d", next, 48000+3072)
	}
	if frag.Moof.Traf.Tfdt == nil {
		t.Fatal("expected tfdt box to be inserted")
	}
	tfdtCount := 0
	for _, box := range frag.Moof.Traf.Children {
		if box.Type() == "tfdt" {
			tfdtCount++
		}
	}
	if tfdtCount != 1 {
		t.Fatalf("tfdt count = %d, want 1", tfdtCount)
	}
	diff := int32(frag.Moof.Size() - oldSize)
	if trun1.DataOffset != 100+diff || trun2.DataOffset != 116+diff {
		t.Fatalf("trun DataOffsets = (%d, %d), want (%d, %d)", trun1.DataOffset, trun2.DataOffset, 100+diff, 116+diff)
	}

	// Verify a traf with no trun still gets a tfdt child appended.
	emptyTraf := &mp4.TrafBox{}
	_ = emptyTraf.AddChild(mp4.CreateTfhd(2))
	emptyMoof := &mp4.MoofBox{}
	_ = emptyMoof.AddChild(&mp4.MfhdBox{SequenceNumber: 2})
	_ = emptyMoof.AddChild(emptyTraf)
	emptyFrag := mp4.NewFragment()
	emptyFrag.AddChild(emptyMoof)
	patchFragTfdt(emptyFrag, 96000, 48000)
	if emptyTraf.Tfdt == nil || len(emptyTraf.Children) != 2 {
		t.Fatalf("expected tfdt appended to trun-less traf, got children=%d tfdt=%v", len(emptyTraf.Children), emptyTraf.Tfdt)
	}
}

func TestSegmentCacheConcurrentPut(t *testing.T) {
	cache := newSegmentCache(4 * 1024 * 1024)
	cache.dir = t.TempDir()
	payload := []byte("segment-bytes-0123456789")
	const url = "https://example.invalid/seg.m4s"

	var wg sync.WaitGroup
	for i := range 16 {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			cache.Put(url, append(bytes.Clone(payload), byte(id)))
		}(i)
	}
	wg.Wait()

	got, ok := cache.Get(url)
	if !ok || len(got) != len(payload)+1 || !bytes.HasPrefix(got, payload) {
		t.Fatalf("unexpected cached payload after concurrent Put: ok=%v len=%d", ok, len(got))
	}
}
