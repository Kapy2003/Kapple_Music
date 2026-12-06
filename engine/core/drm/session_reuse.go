package drm

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var (
	errFairPlayTokenUnavailable = errors.New("Lossless is temporarily unavailable. Apple’s token service could not provide the required tokens.")
	errFairPlayInvalidAccount   = errors.New("Apple requires you to sign in again to use lossless.")
)

const (
	sessionMarkerName    = "session-ready"
	sessionMarkerReady   = "1"
	sessionMarkerPending = "pending"
	fairPlayRetryMessage = "Lossless is temporarily unavailable. Retrying…"
)

func hasNativeSession(baseDir string) bool {
	marker := readFile(filepath.Join(baseDir, sessionMarkerName))
	return marker == sessionMarkerReady || marker == sessionMarkerPending
}

func sessionTokenFilesAvailable(baseDir string) bool {
	marker, err := os.ReadFile(filepath.Join(baseDir, sessionMarkerName))
	// Older sessions exposed their token files without a marker. Retain that
	// behavior for AAC without granting FairPlay access.
	return os.IsNotExist(err) || (err == nil && strings.TrimSpace(string(marker)) == sessionMarkerReady)
}

func publishSessionReady(baseDir string) error {
	if err := writeDurable(filepath.Join(baseDir, sessionMarkerName), []byte(sessionMarkerReady)); err != nil {
		return fmt.Errorf("save Apple Music session marker: %w", err)
	}
	return nil
}

// retryFairPlayTokens retries only transient token errors. Once credentials
// have been accepted, retries reuse the saved native account.
func retryFairPlayTokens(ctx context.Context, delays []time.Duration, init func(reuse bool) error, onRetry func()) error {
	err := init(false)
	for _, delay := range delays {
		if !errors.Is(err, errFairPlayTokenUnavailable) {
			break
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		onRetry()
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		err = init(true)
	}
	return err
}
