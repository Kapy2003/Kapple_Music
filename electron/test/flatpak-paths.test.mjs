import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { availableDownloadRoots, isWithinAllowedRoots } from '../flatpak-paths.mjs';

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

test('Flatpak omits disabled XDG directories and uses the first available directory as the default', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'kapple-flatpak-roots-'));
    const downloads = path.join(home, 'Local Downloads');
    const pictures = path.join(home, 'Pictures');
    try {
        mkdirSync(downloads);
        mkdirSync(pictures);
        const notADirectory = path.join(home, 'file');
        writeFileSync(notADirectory, '');
        const roots = availableDownloadRoots([home, path.join(home, 'Music'), downloads, notADirectory, pictures, downloads], home);
        assert.deepEqual(roots, [realpathSync(downloads), realpathSync(pictures)]);
        assert.equal(isWithinAllowedRoots(home, roots), false);
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});
