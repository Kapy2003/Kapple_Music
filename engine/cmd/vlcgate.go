package main

import "sync"

// vlcGate remembers which playback session currently owns the libvlc player so
// a delayed seek from a track the user already skipped cannot move the next one.
type vlcGate struct {
	mu         sync.Mutex
	cur        string
	generation uint64
}

func (g *vlcGate) beginLoad() uint64 {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.generation++
	return g.generation
}

// loadIfCurrent attaches the source only if no newer load or stop invalidated it.
func (g *vlcGate) loadIfCurrent(generation uint64, id string, load func() error) (bool, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.generation != generation {
		return false, nil
	}
	if err := load(); err != nil {
		return true, err
	}
	g.cur = id
	return true, nil
}

func (g *vlcGate) stop(stop func()) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.generation++
	g.cur = ""
	stop()
}

// owns reports whether id may drive the player. An empty id is rejected: every
// caller of /vlc/seek supplies the session it was started for.
func (g *vlcGate) owns(id string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return id != "" && id == g.cur
}
