package main

import (
	"context"
	"sync"
	"testing"
	"time"
)

func noPlayerAction() {}

func TestVLCGate(t *testing.T) {
	var g vlcGate
	if g.seekIfOwner("", func() {}) || g.seekIfOwner("a", func() {}) {
		t.Fatal("fresh gate must own nothing")
	}
	first, firstCtx := g.beginLoad(context.Background(), func() {})
	attached, err := g.loadIfCurrent(firstCtx, first, "a", func() error { return nil }, noPlayerAction)
	if err != nil || !attached {
		t.Fatalf("current load: attached=%v err=%v", attached, err)
	}
	if !g.seekIfOwner("a", func() {}) || g.seekIfOwner("b", func() {}) || g.seekIfOwner("", func() {}) {
		t.Fatal("only the current session may drive the player")
	}
	second, secondCtx := g.beginLoad(context.Background(), func() {})
	attached, err = g.loadIfCurrent(secondCtx, second, "b", func() error { return nil }, noPlayerAction)
	if err != nil || !attached {
		t.Fatalf("newer load: attached=%v err=%v", attached, err)
	}
	if g.seekIfOwner("a", func() {}) {
		t.Fatal("a superseded session must be rejected")
	}
	stopped := false
	g.stop(noPlayerAction, func() { stopped = true })
	if !stopped {
		t.Fatal("stop callback was not called")
	}
	if g.seekIfOwner("b", func() {}) {
		t.Fatal("cleared gate must own nothing")
	}
}

func TestVLCGateRejectsSupersededPendingLoad(t *testing.T) {
	var g vlcGate
	pending, pendingCtx := g.beginLoad(context.Background(), func() {})
	current, currentCtx := g.beginLoad(context.Background(), func() {})
	if pendingCtx.Err() != context.Canceled {
		t.Fatal("superseded load is still waiting for data")
	}
	g.finishLoad(pending, func() { t.Fatal("stale load released current foreground priority") })
	if currentCtx.Err() != nil {
		t.Fatal("finishing a superseded load canceled the current load")
	}

	called := false
	attached, err := g.loadIfCurrent(pendingCtx, pending, "old", func() error {
		called = true
		return nil
	}, noPlayerAction)
	if err != nil || attached || called {
		t.Fatalf("stale load attached=%v called=%v err=%v", attached, called, err)
	}
	if g.seekIfOwner("old", func() {}) {
		t.Fatal("stale load must not take ownership")
	}

	g.stop(noPlayerAction, noPlayerAction)
	if currentCtx.Err() != context.Canceled {
		t.Fatal("stopped load is still waiting for data")
	}
	attached, err = g.loadIfCurrent(currentCtx, current, "stopped", func() error {
		called = true
		return nil
	}, noPlayerAction)
	if err != nil || attached || called {
		t.Fatalf("load invalidated by stop attached=%v called=%v err=%v", attached, called, err)
	}
}

func TestVLCGateDoesNotDispatchStaleSeek(t *testing.T) {
	var g vlcGate
	first, firstCtx := g.beginLoad(context.Background(), func() {})
	if attached, err := g.loadIfCurrent(firstCtx, first, "previous", func() error { return nil }, noPlayerAction); err != nil || !attached {
		t.Fatalf("first load: attached=%v err=%v", attached, err)
	}
	canceledRequest, cancel := context.WithCancel(context.Background())
	pending, pendingCtx := g.beginLoad(canceledRequest, func() {})
	if !g.seekIfOwner("previous", func() {}) {
		t.Fatal("playing session lost ownership while replacement was prebuffering")
	}
	cancel()
	if attached, err := g.loadIfCurrent(pendingCtx, pending, "next", func() error {
		t.Fatal("canceled load reached the player")
		return nil
	}, noPlayerAction); err != context.Canceled || attached {
		t.Fatalf("canceled load: attached=%v err=%v", attached, err)
	}
	g.finishLoad(pending, func() {})
	if !g.seekIfOwner("previous", func() {}) {
		t.Fatal("playing session lost ownership after prebuffering was canceled")
	}
	second, secondCtx := g.beginLoad(context.Background(), func() {})
	if attached, err := g.loadIfCurrent(secondCtx, second, "next", func() error { return nil }, noPlayerAction); err != nil || !attached {
		t.Fatalf("replacement load: attached=%v err=%v", attached, err)
	}
	if g.seekIfOwner("previous", func() { t.Fatal("seek touched the replacement track") }) {
		t.Fatal("previous session regained ownership")
	}
	called := false
	if !g.seekIfOwner("next", func() { called = true }) || !called {
		t.Fatal("current session's seek was not dispatched")
	}
}

