import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../src/engine-playback.js', import.meta.url), 'utf8');
const start = src.indexOf('function hideHandoffMutes');
const fn = src.slice(start, src.indexOf('function blockAppleCDN', start));

test('volumechange is hidden only while an element is muted for the VLC handoff', () => {
    let listener;
    const ctx = {
        WeakSet,
        window: { addEventListener: (_type, cb) => { listener = cb; } },
        _nativeMutedSet(v) { this.muted = v; },
    };
    vm.runInNewContext(`${fn}; hideHandoffMutes();`, ctx);

    const el = {};
    const hidden = (isTrusted = true) => {
        let stopped = false;
        listener({ isTrusted, target: el, stopImmediatePropagation: () => { stopped = true; } });
        return stopped;
    };

    assert.equal(hidden(), false);
    ctx._nativeMutedSet.call(el, true);
    assert.equal(el.muted, true);
    assert.equal(hidden(), true);
    assert.equal(hidden(false), false, 'our own volume events still reach MusicKit');
    ctx._nativeMutedSet.call(el, false);
    assert.equal(hidden(), false);
});
