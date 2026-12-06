// The Apple ID password is only kept when a real keyring protects the store.
//   node --test electron/test/secret-store.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { hasStrongEncryption, dropUnsafePassword, applySignIn } from '../secret-store.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const MAIN = readFileSync(path.join(dir, '..', 'main.mjs'), 'utf8');

// A stand-in for Electron's safeStorage. 'encrypts' by wrapping, so a test can tell the formats apart.
const fakeSafeStorage = (available, backend) => ({
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: (s) => Buffer.from('ENC:' + s),
    decryptString: (b) => { const s = b.toString('utf8'); if (!s.startsWith('ENC:')) throw new Error('bad'); return s.slice(4); },
});

test('hasStrongEncryption: only a real keyring counts', () => {
    assert.equal(hasStrongEncryption(fakeSafeStorage(false, 'gnome_libsecret'), 'linux'), false, 'unavailable');
    assert.equal(hasStrongEncryption(fakeSafeStorage(true, 'basic_text'), 'linux'), false, 'basic_text');
    assert.equal(hasStrongEncryption(fakeSafeStorage(true, 'unknown'), 'linux'), false, 'unknown');
    for (const b of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'])
        assert.equal(hasStrongEncryption(fakeSafeStorage(true, b), 'linux'), true, b);
    assert.equal(hasStrongEncryption({ isEncryptionAvailable: () => true }, 'linux'), false, 'backend cannot be checked');
    assert.equal(hasStrongEncryption({ isEncryptionAvailable: () => true }, 'win32'), true, 'DPAPI');
    assert.equal(hasStrongEncryption({ isEncryptionAvailable: () => true }, 'darwin'), true, 'Keychain');
    assert.equal(hasStrongEncryption({ isEncryptionAvailable: () => false }, 'win32'), false);
    assert.equal(hasStrongEncryption({ isEncryptionAvailable: () => { throw new Error('x'); } }, 'linux'), false);
});

test('applySignIn: the password is not kept without a keyring, the email is', () => {
    const store = { drm_password: 'old' };
    assert.equal(applySignIn(store, { email: ' me@example.com ', password: 'secret', remember: true }, false), false);
    assert.deepEqual(store, { drm_email: 'me@example.com', drm_verified: true });
});

test('applySignIn: with a keyring the password is kept when asked for', () => {
    const store = {};
    assert.equal(applySignIn(store, { email: 'me@example.com', password: 'secret', remember: true }, true), true);
    assert.deepEqual(store, { drm_email: 'me@example.com', drm_verified: true, drm_password: 'secret' });
    assert.equal(applySignIn(store, { email: 'me@example.com', password: 'secret', remember: false }, true), false);
    assert.equal('drm_password' in store, false, 'unticked: the old password goes');
    for (const password of ['', 'x'.repeat(257), 7])
        assert.equal(applySignIn({}, { email: 'a@b.c', password, remember: true }, true), false, String(password).slice(0, 8));
});

test('dropUnsafePassword: removes the password only from a weak store', () => {
    const weak = { drm_email: 'me@example.com', drm_password: 'secret', other: 1 };
    assert.equal(dropUnsafePassword(weak, false), true);
    assert.deepEqual(weak, { drm_email: 'me@example.com', other: 1 });
    assert.equal(dropUnsafePassword(weak, false), false, 'nothing left to remove');
    const strong = { drm_password: 'secret' };
    assert.equal(dropUnsafePassword(strong, true), false);
    assert.equal(strong.drm_password, 'secret');
});

// The real _storeLoad from main.mjs, run against a fake file and safeStorage.
function extractFn(src, name) {
    const m = new RegExp('(async\\s+)?function\\s+' + name + '\\s*\\(').exec(src);
    if (!m) throw new Error('function not found: ' + name);
    const open = src.indexOf('{', m.index);
    let depth = 0;
    for (let j = open; j < src.length; j++) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
    }
    throw new Error('unbalanced braces: ' + name);
}
async function loadStore(fileBytes, safeStorage) {
    const ctx = { JSON, console: { log() { }, warn() { } }, safeStorage, hasStrongEncryption, dropUnsafePassword,
        readFileAsync: async () => fileBytes, migrateStoreKeys: () => false, STORE_FILE: 'kapple-store.enc', flushes: 0 };
    vm.createContext(ctx);
    vm.runInContext('let _storeCache = null, _storeDirty = false; function _storeFlush() { flushes++; }\n' +
        extractFn(MAIN, '_storeLoad') + '\n;globalThis.load = _storeLoad; globalThis.dirty = () => _storeDirty;', ctx);
    const store = await ctx.load();
    return { store, flushes: ctx.flushes, dirty: ctx.dirty() };
}
const saved = { drm_email: 'me@example.com', drm_verified: true, drm_password: 'secret', kapple_resume_state: { t: 1 } };

test('_storeLoad: a password left in a plaintext store is removed on the next load', async () => {
    const r = await loadStore(Buffer.from(JSON.stringify(saved)), fakeSafeStorage(false, 'unknown'));
    assert.equal('drm_password' in r.store, false);
    assert.equal(r.store.drm_email, 'me@example.com', 'the email stays');
    assert.deepEqual(r.store.kapple_resume_state, { t: 1 }, 'the rest of the store stays');
    assert.equal(r.dirty, true);
    assert.equal(r.flushes, 1, 'written back without the password');
});

test('_storeLoad: a password in a basic_text store is removed on the next load', async () => {
    const ss = fakeSafeStorage(true, 'basic_text');
    const r = await loadStore(ss.encryptString(JSON.stringify(saved)), ss);
    assert.equal('drm_password' in r.store, false);
    assert.equal(r.store.drm_email, 'me@example.com');
    assert.equal(r.flushes, 1);
});

test('_storeLoad: with a real keyring the password is kept and nothing is rewritten', async () => {
    const ss = fakeSafeStorage(true, 'gnome_libsecret');
    const r = await loadStore(ss.encryptString(JSON.stringify(saved)), ss);
    assert.equal(r.store.drm_password, 'secret');
    assert.equal(r.flushes, 0);
});

test('drm:save-credentials and the sheet query go through the keyring check', () => {
    const save = MAIN.slice(MAIN.indexOf("ipcMain.handle('drm:save-credentials'"), MAIN.indexOf("ipcMain.handle('drm:saved-email'"));
    assert.match(save, /applySignIn\(store, c, hasStrongEncryption\(safeStorage\)\)/);
    assert.doesNotMatch(save, /store\.drm_password\s*=/, 'the password is only set through applySignIn');
    assert.match(MAIN, /ipcMain\.handle\('drm:can-remember-password', \(\) => hasStrongEncryption\(safeStorage\)\)/);
    const preload = readFileSync(path.join(dir, '..', 'preload.cjs'), 'utf8');
    assert.match(preload, /drmCanRememberPassword:.*'drm:can-remember-password'/);
});
