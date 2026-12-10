package main

import (
	"sync"
	"testing"
)

func TestVLCGate(t *testing.T) {
	var g vlcGate
	if g.owns("") || g.owns("a") {
		t.Fatal("fresh gate must own nothing")
	}
	first := g.beginLoad()
	attached, err := g.loadIfCurrent(first, "a", func() error { return nil })
	if err != nil || !attached {
		t.Fatalf("current load: attached=%v err=%v", attached, err)
	}
	if !g.owns("a") || g.owns("b") || g.owns("") {
		t.Fatal("only the current session may drive the player")
	}
	second := g.beginLoad()
	attached, err = g.loadIfCurrent(second, "b", func() error { return nil })
	if err != nil || !attached {
		t.Fatalf("newer load: attached=%v err=%v", attached, err)
	}
	if g.owns("a") {
		t.Fatal("a superseded session must be rejected")
	}
	stopped := false
	g.stop(func() { stopped = true })
	if !stopped {
		t.Fatal("stop callback was not called")
	}
	if g.owns("b") {
		t.Fatal("cleared gate must own nothing")
	}
}

func TestVLCGateRejectsSupersededPendingLoad(t *testing.T) {
	var g vlcGate
	pending := g.beginLoad()
	g.beginLoad()

	called := false
	attached, err := g.loadIfCurrent(pending, "old", func() error {
		called = true
		return nil
	})
	if err != nil || attached || called {
		t.Fatalf("stale load attached=%v called=%v err=%v", attached, called, err)
	}
	if g.owns("old") {
		t.Fatal("stale load must not take ownership")
	}

	current := g.beginLoad()
	g.stop(func() {})
	attached, err = g.loadIfCurrent(current, "stopped", func() error {
		called = true
		return nil
	})
	if err != nil || attached || called {
		t.Fatalf("load invalidated by stop attached=%v called=%v err=%v", attached, called, err)
	}
}

func TestVLCGateConcurrent(t *testing.T) {
	var g vlcGate
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(2)
		go func() { defer wg.Done(); g.beginLoad() }()
		go func() { defer wg.Done(); _ = g.owns("x") }()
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
