// Regression tests for renderer and main-process lifecycle leaks & guards.
//
// Run: node --test electron/test/lifecycle-guards.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const engineSrc = fs.readFileSync(path.join(root, 'src', 'engine-playback.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(root, 'main.mjs'), 'utf8');

describe('Lifecycle leaks and guards', () => {
    it('_setupVsegVideo revokes its MediaSource object URL on sourceopen and abort', () => {
        const start = engineSrc.indexOf('const _setupVsegVideo = () => {');
        assert.notEqual(start, -1, '_setupVsegVideo must exist');
        const end = engineSrc.indexOf('\n    _setupVsegVideo();', start);
        const body = engineSrc.slice(start, end);

        assert.match(body, /const vsegUrl = URL\.createObjectURL\(ms\);/);
        assert.match(body, /URL\.revokeObjectURL\(vsegUrl\);/);
        assert.match(body, /ms\.addEventListener\('sourceopen',\s*_revokeVsegUrl,\s*\{\s*once:\s*true\s*\}\)/);
        assert.match(body, /_abortCtrl\.signal\.addEventListener\('abort',\s*\(\)\s*=>\s*\{\s*_revokeVsegUrl\(\);/);
    });

    it('context menu disconnects per-icon observers and cancels pending timer on removal', () => {
        const armStart = engineSrc.indexOf('function _armContainer(');
        const armEnd = engineSrc.indexOf('function injectMenuIcons(', armStart);
        const armBody = engineSrc.slice(armStart, armEnd);
        assert.match(armBody, /function _armContainer\(container,\s*svgHtml,\s*observers\)/);
        assert.match(armBody, /if \(observers\) observers\.push\(obs\);/);

        const obsStart = engineSrc.indexOf('const _menuObservers = new Map();');
        const obsEnd = engineSrc.indexOf('}).observe(document.body, { childList: true });', obsStart);
        const obsBody = engineSrc.slice(obsStart, obsEnd);
        assert.match(obsBody, /const observers = \[\];/);
        assert.match(obsBody, /observers\.push\(inner\);/);
        assert.match(obsBody, /injectMenuIcons\(node\.querySelector\('\.contextual-menu'\),\s*observers\)/);
        assert.match(obsBody, /if \(!_menuObservers\.has\(node\)\) return;/);
        assert.match(obsBody, /clearTimeout\(entry\.timer\);/);
        assert.match(obsBody, /for \(const obs of entry\.observers\) obs\.disconnect\(\);/);
    });

    it('_itemTypes and _mvPathCache are bounded maps', () => {
        assert.match(engineSrc, /const _ITEM_TYPES_MAX = \d+;/);
        const setFnStart = engineSrc.indexOf('function _setItemType(');
        const setFnEnd = engineSrc.indexOf('\n}\n', setFnStart) + 3;
        const setFn = engineSrc.slice(setFnStart, setFnEnd);
        assert.match(setFn, /if \(_itemTypes\.size > _ITEM_TYPES_MAX\)/);
        assert.match(setFn, /_itemTypes\.delete\(_itemTypes\.keys\(\)\.next\(\)\.value\)/);

        // No raw _itemTypes.set(...) outside _setItemType.
        const outsideSetFn = engineSrc.slice(0, setFnStart) + engineSrc.slice(setFnEnd);
        assert.doesNotMatch(outsideSetFn, /_itemTypes\.set\(/, 'all _itemTypes writes must go through _setItemType');

        assert.match(mainSrc, /const _MV_PATH_CACHE_MAX = \d+;/);
        assert.match(mainSrc, /if \(_mvPathCache\.size > _MV_PATH_CACHE_MAX\)/);
        assert.match(mainSrc, /_mvPathCache\.delete\(_mvPathCache\.keys\(\)\.next\(\)\.value\)/);
    });

    it('main.mjs guards win && !win.isDestroyed() in showWindow opacity ramp and tray dialogs', () => {
        const showStart = mainSrc.indexOf('const showWindow = () => {');
        const showEnd = mainSrc.indexOf('win.on(\'move\'', showStart);
        const showBody = mainSrc.slice(showStart, showEnd);
        assert.match(showBody, /if \(!win \|\| win\.isDestroyed\(\)\) return;/);
        assert.match(showBody, /setInterval\(\(\) => \{\s*if \(!win \|\| win\.isDestroyed\(\)\) \{ clearInterval\(step\); return; \}/);

        const trayStart = mainSrc.indexOf('const toggleWindow = () => {');
        const trayEnd = mainSrc.indexOf('tray.setContextMenu(buildTrayMenu());', trayStart);
        const trayBody = mainSrc.slice(trayStart, trayEnd);
        assert.match(trayBody, /const toggleWindow = \(\) => \{\s*if \(!win \|\| win\.isDestroyed\(\)\) return;/);
        assert.match(trayBody, /const showTrayDialog = \(opts\) => \(win && !win\.isDestroyed\(\)\)/);
        assert.doesNotMatch(trayBody, /dialog\.showMessageBox\(win,\s*\{/, 'tray dialogs must not pass unguarded win');
    });

    it('main.mjs only injects bundles on main-frame did-frame-finish-load', () => {
        assert.doesNotMatch(mainSrc, /on\('did-frame-finish-load',\s*injectBundles\)/);
        assert.match(mainSrc, /on\('did-frame-finish-load',\s*\(_e,\s*isMainFrame\)\s*=>\s*\{\s*if \(isMainFrame\) injectBundles\(\);\s*\}\)/);
    });

    it('main.mjs removes previously inserted early/context-menu CSS on did-start-loading', () => {
        const start = mainSrc.indexOf('let _earlyCssKey = null;');
        assert.notEqual(start, -1, '_earlyCssKey must be tracked');
        const end = mainSrc.indexOf('let bundleInjected = false;', start);
        const block = mainSrc.slice(start, end);

        assert.match(block, /let _contextMenuCssKey = null;/);
        assert.match(block, /removeInsertedCSS\(k\)/);
        assert.match(block, /insertCSS\(earlyCss\)/);
        assert.match(block, /insertCSS\(contextMenuCss\)/);
        assert.match(block, /_earlyCssKey = earlyKey;/);
        assert.match(block, /_contextMenuCssKey = ctxKey;/);
    });
});
