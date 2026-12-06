// Direct-play codec fallback: when direct play resolves to ALAC/Atmos or a music
// video, any deferred NPIDF must replay handleTrackChange(mk) with the MusicKit
// instance, never with the MediaItem.
//
// Run: node --test electron/test/engine/direct-play.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { needsDirectPlayFallback, replaySkippedTrackChange } from '../../src/engine/direct-play.js';

test('needsDirectPlayFallback triggers for non-AAC audio and music videos', () => {
    assert.equal(needsDirectPlayFallback({ codec: 'aac', capabilities: { video: false } }), false);
    assert.equal(needsDirectPlayFallback({ codec: 'alac', capabilities: { video: false } }), true);
    assert.equal(needsDirectPlayFallback({ codec: 'ec-3', capabilities: { video: false } }), true);
    assert.equal(needsDirectPlayFallback({ codec: 'aac', capabilities: { video: true } }), true);
    assert.equal(needsDirectPlayFallback(null), true);
});

test('replaySkippedTrackChange passes the MusicKit instance (not the MediaItem) to handleTrackChange', () => {
    const item = { id: 'i.lib123', playParams: { catalogId: '1440857781' } };
    const mk = { nowPlayingItem: item, storefrontId: 'us', queue: { items: [item] } };
    const received = [];

    const triggered = replaySkippedTrackChange({
        skippedItem: item,
        adamId: '1440857781',
        mk,
        onTrackChange: (arg) => received.push(arg),
    });

    assert.equal(triggered, true);
    assert.equal(received.length, 1);
    assert.strictEqual(received[0], mk, 'must pass MusicKit instance mk');
    assert.notStrictEqual(received[0], item, 'must not pass MediaItem');
});

test('replaySkippedTrackChange matches every MusicKit item id shape', () => {
    const shapes = [
        { playParams: { catalogId: '101' } },
        { attributes: { playParams: { catalogId: '102' } } },
        { id: '103' },
        { playParams: { id: '104' } },
        { attributes: { playParams: { id: '105' } } },
    ];
    for (const [idx, item] of shapes.entries()) {
        const adamId = String(101 + idx);
        const mk = { nowPlayingItem: item };
        let calledWith = null;
        const ok = replaySkippedTrackChange({
            skippedItem: item,
            adamId,
            mk,
            onTrackChange: (arg) => { calledWith = arg; },
        });
        assert.equal(ok, true, `shape #${idx} should match ${adamId}`);
        assert.strictEqual(calledWith, mk);
    }
});

test('replaySkippedTrackChange does not call handleTrackChange on id mismatch or missing inputs', () => {
    const mk = { nowPlayingItem: { id: '222' } };
    let calls = 0;
    const onTrackChange = () => { calls++; };

    assert.equal(replaySkippedTrackChange({ skippedItem: { id: '222' }, adamId: '111', mk, onTrackChange }), false);
    assert.equal(replaySkippedTrackChange({ skippedItem: null, adamId: '111', mk, onTrackChange }), false);
    assert.equal(replaySkippedTrackChange({ skippedItem: { id: '111' }, adamId: '111', mk: null, onTrackChange }), false);
    assert.equal(replaySkippedTrackChange({ skippedItem: {}, adamId: '111', mk, onTrackChange }), false);
    assert.equal(calls, 0);
});

test('_triggerDirectPlay wiring passes mk to handleTrackChange on codec fallback', () => {
    const src = readFileSync(new URL('../../src/engine-playback.js', import.meta.url), 'utf8');
    const start = src.indexOf('async function _triggerDirectPlay(');
    assert.notEqual(start, -1, '_triggerDirectPlay must exist');
    const body = src.slice(start, src.indexOf('\n}\n', start));

    assert.ok(body.includes('needsDirectPlayFallback(sess)'), 'uses needsDirectPlayFallback');
    assert.ok(body.includes('replaySkippedTrackChange({'), 'delegates skipped-item replay');
    assert.match(body, /replaySkippedTrackChange\(\{[\s\S]*?mk,[\s\S]*?onTrackChange:\s*handleTrackChange/);
    assert.doesNotMatch(body, /handleTrackChange\(\s*pendingItem\s*\)/, 'never passes MediaItem to handleTrackChange');
});
