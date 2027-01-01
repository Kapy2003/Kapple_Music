import test from 'node:test';
import assert from 'node:assert/strict';
import { createLyricClock } from '../../src/engine/lyric-clock.js';

// Plays from 0 with a report every `every` ms that is `age` ms old; returns the worst error after the first second.
function worstError({ every, age, rate = 1 }) {
    const read = createLyricClock();
    let report = 0, worst = 0;
    for (let t = 0; t <= 20000; t += 16) {
        if (t % every < 16) report = Math.max(0, t * rate - age);
        const pos = read(report, t, true);
        if (t > 1000) worst = Math.max(worst, Math.abs(pos - t * rate));
    }
    return worst;
}

test('stays close to the sound whatever the report interval', () => {
    for (const every of [100, 250, 300, 500]) assert.ok(worstError({ every, age: 30 }) < 60, `every ${every} ms`);
});

test('a pause holds the position and a seek jumps', () => {
    const read = createLyricClock();
    read(10000, 0, true);
    assert.equal(read(10000, 100, true), 10100);
    assert.equal(read(10000, 200, false), 10100);
    assert.equal(read(10000, 400, false), 10100);
    assert.equal(read(60000, 450, true), 60000);
    assert.equal(read(5000, 500, true), 5000);
});

test('stops when reports stop, and restarts from the report after a gap', () => {
    const read = createLyricClock();
    let pos;
    for (let t = 0; t <= 5000; t += 100) pos = read(1000, t, true);
    assert.ok(pos <= 2500);
    assert.equal(read(9000, 9000, true), 9000);
});
