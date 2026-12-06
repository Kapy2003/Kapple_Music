// Persistent diagnostics log. A launcher-started app has no terminal (stdout/stderr are /dev/null),
// so engine, FairPlay setup and main-process output is also kept in a small rotating file:
// ${XDG_STATE_HOME:-~/.local/state}/kapple-music/kapple.log (+ .1, .2). Directory 0700, files 0600.
// Secrets are redacted before anything is written. Logging must never break the app: any
// filesystem error turns the sink into a no-op.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { format as formatArgs } from 'node:util';

export function stateLogDir(env = process.env, home = os.homedir()) {
    const base = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
        ? env.XDG_STATE_HOME : path.join(home, '.local', 'state');
    return path.join(base, 'kapple-music');
}

const R = '[redacted]';
// Quantifiers are bounded so a long base64 blob in engine output cannot make a rule quadratic.
const RULES = [
    // Whole header values: "Authorization: Bearer …", "Cookie: …", "Media-User-Token: …".
    [/\b((?:proxy-)?authorization|set-cookie|cookie|x-apple-[\w-]{0,40}token|(?:media|music)-user-token)(["']?\s*[:=]\s*["']?)[^"'\r\n]+/gi, `$1$2${R}`],
    [/\bBearer\s+[\w.~+/=-]+/gi, `Bearer ${R}`],
    // key=value / "key": "value" / key: value for token-like and account fields (quotes are kept).
    [/\b([\w-]{0,40}(?:token|secret|password|passwd|cookie|session[-_]?key|api[-_]?key)|e-?mail|apple[-_]?id|account[-_]?name|user[-_]?name)(["']?\s*[:=]\s*)(?!(?:true|false|null|undefined)\b)("[^"]*"|'[^']*'|[^\s,;&}"']+)/gi,
        (_, key, sep, val) => `${key}${sep}${/^["']/.test(val) ? val[0] + R + val[0] : R}`],
    // JWTs (Apple developer tokens) wherever they appear.
    [/\beyJ[\w-]{6,}\.[\w-]+(?:\.[\w-]*)?/g, R],
    // Signed URLs carry their credentials in the query string.
    [/\b(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>]*/gi, `$1?${R}`],
    [/[\w.%+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}\.[a-z]{2,24}\b/gi, '[email]'],
];

export function redact(text) {
    let s = String(text);
    for (const [re, to] of RULES) s = s.replace(re, to);
    return s;
}

const MAX_PARTIAL = 64 * 1024;

export function createLogSink({ dir, name = 'kapple.log', maxBytes = 2 * 1024 * 1024, maxFiles = 3,
    now = () => new Date(), fsImpl = fs } = {}) {
    const file = path.join(dir, name);
    let fd = null;
    let size = 0;
    let disabled = false;
    const partial = new Map(); // per stream: the unterminated line, so a secret split across chunks is still redacted

    const disable = () => {
        disabled = true;
        if (fd != null) { try { fsImpl.closeSync(fd); } catch { } }
        fd = null;
    };
    const open = () => {
        fsImpl.mkdirSync(dir, { recursive: true, mode: 0o700 });
        try { fsImpl.chmodSync(dir, 0o700); } catch { }
        fd = fsImpl.openSync(file, 'a', 0o600);
        fsImpl.fchmodSync(fd, 0o600);
        size = fsImpl.fstatSync(fd).size;
    };
    const rotate = () => {
        fsImpl.closeSync(fd);
        fd = null;
        for (let i = maxFiles - 1; i >= 1; i--) {
            const from = i === 1 ? file : `${file}.${i - 1}`;
            try { fsImpl.renameSync(from, `${file}.${i}`); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        }
        if (maxFiles <= 1) fsImpl.unlinkSync(file);
        open();
    };
    // Synchronous appends from the single main-process thread: writes never interleave and
    // nothing is left buffered when the app exits.
    const append = (data) => {
        if (disabled) return;
        try {
            if (fd == null) open();
            let buf = Buffer.from(data);
            if (buf.length > maxBytes) buf = buf.subarray(buf.length - maxBytes);
            if (size > 0 && size + buf.length > maxBytes) rotate();
            fsImpl.writeSync(fd, buf);
            size += buf.length;
        } catch { disable(); }
    };
    const format = (source, gen, line) =>
        `${now().toISOString()} [${source}${gen ? `#${gen}` : ''}] ${redact(line)}\n`;

    return {
        file,
        dir,
        get enabled() { return !disabled; },
        // Whole message (may span lines).
        write(source, text, gen) {
            if (disabled) return;
            append(String(text).split(/\r?\n/).map(l => format(source, gen, l)).join(''));
        },
        // A raw chunk from a child pipe: only complete lines are written; the rest waits for the next chunk.
        chunk(source, data, gen) {
            if (disabled) return;
            const key = `${source}#${gen ?? ''}`;
            const lines = ((partial.get(key)?.rest ?? '') + String(data)).split(/\r?\n/);
            let rest = lines.pop();
            if (rest.length > MAX_PARTIAL) { lines.push(rest); rest = ''; }
            if (rest) partial.set(key, { source, gen, rest }); else partial.delete(key);
            if (lines.length) append(lines.map(l => format(source, gen, l)).join(''));
        },
        flush() {
            for (const { source, gen, rest } of partial.values()) append(format(source, gen, rest));
            partial.clear();
        },
        close() { this.flush(); disable(); },
    };
}

// Copy console.log/warn/error into the sink as `main` while keeping terminal output. Output
// already written to the sink under its own source goes through `quiet` to avoid a second copy.
export function teeConsole(sink, con = console) {
    let muted = false;
    for (const m of ['log', 'warn', 'error']) {
        const orig = con[m].bind(con);
        con[m] = (...args) => {
            orig(...args);
            if (!muted) { try { sink.write('main', formatArgs(...args)); } catch { } }
        };
    }
    return function quiet(fn) {
        muted = true;
        try { fn(); } finally { muted = false; }
    };
}

