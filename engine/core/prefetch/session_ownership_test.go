package prefetch

import (
	"context"
	"errors"
	"testing"
	"time"

	"engine/core/media"
	"engine/core/pipeline"
	"engine/core/playback"
)

type okProvider struct {
	beforeOpen func(context.Context)
}

func (p okProvider) Open(ctx context.Context, _ media.OpenRequest) (*media.Session, error) {
	if p.beforeOpen != nil {
		p.beforeOpen(ctx)
	}
	return &media.Session{Kind: "song", Tracks: []media.Track{{
		Kind: pipeline.KindAudio, Codec: pipeline.CodecAAC,
		Open: func(context.Context) (*pipeline.Stream, error) {
			return &pipeline.Stream{Kind: pipeline.KindAudio, Codec: pipeline.CodecAAC}, nil
		},
	}}}, nil
}

func waitPreWarmed(t *testing.T, s *Scheduler, asset string) preWarmedEntry {
	t.Helper()
	key := prewarmKey{assetID: asset, storefront: "us"}
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		s.mu.RLock()
		e, ok := s.preWarmed[key]
		s.mu.RUnlock()
		if ok {
			return e
		}
	}
	t.Fatal("track never pre-warmed")
	return preWarmedEntry{}
}

// Prefetch of a track playback already opened must not capture (and later
// release) playback's session.
func TestPrefetchNeverReleasesPlaybackSession(t *testing.T) {
	pm := playback.NewWithProvider(okProvider{})
	s := NewScheduler(pm, func() string { return "t" }, func() string { return "m" }, nil, 1)
	t.Cleanup(s.Stop)

	playing, err := pm.Open(context.Background(), playback.OpenRequest{AssetID: "Y", Storefront: "us"})
	if err != nil {
		t.Fatal(err)
	}
	var p ContextPayload
	p.Context.Reason = "album-open"
	p.Tracks = []TrackItem{{AssetID: "Y", Storefront: "us"}}
	s.Submit(p)

	e := waitPreWarmed(t, s, "Y")
	if e.sessionID == playing.ID {
		t.Fatal("prefetch captured the playback session")
	}
	s.mu.Lock()
	e.expiresAt = time.Now().Add(-time.Second)
	s.preWarmed[prewarmKey{assetID: "Y", storefront: "us"}] = e
	s.mu.Unlock()
	s.PruneExpiredPreWarmed()

	if _, ok := pm.GetSession(playing.ID); !ok {
		t.Fatal("pruning pre-warmed sessions deleted the session the user is playing")
	}
	if _, ok := pm.GetSession(e.sessionID); ok {
		t.Fatal("pruning left the expired pre-warmed session open")
	}
}

func TestRewarmKeepsLosslessTier(t *testing.T) {
	pm := playback.NewWithProvider(okProvider{})
	s := NewScheduler(pm, func() string { return "t" }, func() string { return "m" }, nil, 1)
	t.Cleanup(s.Stop)
	s.rewarm(prewarmKey{assetID: "L", storefront: "us", lossless: true})
	id, ok := s.TakePreWarmed("L", "us", true)
	if !ok {
		t.Fatal("re-warmed lossless session was stored as AAC and rejected")
	}
	pm.Release(id)
}

func TestCancelledWarmPreservesPreviousSession(t *testing.T) {
	opening := make(chan struct{})
	opens := 0
	pm := playback.NewWithProvider(okProvider{beforeOpen: func(ctx context.Context) {
		opens++
		if opens == 2 {
			close(opening)
			<-ctx.Done()
			// Simulate an Open that returns successfully as cancellation arrives.
		}
	}})
	done := make(chan struct{}, 2)
	s := NewScheduler(pm, func() string { return "t" }, func() string { return "m" }, func(ev Event) {
		if ev.Kind == EventJobDone {
			done <- struct{}{}
		}
	}, 1)
	t.Cleanup(s.Stop)
	freed := make(chan string, 2)
	pm.SetReleaseHook(func(id string) { freed <- id })

	payload := ContextPayload{Tracks: []TrackItem{{AssetID: "track", Storefront: "us"}}}
	s.Submit(payload)
	waitForWarmSignal(t, done, "first warm job to finish")
	previous := waitPreWarmed(t, s, "track")
	id := s.Submit(payload)
	waitForWarmSignal(t, opening, "replacement session to start opening")
	if !s.Cancel(id) {
		t.Fatal("replacement job was not cancellable")
	}
	waitForWarmSignal(t, done, "cancelled warm job to finish")

	claimed, ok := s.TakePreWarmed("track", "us", false)
	if !ok || claimed != previous.sessionID {
		t.Fatalf("claimed %q after cancellation, want original session %q", claimed, previous.sessionID)
	}
	defer pm.Release(claimed)
	select {
	case id := <-freed:
		if id == claimed {
			t.Fatal("cancelled replacement released the original session")
		}
	default:
		t.Fatal("cancelled replacement session was not released")
	}
}

