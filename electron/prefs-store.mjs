import { readFileSync, mkdirSync } from 'fs';
import path from 'path';
import { writeFileAtomicSync } from './atomic-write.mjs';

// electron-prefs.json, read from disk once. loadPrefs() runs from dozens of places, slider drags
// included, and each call used to be a synchronous read + parse on the main thread. This process
// is the file's only writer (single-instance lock), so after the first read savePrefs() keeps the
// cached text current. The cache holds the file's text, not an object: every loadPrefs() parses
// it again, so each caller gets its own copy to mutate, exactly as when it re-read the file.
export function createPrefsStore(file, { read = readFileSync, writeAtomic = writeFileAtomicSync } = {}) {
    let text = null;
    function loadPrefs() {
        if (text === null) {
            try { text = read(file, 'utf8'); } catch { text = '{}'; }
        }
        try { return JSON.parse(text); } catch { return {}; }
    }
    function savePrefs(p) {
        const next = JSON.stringify(p, null, 2);
        mkdirSync(path.dirname(file), { recursive: true });
        writeAtomic(file, next);
        text = next; // only after the write succeeded, so the cache never runs ahead of the disk
    }
    return { loadPrefs, savePrefs };
}
