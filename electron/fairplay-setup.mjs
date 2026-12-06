import path from 'node:path';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { parseLock, STUBS } from './fairplay-fetch.mjs';

// Linux FairPlay library setup as the app sees it: one readiness check derived from fairplay-libs.lock,
// and the state of the download (scripts/fetch-fairplay-libs.sh) that Settings shows with a Retry button.

function fileSha256(file) {
    return new Promise(resolve => {
        const hash = crypto.createHash('sha256');
        createReadStream(file)
            .on('error', () => resolve(null))
            .on('data', d => hash.update(d))
            .on('end', () => resolve(hash.digest('hex')));
    });
}

// Resolves { ready, missing }: missing lists, in lock order, every pinned library that is absent or does
// not match its SHA-256, then every absent stub. An unreadable or empty lock file is reported as missing.
export async function checkFairPlayLibs({ lockPath, dir }) {
    let entries = [];
    try { ({ entries } = parseLock(await readFile(lockPath, 'utf8'))); } catch { /* reported below */ }
    if (!entries.length) return { ready: false, missing: [path.basename(lockPath)] };
    const missing = [];
    for (const { sha256, name } of entries) {
        if (await fileSha256(path.join(dir, name)) !== sha256) missing.push(name);
    }
    for (const stub of STUBS) {
        try { await access(path.join(dir, stub)); } catch { missing.push(stub); }
    }
    return { ready: missing.length === 0, missing };
}

// status: 'idle' | 'checking' | 'downloading' | 'ready' | 'failed'. When failed, `failed` names the files
// still missing and `error` says why. check() is checkFairPlayLibs; runFetch() resolves the script's exit
// code; onReady runs only after a download completed the install. ensure() joins a run already in progress.
export function createFairPlaySetup({ check, runFetch, onReady = () => {}, onChange = () => {} }) {
    let state = { status: 'idle', failed: [], error: null };
    let running = null;
    const snapshot = () => ({ ...state, failed: [...state.failed] });
    const set = next => { state = { failed: [], error: null, ...next }; onChange(snapshot()); };

    async function run() {
        set({ status: 'checking' });
        if ((await check()).ready) { set({ status: 'ready' }); return snapshot(); }
        set({ status: 'downloading' });
        let code = null;
        let error = null;
        try { code = await runFetch(); } catch (e) { error = e?.message || String(e); }
        const after = await check();
        if (after.ready) {
            set({ status: 'ready' });
            onReady();
            return snapshot();
        }
        set({
            status: 'failed',
            failed: after.missing,
            error: error || (code === 0 ? 'the download finished but files are still missing' : `the download failed (exit code ${code})`),
        });
        return snapshot();
    }

    return {
        status: snapshot,
        ensure() {
            running ??= run().finally(() => { running = null; });
            return running;
        },
    };
}
