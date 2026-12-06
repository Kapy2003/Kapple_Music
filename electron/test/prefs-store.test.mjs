// electron-prefs.json is read once and then served from memory; savePrefs keeps it current.
//
//   node --test electron/test/prefs-store.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPrefsStore } from '../prefs-store.mjs';

const tmpFile = () => path.join(mkdtempSync(path.join(tmpdir(), 'kapple-prefs-')), 'sub', 'electron-prefs.json');
const countingRead = () => {
    const r = (f, enc) => { r.calls++; return readFileSync(f, enc); };
    r.calls = 0;
    return r;
};

test('missing file loads as {} and savePrefs creates it', () => {
    const file = tmpFile();
    const { loadPrefs, savePrefs } = createPrefsStore(file);
    assert.deepEqual(loadPrefs(), {});
    savePrefs({ zoomFactor: 1.2 });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { zoomFactor: 1.2 });
    assert.deepEqual(loadPrefs(), { zoomFactor: 1.2 });
});

test('the file is read once, however often loadPrefs runs', () => {
    const file = tmpFile();
    createPrefsStore(file).savePrefs({ bgBlur: 18 });
    const read = countingRead();
    const { loadPrefs, savePrefs } = createPrefsStore(file, { read });
    for (let i = 0; i < 50; i++) loadPrefs();
    savePrefs({ ...loadPrefs(), bgBlur: 30 });
    assert.equal(loadPrefs().bgBlur, 30);
    assert.equal(read.calls, 1);
});

test('each loadPrefs result is an independent deep copy', () => {
    const { loadPrefs, savePrefs } = createPrefsStore(tmpFile());
    savePrefs({ themePresets: [{ name: 'a' }], glass: { blur: 20 } });
    const p = loadPrefs();
    p.themePresets.push({ name: 'b' });
    p.glass.blur = 99;
    p.extra = true;
    assert.deepEqual(loadPrefs(), { themePresets: [{ name: 'a' }], glass: { blur: 20 } });
});

test('mutating the saved object afterwards does not change the cache', () => {
    const { loadPrefs, savePrefs } = createPrefsStore(tmpFile());
    const p = { list: [1] };
    savePrefs(p);
    p.list.push(2);
    p.late = 1;
    assert.deepEqual(loadPrefs(), { list: [1] });
});

test('cache matches what was written: values JSON drops stay dropped', () => {
    const { loadPrefs, savePrefs } = createPrefsStore(tmpFile());
    savePrefs({ a: 1, gone: undefined, fn() {} });
    assert.deepEqual(loadPrefs(), { a: 1 });
});

test('a failed write leaves the cache at the last saved state', () => {
    let fail = false;
    const writeAtomic = (f, d) => { if (fail) throw new Error('ENOSPC'); writeFileSync(f, d); };
    const { loadPrefs, savePrefs } = createPrefsStore(tmpFile(), { writeAtomic });
    savePrefs({ v: 1 });
    fail = true;
    assert.throws(() => savePrefs({ v: 2 }), /ENOSPC/);
    assert.deepEqual(loadPrefs(), { v: 1 });
});

test('a corrupt file loads as {} until the next save replaces it', () => {
    const file = tmpFile();
    createPrefsStore(file).savePrefs({});
    writeFileSync(file, '{ not json');
    const { loadPrefs, savePrefs } = createPrefsStore(file);
    assert.deepEqual(loadPrefs(), {});
    assert.deepEqual(loadPrefs(), {});
    savePrefs({ ok: true });
    assert.deepEqual(loadPrefs(), { ok: true });
});