func TestVLCGateCancelsLoadWhilePlayerIsBlocked(t *testing.T) {
	var g vlcGate
	first, firstCtx := g.beginLoad(context.Background(), noPlayerAction)
	started := make(chan struct{})
	unblockLoad := make(chan struct{})
	unblock := sync.OnceFunc(func() { close(unblockLoad) })
	defer unblock()
	accepted := make(chan bool, 1)
	discarded := make(chan struct{}, 1)
	go func() {
		attached, _ := g.loadIfCurrent(firstCtx, first, "old", func() error {
			close(started)
			<-unblockLoad
			return nil
		}, func() { discarded <- struct{}{} })
		accepted <- attached
	}()
	<-started

	go g.beginLoad(context.Background(), noPlayerAction)
	select {
	case <-firstCtx.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("replacement could not cancel a blocked load")
	}
	unblock()
	if <-accepted {
		t.Fatal("superseded load claimed the player")
	}
	select {
	case <-discarded:
	default:
		t.Fatal("media attached by a superseded load was left playing")
	}
}

func TestVLCGateStopCancelsPendingLoadWhileSeekIsBlocked(t *testing.T) {
	var g vlcGate
	first, firstCtx := g.beginLoad(context.Background(), noPlayerAction)
	if attached, err := g.loadIfCurrent(firstCtx, first, "current", func() error { return nil }, noPlayerAction); err != nil || !attached {
		t.Fatalf("initial load: attached=%v err=%v", attached, err)
	}
	_, pendingCtx := g.beginLoad(context.Background(), noPlayerAction)

	started := make(chan struct{})
	unblockSeek := make(chan struct{})
	unblock := sync.OnceFunc(func() { close(unblockSeek) })
	defer unblock()
	go g.seekIfOwner("current", func() {
		close(started)
		<-unblockSeek
	})
	<-started

	stopped := make(chan struct{})
	go g.stop(noPlayerAction, func() { close(stopped) })
	select {
	case <-pendingCtx.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("stop could not cancel the pending load during a seek")
	}
	unblock()
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("stop did not reach the player once the seek returned")
	}
}

func TestVLCGateConcurrent(t *testing.T) {
	var g vlcGate
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(2)
		go func() { defer wg.Done(); g.beginLoad(context.Background(), func() {}) }()
		go func() { defer wg.Done(); _ = g.seekIfOwner("x", func() {}) }()
	}
	wg.Wait()
}

func TestParseSeekSeconds(t *testing.T) {
	for in, want := range map[string]bool{
		"0": true, "12.5": true, "1e3": true,
		"": false, "-1": false, "NaN": false, "nan": false, "Inf": false, "+Inf": false, "-Inf": false, "abc": false,
	} {
		if _, ok := parseSeekSeconds(in); ok != want {
			t.Errorf("parseSeekSeconds(%q) ok=%v, want %v", in, ok, want)
		}
	}
}

func TestCatalogIDRe(t *testing.T) {
	for in, want := range map[string]bool{
		"1440935467": true, "pl.u-abc123": true, "p.xyz": true, "i.AbC_9": true, "us": true, "a..b": true,
		"": false, ".": false, "..": false, ".hidden": false, "a/b": false, "a?b": false, "a#b": false, "a b": false,
	} {
		if got := catalogIDRe.MatchString(in); got != want {
			t.Errorf("catalogIDRe(%q) = %v, want %v", in, got, want)
		}
	}
}
