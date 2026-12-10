import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isWithinAllowedRoots } from '../flatpak-paths.mjs';

test('Flatpak download paths stay within granted directories, including through symlinks', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'kapple-flatpak-paths-'));
    const music = path.join(root, 'Music');
    const allowed = path.join(music, 'Downloads');
    const outside = path.join(root, 'Documents');
    mkdirSync(allowed, { recursive: true });
    mkdirSync(outside);
    try {
        assert.equal(isWithinAllowedRoots(allowed, [music]), true);
        assert.equal(isWithinAllowedRoots(outside, [music]), false);
        if (process.platform !== 'win32') {
            symlinkSync(outside, path.join(music, 'outside'));
            assert.equal(isWithinAllowedRoots(path.join(music, 'outside'), [music]), false);
        }
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
