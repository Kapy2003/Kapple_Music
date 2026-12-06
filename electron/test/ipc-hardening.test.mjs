// Tests for the argument validators and the IPC sender rule in main.mjs. As in
// new-code.test.mjs, each function's real source is extracted and run in a sandbox.
//   node --test electron/test/ipc-hardening.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';

const dir = path.dirname(fileURLToPath(import.meta.url));
const MAIN = readFileSync(path.join(dir, '..', 'main.mjs'), 'utf8');

function extractFn(src, name) {
    const m = new RegExp('function\\s+' + name + '\\s*\\(').exec(src);
    if (!m) throw new Error('function not found: ' + name);
    const open = src.indexOf('{', m.index);
    let depth = 0;
    for (let j = open; j < src.length; j++) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
    }
    throw new Error('unbalanced braces: ' + name);
}
function extractConst(src, name) {
    const m = new RegExp('const\\s+' + name + '\\s*=').exec(src);
    if (!m) throw new Error('const not found: ' + name);
    return src.slice(m.index, src.indexOf('\n', m.index) + 1);
}
function load(prelude, fns, consts = []) {
    const code = prelude + '\n' + consts.map(c => extractConst(MAIN, c)).join('') +
        fns.map(n => extractFn(MAIN, n)).join('\n') + '\n;globalThis.__ok = true;';
    const ctx = { URL, JSON, String, Number, Set, Object, console };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx;
}

const helpers = () => load('', ['_httpsHost', '_str', '_safeName', '_paletteEntryOk', '_storeValueOk', '_navigationAllowed'],
    ['_PALETTE_KEYS', '_COLOR_RE', '_STORE_VALUE_MAX']);

test('_str accepts only non-empty strings within the limit', () => {
    const { _str } = helpers();
    assert.equal(_str('x'), true);
    assert.equal(_str(''), false);
    assert.equal(_str('x'.repeat(65), 64), false);
    assert.equal(_str(42), false);
    assert.equal(_str(null), false);
    assert.equal(_str({ toString: () => 'x' }), false);
});

test('_safeName strips path separators and caps the length', () => {
    const { _safeName } = helpers();
    assert.equal(_safeName('../../etc/passwd'), '.._.._etc_passwd');
    assert.equal(_safeName('My Theme (v2).json'), 'My Theme (v2).json');
    assert.equal(_safeName('a/b\\c'), 'a_b_c');
    assert.equal(_safeName('x'.repeat(200)).length, 64);
    assert.equal(_safeName(''), 'preset');
});

test('palette entries: known keys with colour-looking values only', () => {
    const { _paletteEntryOk } = helpers();
    assert.equal(_paletteEntryOk('accent', '#fc3c44'), true);
    assert.equal(_paletteEntryOk('accentActive', 'hsla(358, 87%, 60%, 0.28)'), true);
    assert.equal(_paletteEntryOk('appearance', 'dark'), true);
    assert.equal(_paletteEntryOk('__proto__', '#fff'), false);
    assert.equal(_paletteEntryOk('accent', 'red; background:url(//evil)'), false);
    assert.equal(_paletteEntryOk('accent', '#fff'.repeat(30)), false);
    assert.equal(_paletteEntryOk('accent', 42), false);
    assert.equal(_paletteEntryOk('appearance', 'dark; x'), false);
});

test('store values are bounded and must serialise', () => {
    const { _storeValueOk } = helpers();
    assert.equal(_storeValueOk({ plays: [1, 2, 3] }), true);
    assert.equal(_storeValueOk('x'.repeat(300 * 1024)), false);
    assert.equal(_storeValueOk(undefined), false);
    const cyclic = {}; cyclic.self = cyclic;
    assert.equal(_storeValueOk(cyclic), false);
    assert.equal(_storeValueOk(() => 1), false);
});

test('the privileged window may only navigate to Apple hosts', () => {
    const { _navigationAllowed } = helpers();
    for (const ok of ['https://music.apple.com/us/browse', 'https://authorize.music.apple.com/x', 'https://appleid.apple.com/', 'https://apple.com/'])
        assert.equal(_navigationAllowed(ok), true, ok);
    for (const bad of ['https://evil.example/', 'https://music.apple.com.evil.example/', 'https://notapple.com/', 'http://music.apple.com/',
        'https://evilapple.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url'])
        assert.equal(_navigationAllowed(bad), false, bad);
});

