import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createTransportController,
    createNavigationQueue,
    withNavigationDeadline,
    syncPlaybackStateToTransport,
} from '../../src/engine/transport.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const playbackSrc = readFileSync(path.join(dir, '..', '..', 'src', 'engine-playback.js'), 'utf8');

const tick = () => new Promise(r => setImmediate(r));

function harness() {
    const sent = [];
    let scope = 'A';
    let gate = null;
    const ctl = createTransportController({
        scope: () => scope,
        send: async paused => { if (gate) await gate; sent.push(paused); },
    });
    return { ctl, sent, setScope: s => { scope = s; }, hold: () => { let o; gate = new Promise(r => { o = r; }); return () => { gate = null; o(); }; } };
}

test('commands reach the engine in the order issued', async () => {
    const h = harness();
    h.ctl.request(true); h.ctl.request(false); h.ctl.request(true);
    await h.ctl.request(true);
    assert.deepEqual(h.sent, [true, false, true]);
});

test('a repeat of the desired state is deduplicated', async () => {
    const h = harness();
    await h.ctl.request(true);
    await h.ctl.request(true);
    assert.deepEqual(h.sent, [true]);
});

test('queued commands for an old session never reach its replacement', async () => {
    const h = harness();
    const release = h.hold();
    const first = h.ctl.request(true);
    await tick(); // first is now in flight for session A
    const second = h.ctl.request(false);
    h.setScope('B');
    release();
    await Promise.all([first, second]);
    // the in-flight one was already sent for A; the queued one must be dropped
    assert.deepEqual(h.sent, [true]);
});

test('a command issued after the session changed is dropped before sending', async () => {
    const h = harness();
    const p = h.ctl.request(true);
    h.setScope('B');
    await p;
    assert.deepEqual(h.sent, []);
});

test('reset invalidates queued sends and clears desired', async () => {
    const h = harness();
    const release = h.hold();
    h.ctl.request(true);
    const queued = h.ctl.request(false);
    h.ctl.reset(false);
    release();
    await queued;
    assert.equal(h.ctl.desired, false);
    assert.ok(!h.sent.includes(false), 'command queued before reset must not be sent');
});

test('pending is true only while a send is outstanding', async () => {
    const h = harness();
    const release = h.hold();
    const p = h.ctl.request(true);
    await tick();
    assert.equal(h.ctl.pending, true);
    release();
    await p;
    assert.equal(h.ctl.pending, false);
});

test('a failed send does not poison later commands', async () => {
    let fail = true;
    const sent = [];
    const ctl = createTransportController({
        scope: () => 's',
        send: async p => { if (fail) { fail = false; throw new Error('boom'); } sent.push(p); },
    });
    await assert.rejects(ctl.request(true), /boom/);
    ctl.reset();
    await ctl.request(true);
    assert.deepEqual(sent, [true]);
});

test('navigation runs serially, exposes the latest cursor, and survives rejection', async () => {
    const order = [];
    const q = createNavigationQueue(async (ci, ii) => {
        order.push(`start${ii}`);
        await tick();
        if (ii === 1) throw new Error('nav fail');
        order.push(`end${ii}`);
    });
    const a = q.goto(0, 0);
    const b = q.goto(0, 1).catch(() => {});
    const c = q.goto(0, 2);
    assert.deepEqual(q.cursor, { ci: 0, ii: 2 });
    await Promise.all([a, b, c]);
    assert.deepEqual(order, ['start0', 'end0', 'start1', 'start2', 'end2']);
    assert.equal(q.cursor, null);
});

test('withNavigationDeadline rejects slow operations and passes fast ones', async () => {
    assert.equal(await withNavigationDeadline(Promise.resolve(7), 50), 7);
    await assert.rejects(withNavigationDeadline(new Promise(() => {}), 10), /timed out/);
});

test('a MusicKit pause event during VLC load is ignored and does not leave playback paused', async () => {
    const h = harness();
    const PS = { playing: 2, paused: 3 };
    let vlcPaused = false;
    let loading = true;

    // Load begins: transport expects playing (desired = false) while loading = true.
    h.ctl.reset(false);

    // MusicKit emits a synthetic paused state when <audio>.load() switches to the silent MediaSource.
    const duringLoad = syncPlaybackStateToTransport({
        vlcMode: true, loading, seekFrozen: false, postSeek: false,
        paused: vlcPaused, state: PS.paused, playingState: PS.playing, pausedState: PS.paused,
    });
    assert.equal(duringLoad, null);
    if (duringLoad !== null) { vlcPaused = duringLoad; await h.ctl.request(duringLoad); }

    // Load completes: player must remain playing with no pause sent to libvlc.
    loading = false;
    assert.equal(vlcPaused, false);
    assert.equal(h.ctl.desired, false);
    assert.deepEqual(h.sent, []);
});

