package drm

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestFairPlayTokenRetries(t *testing.T) {
	tests := []struct {
		name     string
		outcomes []error
		want     error
		reuse    []bool
	}{
		{"recovery", []error{errFairPlayTokenUnavailable, nil}, nil, []bool{false, true}},
		{"bounded outage", []error{errFairPlayTokenUnavailable, errFairPlayTokenUnavailable, errFairPlayTokenUnavailable}, errFairPlayTokenUnavailable, []bool{false, true, true}},
		{"confirmed rejection", []error{errFairPlayTokenUnavailable, errFairPlayInvalidAccount}, errFairPlayInvalidAccount, []bool{false, true}},
		{"cancelled renewal", []error{ErrSignInCancelled}, ErrSignInCancelled, []bool{false}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var attempts []bool
			retries := 0
			err := retryFairPlayTokens(context.Background(), []time.Duration{0, 0}, func(reuse bool) error {
				attempts = append(attempts, reuse)
				return tt.outcomes[len(attempts)-1]
			}, func() { retries++ })
			if !errors.Is(err, tt.want) || !reflect.DeepEqual(attempts, tt.reuse) || retries != len(tt.reuse)-1 {
				t.Fatalf("got err=%v, attempts=%v and %d retries", err, attempts, retries)
			}
		})
	}
	if failure := ClassifySignInError(errFairPlayTokenUnavailable); failure.Kind != FailTokenUnavailable || failure.Message != errFairPlayTokenUnavailable.Error() {
		t.Fatalf("temporary outage was classified as an account failure: %+v", failure)
	}
}

func TestFairPlayRetryStopsWithSession(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	attempts := 0
	err := retryFairPlayTokens(ctx, []time.Duration{time.Hour}, func(reuse bool) error {
		attempts++
		return errFairPlayTokenUnavailable
	}, cancel)
	if !errors.Is(err, context.Canceled) || attempts != 1 {
		t.Fatalf("stopped retry returned %v after %d attempts", err, attempts)
	}
}

func TestSessionMarkerFollowsConfiguredDirectory(t *testing.T) {
	config := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", config)
	t.Setenv("AppData", config)
	legacy := filepath.Join(config, "adam", "drm", "files")
	if err := os.MkdirAll(filepath.Join(legacy, "mpl_db"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := publishSessionReady(legacy); err != nil {
		t.Fatal(err)
	}

	base := t.TempDir()
	s := NewSessionManager(base)
	if s.HasSession() || !NewSessionManager(legacy).HasSession() {
		t.Fatal("session marker must apply only to the directory that contains it")
	}
	for name, value := range map[string]string{
		sessionMarkerName: sessionMarkerPending, "MUSIC_TOKEN": "old", "STOREFRONT_ID": "US",
	} {
		if err := os.WriteFile(filepath.Join(base, name), []byte(value), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if !s.HasSession() || s.ReadMusicToken() != "" || s.ReadStorefrontID() != "" {
		t.Fatal("saved account must still be reusable while its old tokens are hidden")
	}
	if err := os.WriteFile(filepath.Join(base, "MUSIC_TOKEN"), []byte("new"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := publishSessionReady(base); err != nil {
		t.Fatal(err)
	}
	if got := s.ReadMusicToken(); got != "new" {
		t.Fatalf("published session reads %q, want new", got)
	}
}

func TestPublishSessionReadyReportsRenameFailure(t *testing.T) {
	base := t.TempDir()
	path := filepath.Join(base, sessionMarkerName)
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := publishSessionReady(base); err == nil {
		t.Fatal("publishing a marker over a directory succeeded")
	}
	if hasNativeSession(base) {
		t.Fatal("failed marker write advertised a reusable session")
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("failed marker write left a temporary file: %v", err)
	}
}
