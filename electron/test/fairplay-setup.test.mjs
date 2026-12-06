// FairPlay library readiness (derived from fairplay-libs.lock) and the setup state Settings shows,
// plus the IPC wiring for its status and Retry.
//   node --test electron/test/fairplay-setup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { checkFairPlayLibs, createFairPlaySetup } from '../fairplay-setup.mjs';
import { parseLock } from '../fairplay-fetch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(path.join(here, '..', p), 'utf8');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const STUBS = ['libandroid.so', 'libOpenSLES.so', 'libdl.so'];

function install(libs, { stubs = STUBS } = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'fp-ready-'));
    const dir = path.join(root, 'lib64');
    mkdirSync(dir);
    const lockPath = path.join(root, 'fairplay-libs.lock');
    writeFileSync(lockPath, 'source https://a.example/x\n' +
        Object.entries(libs).map(([n, b]) => `${sha(b)}  ${n}`).join('\n') + '\n');
    for (const [n, b] of Object.entries(libs)) writeFileSync(path.join(dir, n), b);
    for (const s of stubs) writeFileSync(path.join(dir, s), 'stub');
    return { lockPath, dir };
}

test('ready when every pinned library matches and every stub exists', async () => {
    const t = install({ 'libA.so': 'a', 'libmedialibrarycore.so': 'm' });
    assert.deepEqual(await checkFairPlayLibs(t), { ready: true, missing: [] });
});

test('a missing or modified library and a missing stub are reported', async () => {
    const t = install({ 'libA.so': 'a', 'libmedialibrarycore.so': 'm', 'libz.so': 'z' }, { stubs: ['libandroid.so', 'libdl.so'] });
    writeFileSync(path.join(t.dir, 'libA.so'), 'partial');
    rmSync(path.join(t.dir, 'libmedialibrarycore.so'));
    assert.deepEqual(await checkFairPlayLibs(t), { ready: false, missing: ['libA.so', 'libmedialibrarycore.so', 'libOpenSLES.so'] });
});

test('an unreadable lock file is never ready', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'fp-ready-'));
    assert.deepEqual(await checkFairPlayLibs({ lockPath: path.join(dir, 'fairplay-libs.lock'), dir }),
        { ready: false, missing: ['fairplay-libs.lock'] });
});

test('the readiness check covers every library in the shipped lock file', () => {
    const { entries } = parseLock(read('../drm/fairplay-libs.lock'));
    assert.ok(entries.some(e => e.name === 'libmedialibrarycore.so'));
    assert.equal(entries.length, 22);
});

function fakeSetup({ checks, code = 0, throws = null }) {
    const calls = { fetch: 0, ready: 0, changes: [] };
    const setup = createFairPlaySetup({
        check: async () => checks.shift(),
        runFetch: async () => { calls.fetch++; if (throws) throw new Error(throws); return code; },
        onReady: () => { calls.ready++; },
        onChange: s => calls.changes.push(s.status),
    });
    return { setup, calls };
}

test('already installed: no download and no engine reload', async () => {
    const { setup, calls } = fakeSetup({ checks: [{ ready: true, missing: [] }] });
    assert.deepEqual(await setup.ensure(), { status: 'ready', failed: [], error: null });
    assert.equal(calls.fetch, 0);
    assert.equal(calls.ready, 0);
});

test('a failed download exposes the failed files, and retry recovers', async () => {
    const missing = ['libmedialibrarycore.so', 'libstoreservicescore.so'];
    const checks = [{ ready: false, missing }, { ready: false, missing }];
    const calls = { fetch: 0, ready: 0 };
    let code = 1;
    const setup = createFairPlaySetup({
        check: async () => checks.shift(),
        runFetch: async () => { calls.fetch++; return code; },
        onReady: () => { calls.ready++; },
    });
    assert.equal(setup.status().status, 'idle');
    const failed = await setup.ensure();
    assert.deepEqual(failed, { status: 'failed', failed: missing, error: 'the download failed (exit code 1)' });
    assert.deepEqual(setup.status(), failed);
    assert.equal(calls.ready, 0);

    checks.push({ ready: false, missing }, { ready: true, missing: [] });
    code = 0;
    assert.equal((await setup.ensure()).status, 'ready');
    assert.equal(calls.fetch, 2);
    assert.equal(calls.ready, 1);
});

test('a script that cannot start is reported as a setup failure', async () => {
    const { setup } = fakeSetup({ checks: [{ ready: false, missing: ['libz.so'] }, { ready: false, missing: ['libz.so'] }], throws: 'the download script is missing' });
    assert.deepEqual(await setup.ensure(), { status: 'failed', failed: ['libz.so'], error: 'the download script is missing' });
});

test('exit 0 with files still missing is still a failure', async () => {
    const { setup } = fakeSetup({ checks: [{ ready: false, missing: ['libz.so'] }, { ready: false, missing: ['libz.so'] }] });
    assert.equal((await setup.ensure()).error, 'the download finished but files are still missing');
});

test('a retry during a download joins it instead of starting another', async () => {
    let release;
    const checks = [{ ready: false, missing: ['libz.so'] }, { ready: true, missing: [] }];
    let fetches = 0;
    const setup = createFairPlaySetup({
        check: async () => checks.shift(),
        runFetch: () => { fetches++; return new Promise(r => { release = r; }); },
    });
    const first = setup.ensure();
    await new Promise(r => setImmediate(r));
    assert.equal(setup.status().status, 'downloading');
    const second = setup.ensure();
    assert.equal(second, first);
    release(0);
    assert.equal((await second).status, 'ready');
    assert.equal(fetches, 1);
});

test('main uses the lock-derived check and registers the setup IPC behind the sender check', () => {
    const main = read('main.mjs');
    assert.doesNotMatch(main, /FAIRPLAY_REQUIRED/);
    assert.match(main, /checkFairPlayLibs\(\{ lockPath: FAIRPLAY_LOCK, dir: FAIRPLAY_LIB64 \}\)/);
    const guard = main.indexOf('ipcMain.handle = (channel, fn)');
    assert.ok(guard > 0);
    for (const ch of ['fairplay:setup-status', 'fairplay:setup-retry']) {
        const at = main.indexOf(`ipcMain.handle('${ch}'`);
        assert.ok(at > guard, `${ch} must be registered after the IPC sender check`);
    }
    const preload = read('preload.cjs');
    assert.match(preload, /fairplaySetupStatus:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('fairplay:setup-status'\)/);
    assert.match(preload, /fairplaySetupRetry:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('fairplay:setup-retry'\)/);
    const ui = read('src/engine-playback.js');
    assert.match(ui, /fairplaySetupRetry\?\.\(\)/);
    assert.match(ui, /AAC playback still works/);
});
