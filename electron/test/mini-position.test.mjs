import test from 'node:test';
import assert from 'node:assert/strict';
import { clampPosition } from '../mini-position.mjs';

const size = { width: 360, height: 150 };
const area = { x: 1920, y: 32, width: 1920, height: 1048 };

test('keeps a position that is already on screen', () => {
    assert.deepEqual(clampPosition({ x: 2500, y: 600 }, size, area), { x: 2500, y: 600 });
});

test('moves an off-screen position to the nearest edge', () => {
    assert.deepEqual(clampPosition({ x: 9000, y: 9000 }, size, area), { x: 3480, y: 930 });
    assert.deepEqual(clampPosition({ x: 0, y: -500 }, size, area), { x: 1920, y: 32 });
});
