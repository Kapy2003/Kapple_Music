package prefetch

import (
	"testing"
	"time"

	"engine/internal/ring"
)

// ── Jobs map pruning ──────────────────────────────────────────────────────────

func TestCheckJobDone_PrunesCompletedJob(t *testing.T) {
	job := &WarmJob{
		ID:        "test-job-1",
		Total:     1,
		CreatedAt: time.Now(),
		cancel:    func() {},
	}
	job.mu.Lock()
	job.Cached = 1
	job.mu.Unlock()

	s := &Scheduler{
		jobs:       map[string]*WarmJob{"test-job-1": job},
		dedup:      make(map[prewarmKey]bool),
		preWarmed:  make(map[prewarmKey]preWarmedEntry),
		wq:         newWorkQueue(),
		latencies:  ring.New(10),
		queueWaits: ring.New(10),
	}

	s.checkJobDone(job)

	s.mu.RLock()
	_, stillPresent := s.jobs[job.ID]
	s.mu.RUnlock()

	if stillPresent {
		t.Fatal("checkJobDone should prune a completed job from s.jobs")
	}
}

func TestCheckJobDone_DoesNotPruneIncompleteJob(t *testing.T) {
	job := &WarmJob{
		ID:        "test-job-2",
		Total:     2,
		CreatedAt: time.Now(),
		cancel:    func() {},
	}
	// Only 1 of 2 done — still in-flight.
	job.mu.Lock()
	job.Cached = 1
	job.mu.Unlock()

	s := &Scheduler{
		jobs:       map[string]*WarmJob{"test-job-2": job},
		dedup:      make(map[prewarmKey]bool),
		preWarmed:  make(map[prewarmKey]preWarmedEntry),
		wq:         newWorkQueue(),
		latencies:  ring.New(10),
		queueWaits: ring.New(10),
	}

	s.checkJobDone(job)

	s.mu.RLock()
	_, stillPresent := s.jobs[job.ID]
	s.mu.RUnlock()

	if !stillPresent {
		t.Fatal("checkJobDone must NOT prune an incomplete job")
	}
}

// ── TakePreWarmed ─────────────────────────────────────────────────────────────

func TestTakePreWarmed_ExpiredReturnsNotFound(t *testing.T) {
	s := &Scheduler{
		token:      func() string { return "" },
		mut:        func() string { return "" },
		preWarmed:  map[prewarmKey]preWarmedEntry{},
		wq:         newWorkQueue(),
		latencies:  ring.New(10),
		queueWaits: ring.New(10),
	}
	s.preWarmed[prewarmKey{assetID: "asset1", storefront: "us"}] = preWarmedEntry{
		sessionID: "sess-1",
		expiresAt: time.Now().Add(-time.Hour), // already expired
	}

	id, ok := s.TakePreWarmed("asset1", "us", false)
	if ok {
		t.Errorf("expected ok=false for expired entry, got sessionID=%q", id)
	}
	if id != "" {
		t.Errorf("expected empty sessionID for expired entry, got %q", id)
	}
}

func TestTakePreWarmed_ValidReturnsSession(t *testing.T) {
	s := &Scheduler{
		preWarmed:  map[prewarmKey]preWarmedEntry{},
		wq:         newWorkQueue(),
		latencies:  ring.New(10),
		queueWaits: ring.New(10),
	}
	s.preWarmed[prewarmKey{assetID: "asset2", storefront: "us"}] = preWarmedEntry{
		sessionID: "sess-2",
		expiresAt: time.Now().Add(time.Hour),
	}

	id, ok := s.TakePreWarmed("asset2", "us", false)
	if !ok {
		t.Fatal("expected ok=true for valid entry")
	}
	if id != "sess-2" {
		t.Errorf("expected sessionID %q, got %q", "sess-2", id)
	}
	// Must be consumed on first successful take.
	_, ok2 := s.TakePreWarmed("asset2", "us", false)
	if ok2 {
		t.Error("TakePreWarmed must consume the entry — second call must return ok=false")
	}
}

func TestTakePreWarmed_RequiresMatchingStorefrontAndQuality(t *testing.T) {
	expiresAt := time.Now().Add(time.Hour)
	s := &Scheduler{
		preWarmed: map[prewarmKey]preWarmedEntry{
			{assetID: "song", storefront: "us"}:                 {sessionID: "us-aac", expiresAt: expiresAt},
			{assetID: "song", storefront: "gb", lossless: true}: {sessionID: "gb-lossless", expiresAt: expiresAt},
		},
	}
	if id, ok := s.TakePreWarmed("song", "us", true); ok {
		t.Errorf("unexpected session for US lossless: %q", id)
	}
	if id, ok := s.TakePreWarmed("song", "gb", false); ok {
		t.Errorf("unexpected session for GB AAC: %q", id)
	}
	if id, ok := s.TakePreWarmed("song", "gb", true); !ok || id != "gb-lossless" {
		t.Errorf("GB lossless session = %q, %v", id, ok)
	}
	if id, ok := s.TakePreWarmed("song", "us", false); !ok || id != "us-aac" {
		t.Errorf("US AAC session = %q, %v", id, ok)
	}
}

func TestTakePreWarmed_MissingReturnsNotFound(t *testing.T) {
	s := &Scheduler{
		preWarmed:  map[prewarmKey]preWarmedEntry{},
		wq:         newWorkQueue(),
		latencies:  ring.New(10),
		queueWaits: ring.New(10),
	}
	_, ok := s.TakePreWarmed("nonexistent", "us", false)
	if ok {
		t.Error("TakePreWarmed must return ok=false for missing asset")
	}
}
