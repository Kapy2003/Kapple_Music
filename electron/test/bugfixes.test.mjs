import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

describe('Bugfix regressions', () => {
    it('offline.html encodes # and ? in local file URLs', () => {
        const html = fs.readFileSync(path.join(root, 'offline.html'), 'utf8');
        assert.match(html, /encodeURI\(t\.path\)\.replace\(\/#\/g,\s*'%23'\)\.replace\(\/\\\?\/g,\s*'%3F'\)/);
    });

    it('preload exposes updaterDownload and returns an unsubscribe function from onUpdateStatus', () => {
        const preload = fs.readFileSync(path.join(root, 'preload.cjs'), 'utf8');
        assert.match(preload, /updaterDownload:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('updater:download'\)/);
        assert.match(preload, /onUpdateStatus:\s*\(cb\)\s*=>\s*\{[\s\S]*?removeListener\('updater:status',\s*listener\)[\s\S]*?\}/);
    });

    it('engine-playback fixes Hi-Res Lossless label, update prompt/cleanup, and errors', () => {
        const src = fs.readFileSync(path.join(root, 'src', 'engine-playback.js'), 'utf8');
        assert.match(src, /hiRes\s*\?\s*'Hi-Res Lossless'\s*:\s*'Lossless'/);
        assert.match(src, /_showUpdateToast\(`Update v\$\{ver\} available`, action/);
        assert.match(src, /info\.isFlatpak \? 'View Release' : 'Update'/);
        assert.match(src, /'Not now'/);
        assert.match(src, /updaterDownload/);
        assert.match(src, /dlg\._unsubUpdateStatus/);
        assert.match(src, /st\?\.status === 'error'/);
        assert.match(src, /\(\(st\?\.isDev \|\| st\?\.isFlatpak\) && st\?\.hasUpdate\)/);
    });

    it('main.mjs checks updates once without auto-download, preserves lossless libs on update, and quits cleanly', () => {
        const main = fs.readFileSync(path.join(root, 'main.mjs'), 'utf8');
        assert.match(main, /let _updateCheckPromise = null;/);
        assert.match(main, /const p = Promise\.resolve\(\)\.then\(async \(\) => \{/);
        assert.match(main, /startBackgroundUpdate\(win,\s*false,\s*\{\s*download:\s*false\s*\}\)/);
        assert.match(main, /if \(!download \|\| info\.isFlatpak\)/);
        assert.match(main, /\$\{process\.env\.FLATPAK_ID \|\| 'kapple-music'\}\.desktop/);
        assert.match(main, /ipcMain\.handle\('updater:download'/);
        assert.match(main, /existsSync\(updatePath\)/);
        assert.match(main, /spawn\('bash',\s*\['-c',\s*script,\s*'_',\s*String\(process\.pid\),\s*updatePath,\s*process\.execPath\]/);
        const applyBlock = main.slice(main.indexOf('async function applyUpdate()'), main.indexOf('const url = _updaterState.info?.releaseUrl'));
        assert.doesNotMatch(applyBlock, /app\.exit\(/);
        assert.doesNotMatch(applyBlock, /--no-lossless/);
        assert.match(applyBlock, /app\.quit\(\)/);
    });

    it('config-cleanup protects drm/rootfs so FairPlay libraries survive updates', () => {
        const cc = fs.readFileSync(path.join(root, 'config-cleanup.mjs'), 'utf8');
        const prot = cc.slice(cc.indexOf('export const PROTECTED'), cc.indexOf('export const OBSOLETE'));
        const obs = cc.slice(cc.indexOf('export const OBSOLETE'), cc.indexOf('export const STALE_ROOT_PROFILE'));
        assert.match(prot, /'drm\/rootfs'/);
        assert.doesNotMatch(obs, /'drm\/rootfs'/);
    });
});