test('transient seek states ignore MusicKit playbackStateDidChange events', () => {
    const PS = { playing: 2, paused: 3 };
    assert.equal(syncPlaybackStateToTransport({
        vlcMode: true, loading: false, seekFrozen: true, postSeek: false,
        paused: false, state: PS.paused, playingState: PS.playing, pausedState: PS.paused,
    }), null);
    assert.equal(syncPlaybackStateToTransport({
        vlcMode: true, loading: false, seekFrozen: false, postSeek: true,
        paused: false, state: PS.paused, playingState: PS.playing, pausedState: PS.paused,
    }), null);
});

test('explicit user pause still pauses and subsequent resume is not dropped', async () => {
    const h = harness();
    const PS = { playing: 2, paused: 3 };
    let vlcPaused = false;
    h.ctl.reset(false);

    // 1) Explicit pause via mk.pause() -> transport controller records desired = true.
    vlcPaused = true;
    await h.ctl.request(true);
    assert.deepEqual(h.sent, [true]);
    assert.equal(h.ctl.desired, true);

    // Follow-up MusicKit playbackStateDidChange(paused) does not send a duplicate pause.
    assert.equal(syncPlaybackStateToTransport({
        vlcMode: true, loading: false, seekFrozen: false, postSeek: false,
        paused: vlcPaused, state: PS.paused, playingState: PS.playing, pausedState: PS.paused,
    }), null);

    // 2) Resume via playbackStateDidChange(playing) routes through transport controller.
    const resumeTarget = syncPlaybackStateToTransport({
        vlcMode: true, loading: false, seekFrozen: false, postSeek: false,
        paused: vlcPaused, state: PS.playing, playingState: PS.playing, pausedState: PS.paused,
    });
    assert.equal(resumeTarget, false);
    vlcPaused = resumeTarget;
    await h.ctl.request(resumeTarget);
    assert.deepEqual(h.sent, [true, false]);
    assert.equal(h.ctl.desired, false);

    // 3) Pause originating from playbackStateDidChange(paused) after load also updates desired,
    //    so a later mk.play() resume is actually sent instead of deduplicated away.
    const pauseTarget = syncPlaybackStateToTransport({
        vlcMode: true, loading: false, seekFrozen: false, postSeek: false,
        paused: vlcPaused, state: PS.paused, playingState: PS.playing, pausedState: PS.paused,
    });
    assert.equal(pauseTarget, true);
    vlcPaused = pauseTarget;
    await h.ctl.request(pauseTarget);
    assert.equal(h.ctl.desired, true);

    vlcPaused = false;
    await h.ctl.request(false);
    assert.deepEqual(h.sent, [true, false, true, false]);
});

test('engine-playback.js routes all VLC pause/resume through _vlcTransport and sets _vlcLoading before mkAudio.load()', () => {
    // Only _vlcTransport's send callback may hit /api/v1/vlc/(pause|resume).
    assert.doesNotMatch(playbackSrc, /\/api\/v1\/vlc\/pause['"`]/);
    assert.doesNotMatch(playbackSrc, /\/api\/v1\/vlc\/resume['"`]/);
    assert.match(playbackSrc, /syncPlaybackStateToTransport\(/);

    const setupStart = playbackSrc.indexOf('async function _setupVLCPath(');
    const setupEnd = playbackSrc.indexOf('\n// Fast-path:', setupStart);
    const setupBody = playbackSrc.slice(setupStart, setupEnd);
    const loadingIdx = setupBody.indexOf('_vlcLoading = true;');
    const modeIdx = setupBody.indexOf('_vlcMode = true;');
    const loadCallIdx = setupBody.indexOf('HTMLMediaElement.prototype.load.call(mkAudio)');
    assert.ok(loadingIdx > 0 && loadingIdx < modeIdx && modeIdx < loadCallIdx,
        '_vlcLoading must be set before _vlcMode and mkAudio.load()');
});
