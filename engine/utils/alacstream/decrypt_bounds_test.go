package alacstream

import (
	"bufio"
	"bytes"
	"testing"

	"github.com/itouakirai/mp4ff/mp4"
)

// A senc subsample that claims more protected bytes than the sample holds
// must return an error instead of panicking.
func TestCbcsDecryptSampleRejectsOversizedSubsample(t *testing.T) {
	rw := bufio.NewReadWriter(bufio.NewReader(&bytes.Buffer{}), bufio.NewWriter(&bytes.Buffer{}))
	tenc := &mp4.TencBox{DefaultCryptByteBlock: 1}
	patterns := []mp4.SubSamplePattern{{BytesOfClearData: 8, BytesOfProtectedData: 1000}}
	if err := cbcsDecryptSample(make([]byte, 64), rw, patterns, tenc); err == nil {
		t.Fatal("want an error for a subsample past the end of the sample")
	}
}

func TestCbcsDecryptSamplesRejectsShortSenc(t *testing.T) {
	rw := bufio.NewReadWriter(bufio.NewReader(&bytes.Buffer{}), bufio.NewWriter(&bytes.Buffer{}))
	senc := &mp4.SencBox{SubSamples: [][]mp4.SubSamplePattern{{}}}
	samples := make([]mp4.FullSample, 3)
	if err := cbcsDecryptSamples(samples, rw, &mp4.TencBox{}, senc); err == nil {
		t.Fatal("want an error when senc has fewer entries than samples")
	}
}

// Samples shorter than one AES block (< 16 bytes) are left clear in cbcs;
// sending a 4-byte zero length over the socket would collide with SwitchKeys.
func TestCbcsFullSubsampleDecryptSkipsSubBlockSample(t *testing.T) {
	var out bytes.Buffer
	rw := bufio.NewReadWriter(bufio.NewReader(&bytes.Buffer{}), bufio.NewWriter(&out))
	sample := []byte{1, 2, 3, 4, 5, 6, 7}
	if err := cbcsFullSubsampleDecrypt(sample, rw); err != nil {
		t.Fatalf("cbcsFullSubsampleDecrypt(<16B): %v", err)
	}
	rw.Flush()
	if out.Len() != 0 {
		t.Fatalf("wrote %d bytes on <16B clear sample (want 0 so SwitchKeys 0x00000000 is never emitted)", out.Len())
	}
}

// If DecryptFragment fails partway through a fragment, mdat bytes must stay
// uncorrupted so caller retries never double-decrypt earlier samples.
func TestDecryptFragmentRestoresMdatOnError(t *testing.T) {
	key := bytes.Repeat([]byte{0x11}, 16)
	iv := bytes.Repeat([]byte{0x22}, 16)
	init := mp4.CreateEmptyInit()
	init.AddEmptyTrack(44100, "audio", "en")
	if err := init.Moov.Trak.SetAACDescriptor(2, 44100); err != nil {
		t.Fatal(err)
	}
	ipd, err := mp4.InitProtect(init, key, iv, "cbcs", make(mp4.UUID, 16), nil)
	if err != nil {
		t.Fatal(err)
	}
	tracks, err := TransformInit(init)
	if err != nil {
		t.Fatal(err)
	}

	frag, err := mp4.CreateFragment(1, 1)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := frag.AddFullSample(mp4.FullSample{
			Sample: mp4.Sample{Dur: 1024, Size: 16},
			Data:   bytes.Repeat([]byte{byte(0x10 + i)}, 16),
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := mp4.EncryptFragment(frag, key, iv, ipd); err != nil {
		t.Fatal(err)
	}
	var raw bytes.Buffer
	if err := frag.Encode(&raw); err != nil {
		t.Fatal(err)
	}
	decFrag, _, err := ReadNextFragment(bufio.NewReader(&raw), 0)
	if err != nil {
		t.Fatal(err)
	}
	orig := append([]byte(nil), decFrag.Mdat.Data...)

	// Reply with 1 decrypted block for sample 0, then EOF on sample 1.
	var reply bytes.Buffer
	reply.Write(bytes.Repeat([]byte{0xAA}, 16))
	var sent bytes.Buffer
	rw := bufio.NewReadWriter(bufio.NewReader(&reply), bufio.NewWriter(&sent))
	if err := DecryptFragment(decFrag, tracks, rw); err == nil {
		t.Fatal("expected error when sample 1 hits EOF")
	}
	if !bytes.Equal(decFrag.Mdat.Data, orig) {
		t.Fatalf("mdat mutated after failed DecryptFragment: got %x, want %x", decFrag.Mdat.Data, orig)
	}
}

func TestCbcsDecryptSamplesAllowsNilSencForShortFullSample(t *testing.T) {
	rw := bufio.NewReadWriter(bufio.NewReader(&bytes.Buffer{}), bufio.NewWriter(&bytes.Buffer{}))
	// Less than 16 bytes -> clear tail under full-sample cbcs, no socket read needed.
	samples := []mp4.FullSample{{Data: []byte("clear-tail")}}
	if err := cbcsDecryptSamples(samples, rw, &mp4.TencBox{}, nil); err != nil {
		t.Fatalf("nil senc failed: %v", err)
	}
}
