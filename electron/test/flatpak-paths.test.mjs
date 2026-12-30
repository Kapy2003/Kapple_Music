import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { availableDownloadRoots, isWithinAllowedRoots } from '../flatpak-paths.mjs';

test('Always-on logging uses a writable app directory inside Flatpak', () => {
    const main = readFileSync(new URL('../main.mjs', import.meta.url), 'utf8');
    const declaration = main.match(/^const LOGS_DIR = (.+);$/m);
    assert.ok(declaration, 'main process log path is defined');
    const CONFIG_DIR = path.join('app-config', 'kapple-music');
    const resolveLogsDir = (IS_FLATPAK) => runInNewContext(declaration[1], { IS_FLATPAK, CONFIG_DIR, os, path });
    assert.equal(resolveLogsDir(true), path.join(CONFIG_DIR, 'logs'));
    assert.equal(resolveLogsDir(false), path.join(os.homedir(), 'Kapple-Music-Logs'));
});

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