// IPC sender rule: the main window's Apple page may call anything; the mini player only its
// three channels; every other sender is refused.
test('_senderAllowed: main window on the Apple origin, mini player only for transport', () => {
    const mainWc = { id: 'main' }, miniWc = { id: 'mini' }, otherWc = { id: 'other' };
    const code = `
        const win = { isDestroyed: () => false, webContents: __mainWc };
        const miniWin = { isDestroyed: () => false, webContents: __miniWc };
    `;
    const ctx = { URL, Set, __mainWc: mainWc, __miniWc: miniWc };
    vm.createContext(ctx);
    vm.runInContext(code + extractConst(MAIN, '_MINI_CHANNELS') + extractFn(MAIN, '_httpsHost') +
        extractFn(MAIN, '_senderAllowed') + ';globalThis.f=_senderAllowed;', ctx);
    const ev = (sender, url) => ({ sender, senderFrame: { url } });

    assert.equal(ctx.f(ev(mainWc, 'https://music.apple.com/us'), 'store:write'), true);
    assert.equal(ctx.f(ev(mainWc, 'https://evil.example/'), 'store:write'), false, 'main window, wrong origin');
    assert.equal(ctx.f(ev(mainWc, 'https://music.apple.com.evil.example/'), 'store:write'), false);
    assert.equal(ctx.f(ev(mainWc, undefined), 'store:write'), false, 'no frame url');
    assert.equal(ctx.f(ev(miniWc, 'file:///x/miniplayer.html'), 'miniplayer:cmd'), true);
    assert.equal(ctx.f(ev(miniWc, 'file:///x/miniplayer.html'), 'store:write'), false, 'mini player may not use other channels');
    assert.equal(ctx.f(ev(otherWc, 'https://music.apple.com/us'), 'miniplayer:cmd'), false, 'unknown window');
});

// Slice of main.mjs from the first occurrence of `from` up to (not including) `to`.
function slice(src, from, to) {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error('slice not found: ' + from);
    return src.slice(a, b);
}

// ── Main-only store keys ─────────────────────────────────────────────────────
// The store:read/write/delete handlers run for real against a fake store holding every credential.
function storeHandlers() {
    const handlers = {};
    const secrets = {
        drm_email: 'me@example.com', drm_password: 'hunter2', drm_verified: true,
        lastfm_api_key: 'k', lastfm_secret: 's', lastfm_sk: 'sk', lastfm_user: 'u', lb_token: 't',
        kapple_play_history: '[]',
    };
    const store = { ...secrets };
    const ctx = {
        Set, JSON, Object,
        ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
        _storeLoad: async () => store, _storeFlush: () => { },
    };
    vm.createContext(ctx);
    vm.runInContext('var _storeDirty = false;\n' + extractConst(MAIN, '_STORE_VALUE_MAX') + extractConst(MAIN, '_STORE_KEYS_MAX') +
        extractFn(MAIN, '_storeValueOk') + '\n' +
        slice(MAIN, 'const _storeKeyRe', "ipcMain.handle('dialog:choose-download-dir'") +
        ';globalThis.MAIN_ONLY = _MAIN_ONLY_STORE_KEYS;', ctx);
    return { handlers, store, secrets, mainOnly: ctx.MAIN_ONLY };
}

test('the page cannot read, overwrite or delete any main-only store key', async () => {
    const { handlers, store, secrets, mainOnly } = storeHandlers();
    for (const key of ['drm_email', 'drm_password', 'drm_verified', 'lastfm_api_key', 'lastfm_secret', 'lastfm_sk', 'lastfm_user', 'lb_token']) {
        assert.ok(mainOnly.has(key), key + ' is main-only');
        assert.equal(await handlers['store:read']({}, key), null, 'read ' + key);
        await handlers['store:write']({}, key, 'attacker');
        assert.deepEqual(store[key], secrets[key], 'write ' + key);
        await handlers['store:delete']({}, key);
        assert.deepEqual(store[key], secrets[key], 'delete ' + key);
    }
    // The page's own keys still work.
    assert.equal(await handlers['store:read']({}, 'kapple_play_history'), '[]');
    await handlers['store:write']({}, 'resumeEnabled', 'true');
    assert.equal(await handlers['store:read']({}, 'resumeEnabled'), 'true');
    await handlers['store:delete']({}, 'resumeEnabled');
    assert.equal(await handlers['store:read']({}, 'resumeEnabled'), null);
});