func TestStopReleasesOnlyUnclaimedPreWarmedSessions(t *testing.T) {
	pm := playback.NewWithProvider(okProvider{})
	done := make(chan struct{}, 1)
	s := NewScheduler(pm, func() string { return "t" }, func() string { return "m" }, func(ev Event) {
		if ev.Kind == EventJobDone {
			done <- struct{}{}
		}
	}, 1)
	t.Cleanup(s.Stop)
	s.Submit(ContextPayload{Tracks: []TrackItem{{AssetID: "claimed"}, {AssetID: "unclaimed"}}})
	waitForWarmSignal(t, done, "warm job to finish")
	unclaimed := waitPreWarmed(t, s, "unclaimed")
	claimed, ok := s.TakePreWarmed("claimed", "us", false)
	if !ok {
		t.Fatal("could not claim the pre-warmed session")
	}
	defer pm.Release(claimed)

	s.Stop()
	if _, ok := pm.GetSession(claimed); !ok {
		t.Fatal("shutdown released the claimed session")
	}
	if _, ok := pm.GetSession(unclaimed.sessionID); ok || s.PrewarmCount() != 0 {
		t.Fatal("shutdown left the unclaimed session open")
	}
}

func TestRewarmCannotPublishAfterStop(t *testing.T) {
	opening := make(chan struct{})
	resume := make(chan struct{})
	pm := playback.NewWithProvider(okProvider{beforeOpen: func(context.Context) {
		close(opening)
		<-resume
	}})
	freed := make(chan string, 1)
	pm.SetReleaseHook(func(id string) { freed <- id })
	s := NewScheduler(pm, func() string { return "t" }, func() string { return "m" }, nil, 1)
	t.Cleanup(s.Stop)
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.rewarm(prewarmKey{assetID: "track", storefront: "us"})
	}()
	waitForWarmSignal(t, opening, "re-warm to start opening")
	s.Stop()
	close(resume)
	waitForWarmSignal(t, done, "re-warm to finish")
	if s.PrewarmCount() != 0 || len(freed) != 1 {
		t.Fatal("re-warm that finished after shutdown did not release its session")
	}
}

func waitForWarmSignal(t *testing.T, signal <-chan struct{}, what string) {
	t.Helper()
	select {
	case <-signal:
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for %s", what)
	}
}

func TestQueueDepthBoundedAndJobsAccounted(t *testing.T) {
	// No workers: nothing drains the queue, as when workers yield to playback.
	s := &Scheduler{
		pm: nil, token: func() string { return "" }, mut: func() string { return "" },
		jobs: map[string]*WarmJob{},
		wq:   newWorkQueue(),
	}
	var p ContextPayload
	p.Context.Reason = "album-open"
	for i := range 25 {
		p.Tracks = append(p.Tracks, TrackItem{AssetID: string(rune('a' + i)), Signals: TrackSignals{PlayCount: i}})
	}
	var ids []string
	for range 40 { // 40 × 25 = 1000 items
		ids = append(ids, s.Submit(p))
	}
	if d := s.wq.depth(); d != maxQueueDepth {
		t.Fatalf("queue depth = %d, want %d", d, maxQueueDepth)
	}
	queued := map[*WarmJob]int{}
	for _, it := range s.wq.h {
		queued[it.job]++
	}
	for _, id := range ids {
		s.mu.RLock()
		j, live := s.jobs[id]
		s.mu.RUnlock()
		if !live {
			continue // fully evicted jobs are done and pruned
		}
		snap := j.snapshot()
		if snap.Cancelled+queued[j] != snap.Total {
			t.Fatalf("job %s: cancelled %d + queued %d != total %d", id, snap.Cancelled, queued[j], snap.Total)
		}
	}
}

func TestClassifyErrorIgnoresDigitsInIDs(t *testing.T) {
	for msg, want := range map[string]string{
		"open 1440340123: connection reset by peer": FailReasonNetwork,
		"webplayback 1440340123: HTTP 401":          FailReasonAuth,
		"status 403 forbidden":                      FailReasonAuth,
		"catalog 1404123: 404":                      FailReasonNotFound,
		"asset 9403401: timeout":                    FailReasonTimeout,
	} {
		if got := classifyError(errors.New(msg)); got != want {
			t.Errorf("classifyError(%q) = %s, want %s", msg, got, want)
		}
	}
}
