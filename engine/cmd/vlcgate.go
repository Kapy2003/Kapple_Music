package main

import (
	"context"
	"sync"
)

// vlcGate remembers which playback session currently owns the libvlc player so
// a delayed seek from a track the user already skipped cannot move the next one.
type vlcGate struct {
	// Serialize player commands while request state remains available to
	// cancel pending work, even when libvlc is blocked.
	playerMu         sync.Mutex
	playerGeneration uint64

	mu            sync.Mutex
	cur           string
	generation    uint64
	cancelPending context.CancelFunc
}

func (g *vlcGate) beginLoad(ctx context.Context, foreground func()) (uint64, context.Context) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.cancelPendingLocked()
	g.generation++
	ctx, g.cancelPending = context.WithCancel(ctx)
	// Set download priority in generation order when loads arrive together.
	foreground()
	return g.generation, ctx
}

func (g *vlcGate) finishLoad(generation uint64, finish func()) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.generation == generation {
		g.cancelPendingLocked()
		finish()
	}
}

func (g *vlcGate) cancelPendingLocked() {
	if g.cancelPending != nil {
		g.cancelPending()
		g.cancelPending = nil
	}
}

// loadIfCurrent attaches the source only if no newer load or stop invalidated it.
func (g *vlcGate) loadIfCurrent(ctx context.Context, generation uint64, id string, load func() error, stop func()) (bool, error) {
	g.playerMu.Lock()
	defer g.playerMu.Unlock()

	g.mu.Lock()
	if g.generation != generation {
		g.mu.Unlock()
		return false, nil
	}
	if err := ctx.Err(); err != nil {
		g.mu.Unlock()
		return false, err
	}
	// The previous track remains seekable during prebuffering. Once the player
	// attempts replacement its previous media may have been detached.
	g.cur = ""
	g.mu.Unlock()

	err := load()
	g.mu.Lock()
	current := g.generation == generation && ctx.Err() == nil
	if current && err == nil {
		g.cur = id
	}
	g.mu.Unlock()

	if err == nil {
		g.playerGeneration = generation
		if !current {
			// Discard media attached after cancellation before the next
			// player command can reach libvlc.
			stop()
			g.playerGeneration = 0
		}
	}
	return current, err
}

func (g *vlcGate) stop(clearForeground func(), stop func()) {
	g.mu.Lock()
	g.cancelPendingLocked()
	g.generation++
	generation := g.generation
	g.cur = ""
	clearForeground()
	g.mu.Unlock()

	g.playerMu.Lock()
	defer g.playerMu.Unlock()
	// A later load may have acquired the player first. Leave it playing.
	if g.playerGeneration < generation {
		stop()
		g.playerGeneration = generation
	}
}

// seekIfOwner serializes the ownership check and seek with player replacement.
func (g *vlcGate) seekIfOwner(id string, seek func()) bool {
	g.playerMu.Lock()
	defer g.playerMu.Unlock()

	g.mu.Lock()
	ownsPlayer := id != "" && id == g.cur
	g.mu.Unlock()
	if ownsPlayer {
		seek()
	}
	return ownsPlayer
}