test('every store key main.mjs reads or writes itself is main-only', () => {
    const { mainOnly } = storeHandlers();
    const used = new Set();
    for (const m of MAIN.matchAll(/(?<![\w-])store\.([A-Za-z_]\w*)/g)) used.add(m[1]);   // not kapple-store.enc
    for (const m of MAIN.matchAll(/\(await _storeLoad\(\)\)\.([A-Za-z_]\w*)/g)) used.add(m[1]);
    assert.ok(used.size >= 8, 'found the credential keys');
    for (const k of used) assert.ok(mainOnly.has(k), `${k} is used by main.mjs but readable from the page`);
});

// ── Sender check covers every registration, including early ones and once ────
test('the IPC sender wrapper is installed before the first ipcMain registration', () => {
    const wrapAt = MAIN.indexOf('ipcMain.once = ');
    assert.ok(wrapAt > 0, 'ipcMain.once is wrapped');
    const first = MAIN.search(/ipcMain\.(on|once|handle)\(/);
    assert.ok(first > wrapAt, 'no handler is registered before the wrapper');
});

function wrappedIpc() {
    const mainWc = { id: 'main' }, miniWc = { id: 'mini' };
    const emitter = new EventEmitter();
    const ipcMain = Object.assign(emitter, { handle: (ch, fn) => { emitter.handlers = { ...emitter.handlers, [ch]: fn }; } });
    const app = { relaunched: 0, relaunch() { this.relaunched++; }, quit() { } };
    const ctx = { URL, Set, console: { warn() { } }, ipcMain, app, __mainWc: mainWc, __miniWc: miniWc };
    vm.createContext(ctx);
    vm.runInContext(`
        const win = { isDestroyed: () => false, webContents: __mainWc };
        const miniWin = { isDestroyed: () => false, webContents: __miniWc };
    ` + extractFn(MAIN, '_httpsHost') + '\n' +
        slice(MAIN, 'const _MINI_CHANNELS', "\nconst _appIconPath"), ctx);
    const ev = (sender, url) => ({ sender, senderFrame: { url } });
    return { ipcMain, app, ev, mainWc, miniWc };
}

test('early handlers refuse senders from other origins (app:restart)', () => {
    const { ipcMain, app, ev, mainWc, miniWc } = wrappedIpc();
    ipcMain.emit('app:restart', ev(mainWc, 'https://appleid.apple.com/auth'));
    ipcMain.emit('app:restart', ev(mainWc, 'https://evil.example/'));
    ipcMain.emit('app:restart', ev(miniWc, 'file:///x/miniplayer.html'));
    assert.equal(app.relaunched, 0);
    ipcMain.emit('app:restart', ev(mainWc, 'https://music.apple.com/us/browse'));
    assert.equal(app.relaunched, 1);
});

test('ipcMain.once is checked, and a refused message does not use it up', () => {
    const { ipcMain, ev, mainWc } = wrappedIpc();
    let fired = 0;
    ipcMain.once('app:ui-ready', () => { fired++; });
    ipcMain.emit('app:ui-ready', ev(mainWc, 'https://appleid.apple.com/'));
    ipcMain.emit('app:ui-ready', ev({ id: 'other' }, 'https://music.apple.com/us'));
    assert.equal(fired, 0);
    ipcMain.emit('app:ui-ready', ev(mainWc, 'https://music.apple.com/us'));
    ipcMain.emit('app:ui-ready', ev(mainWc, 'https://music.apple.com/us'));
    assert.equal(fired, 1, 'fires once for the allowed sender');
    assert.equal(ipcMain.listenerCount('app:ui-ready'), 0);
});

test('preload exposes kappleReady only on music.apple.com', () => {
    const PRELOAD = readFileSync(path.join(dir, '..', 'preload.cjs'), 'utf8');
    assert.match(PRELOAD, /if \(IS_APPLE_MUSIC\) contextBridge\.exposeInMainWorld\('kappleReady'/);
});

// ── CSP is stripped only where the bundles are injected ──────────────────────
test('CSP is stripped on music.apple.com only', () => {
    const ctx = { URL };
    vm.createContext(ctx);
    vm.runInContext(extractFn(MAIN, '_httpsHost') + extractFn(MAIN, '_stripCsp') + ';globalThis.f=_stripCsp;', ctx);
    const headers = () => ({
        'Content-Security-Policy': ["default-src 'self'"], 'content-security-policy-report-only': ['x'],
        'Cache-Control': ['no-store'],
    });
    for (const keep of ['https://appleid.apple.com/auth/authorize', 'https://idmsa.apple.com/appleauth', 'https://buy.music.apple.com/x',
        'https://music.apple.com.evil.example/', 'http://music.apple.com/', 'not a url']) {
        const h = headers(); ctx.f(keep, h);
        assert.deepEqual(h, headers(), keep);
    }
    const h = headers(); ctx.f('https://music.apple.com/us/browse', h);
    assert.deepEqual(h, { 'Cache-Control': ['no-store'] });
    assert.match(MAIN, /onHeadersReceived\(\(details, callback\) => \{[\s\S]{0,200}_stripCsp\(url, h\)/);
    assert.doesNotMatch(MAIN, /delete h\['content-security-policy'\]/i);
    // The page the bundles go into is the one host that loses its CSP.
    assert.match(MAIN, /_httpsHost\(win\.webContents\.getURL\(\)\) !== 'music\.apple\.com'/);
});

// ── Numeric view args ────────────────────────────────────────────────────────
test('view:zoom and view:bg-blur numbers are clamped, junk ignored', () => {
    const { _clampNum } = load('', ['_clampNum']);
    assert.equal(_clampNum(1.25, 0.5, 2.5), 1.25);
    assert.equal(_clampNum(100, 0.5, 2.5), 2.5);
    assert.equal(_clampNum(-3, 0, 80), 0);
    for (const bad of [NaN, Infinity, '0.75', 'abc', null, undefined, {}, true, "1');alert(1);('"])
        assert.equal(_clampNum(bad, 0, 80), null, String(bad));
    assert.match(MAIN, /statSync\(filePaths\[0\]\)[\s\S]{0,80}st\.size > _EQ_FILE_MAX/, 'eq:open-file checks the size before reading');
});

// ── Mini player quality badge ────────────────────────────────────────────────
function miniBadge() {
    const html = readFileSync(path.join(dir, '..', 'miniplayer.html'), 'utf8');
    const script = html.slice(html.indexOf('<script>') + 8, html.indexOf('</script>'));
    const el = {
        className: '', style: { display: '' }, title: '', children: [], htmlWrites: 0,
        set innerHTML(_v) { this.htmlWrites++; },
        set textContent(v) { this.children = [String(v)]; },
        get textContent() { return this.children.map(c => typeof c === 'string' ? c : c.textContent).join(''); },
        replaceChildren(...nodes) { this.children = nodes; },
    };
    const icon = { nodeName: 'svg', textContent: '', cloneNode() { return { nodeName: 'svg', textContent: '' }; } };
    const ctx = {
        $: () => el,
        DOMParser: class { parseFromString() { return { body: { firstChild: icon } }; } },
    };
    vm.createContext(ctx);
    vm.runInContext(extractConst(script, 'LOSSLESS_SVG') + extractConst(script, 'LOSSLESS_ICON') +
        extractFn(script, 'updateQBadge') + ';globalThis.f=updateQBadge;', ctx);
    return { update: ctx.f, el };
}

test('mini player renders a hostile codec string as text', () => {
    const { update, el } = miniBadge();
    const evil = '<img src=x onerror=alert(1)>';
    update({ codec: evil });
    assert.equal(el.textContent, evil.toUpperCase());
    assert.deepEqual(el.children, [evil.toUpperCase()], 'a single text node');
    update({ codec: 'aac', spatialAudio: 'binaural', bitDepth: '<b onmouseover=x>' });
    assert.equal(el.textContent, 'SPATIAL AUDIO · <b onmouseover=x>-bit');
    update({ codec: 'alac', sampleRate: 96000, bitDepth: 24 });
    assert.equal(el.children[0].nodeName, 'svg', 'icon is a node');
    assert.equal(el.children[1], ' HI-RES LOSSLESS · 24-bit / 96 kHz');
    assert.equal(el.htmlWrites, 0, 'innerHTML is never assigned');
});
