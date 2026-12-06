// Persistent diagnostics log: rotation, permissions, redaction, and failure tolerance.
//   node --test electron/test/logger.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, statSync, chmodSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogSink, redact, stateLogDir, teeConsole } from '../logger.mjs';

const tmp = (t) => {
    const d = mkdtempSync(path.join(tmpdir(), 'kapple-log-'));
    t.after(() => { try { chmodSync(d, 0o700); } catch { } rmSync(d, { recursive: true, force: true }); });
    return d;
};
const fixedNow = () => new Date('2026-01-02T03:04:05.000Z');

test('stateLogDir follows XDG_STATE_HOME and falls back to ~/.local/state', () => {
    assert.equal(stateLogDir({ XDG_STATE_HOME: '/x/state' }, '/home/u'), '/x/state/kapple-music');
    assert.equal(stateLogDir({}, '/home/u'), '/home/u/.local/state/kapple-music');
    // A relative value is invalid per the XDG spec.
    assert.equal(stateLogDir({ XDG_STATE_HOME: 'rel' }, '/home/u'), '/home/u/.local/state/kapple-music');
});

test('lines carry timestamp, source and engine generation', (t) => {
    const dir = path.join(tmp(t), 'kapple-music');
    const sink = createLogSink({ dir, now: fixedNow });
    sink.write('main', 'hello');
    sink.chunk('engine', Buffer.from('first\nsec'), 1);
    sink.chunk('engine', Buffer.from('ond\n'), 1);
    sink.chunk('engine', 'restarted\n', 2);
    sink.chunk('fairplay', 'partial');
    sink.close();
    assert.equal(readFileSync(sink.file, 'utf8'),
        '2026-01-02T03:04:05.000Z [main] hello\n' +
        '2026-01-02T03:04:05.000Z [engine#1] first\n' +
        '2026-01-02T03:04:05.000Z [engine#1] second\n' +
        '2026-01-02T03:04:05.000Z [engine#2] restarted\n' +
        '2026-01-02T03:04:05.000Z [fairplay] partial\n');
});

test('directory is 0700 and log files 0600, also after rotation', { skip: process.platform === 'win32' }, (t) => {
    const dir = path.join(tmp(t), 'kapple-music');
    const sink = createLogSink({ dir, maxBytes: 200, maxFiles: 3 });
    for (let i = 0; i < 20; i++) sink.write('main', `line ${i} ${'x'.repeat(40)}`);
    sink.close();
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    const files = readdirSync(dir);
    assert.deepEqual(files.sort(), ['kapple.log', 'kapple.log.1', 'kapple.log.2']);
    for (const f of files) assert.equal(statSync(path.join(dir, f)).mode & 0o777, 0o600, f);
});

test('existing loose permissions are tightened', { skip: process.platform === 'win32' }, (t) => {
    const dir = tmp(t);
    chmodSync(dir, 0o755);
    writeFileSync(path.join(dir, 'kapple.log'), 'old\n', { mode: 0o644 });
    chmodSync(path.join(dir, 'kapple.log'), 0o644);
    const sink = createLogSink({ dir });
    sink.write('main', 'new');
    sink.close();
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(sink.file).mode & 0o777, 0o600);
    assert.match(readFileSync(sink.file, 'utf8'), /^old\n.*\[main\] new\n$/);
});

test('rotation keeps the newest data within the size cap', (t) => {
    const dir = tmp(t);
    const maxBytes = 1024, maxFiles = 3;
    const sink = createLogSink({ dir, maxBytes, maxFiles, now: fixedNow });
    const N = 500;
    for (let i = 0; i < N; i++) sink.write('engine', `record ${String(i).padStart(4, '0')}`, 1);
    sink.close();
    const files = readdirSync(dir).sort();
    assert.deepEqual(files, ['kapple.log', 'kapple.log.1', 'kapple.log.2']);
    let total = 0;
    for (const f of files) {
        const n = statSync(path.join(dir, f)).size;
        assert.ok(n <= maxBytes, `${f} is ${n} bytes`);
        total += n;
    }
    assert.ok(total <= maxBytes * maxFiles);
    // Oldest first: .2, .1, current. Records must be contiguous and end with the newest.
    const all = ['kapple.log.2', 'kapple.log.1', 'kapple.log']
        .map(f => readFileSync(path.join(dir, f), 'utf8')).join('');
    const ids = [...all.matchAll(/record (\d+)/g)].map(m => Number(m[1]));
    assert.equal(ids.at(-1), N - 1);
    ids.forEach((id, i) => { if (i) assert.equal(id, ids[i - 1] + 1); });
    assert.ok(!ids.includes(0), 'oldest records were dropped');
    assert.ok(all.split('\n').filter(Boolean).every(l => /^\S+ \[engine#1\] record \d{4}$/.test(l)), 'no torn lines');
});

test('an oversize message is cut to the cap rather than overflowing it', (t) => {
    const dir = tmp(t);
    const sink = createLogSink({ dir, maxBytes: 100, maxFiles: 2 });
    sink.write('main', 'y'.repeat(5000));
    sink.close();
    assert.ok(statSync(sink.file).size <= 100);
});

test('an unwritable log directory is a silent no-op', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
    const parent = tmp(t);
    chmodSync(parent, 0o500);
    const sink = createLogSink({ dir: path.join(parent, 'kapple-music') });
    assert.doesNotThrow(() => {
        sink.write('main', 'a');
        sink.chunk('engine', 'b\n', 1);
        sink.flush();
        sink.close();
    });
    assert.equal(sink.enabled, false);
    assert.deepEqual(readdirSync(parent), []);
});

test('a path that is a file, not a directory, is a silent no-op', (t) => {
    const parent = tmp(t);
    writeFileSync(path.join(parent, 'kapple-music'), '');
    const sink = createLogSink({ dir: path.join(parent, 'kapple-music') });
    assert.doesNotThrow(() => sink.write('main', 'a'));
    assert.equal(sink.enabled, false);
});

test('write errors after opening disable the sink instead of throwing', (t) => {
    const dir = tmp(t);
    const fsImpl = {
        mkdirSync() {}, chmodSync() {}, openSync: () => 3, fchmodSync() {}, fstatSync: () => ({ size: 0 }),
        closeSync() {}, renameSync() {}, unlinkSync() {},
        writeSync() { const e = new Error('no space'); e.code = 'ENOSPC'; throw e; },
    };
    const sink = createLogSink({ dir, fsImpl });
    assert.doesNotThrow(() => sink.write('main', 'a'));
    assert.equal(sink.enabled, false);
});

test('redacts bearer and media-user tokens and Authorization headers', () => {
    const jwt = 'eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJBQkMifQ.c2lnbmF0dXJl';
    const cases = [
        [`Authorization: Bearer ${jwt}`, 'Authorization: [redacted]'],
        ['authorization=Basic dXNlcjpwYXNz', 'authorization=[redacted]'],
        ['req headers {"Authorization":"Bearer abc.def","Origin":"x"}', 'req headers {"Authorization":"[redacted]","Origin":"x"}'],
        ['Media-User-Token: AkS3mUt0kenValue+/=', 'Media-User-Token: [redacted]'],
        ['x-apple-music-user-token=AkS3mUt0ken', 'x-apple-music-user-token=[redacted]'],
        ['sending Bearer abc123.def-456 upstream', 'sending Bearer [redacted] upstream'],
        [`dev token ${jwt} cached`, 'dev token [redacted] cached'],
        ['{"music_token":"Aabc+def==","dev_token":"eyJx"}', '{"music_token":"[redacted]","dev_token":"[redacted]"}'],
        ['MUSIC_TOKEN=Aabcdef', 'MUSIC_TOKEN=[redacted]'],
        ['Cookie: myacinfo=secret; itspod=1', 'Cookie: [redacted]'],
    ];
    for (const [input, want] of cases) assert.equal(redact(input), want, input);
});

test('redacts signed URL query strings, emails and passwords', () => {
    const cases = [
        ['GET https://aod.itunes.apple.com/itunes-assets/x/P123.m4a?a=1&sig=ABCDEF&exp=99 200',
            'GET https://aod.itunes.apple.com/itunes-assets/x/P123.m4a?[redacted] 200'],
        ['fetch "https://play.itunes.apple.com/WebObjects/MZPlay.woa/hls/playlist.m3u8?token=zzz"',
            'fetch "https://play.itunes.apple.com/WebObjects/MZPlay.woa/hls/playlist.m3u8?[redacted]"'],
        ['login {"email":"someone@example.com","password":"hunter2 with spaces"}',
            'login {"email":"[redacted]","password":"[redacted]"}'],
        ['signing in as someone.else+tag@icloud.com', 'signing in as [email]'],
        ['password=hunter2&appleId=a@b.co', 'password=[redacted]&appleId=[redacted]'],
        ["username: 'jdoe'", "username: '[redacted]'"],
    ];
    for (const [input, want] of cases) assert.equal(redact(input), want, input);
});

test('keeps the diagnostics that made these logs necessary', () => {
    const keep = [
        '[!] devToken error: code=6, message=none',
        '[!] devToken error: token field missing in response',
        'SVError: Invalid CKC error',
        '[!] failed to get music token (refresh); trying cached MUSIC_TOKEN',
        '[drm] key context unavailable: device token is missing',
        'state {"hasToken":true,"session":"valid"}',
        'GET https://amp-api.music.apple.com/v1/catalog/us/songs/123 404',
    ];
    for (const line of keep) assert.equal(redact(line), line);
});

test('redaction applies to written lines, including tokens split across pipe chunks', (t) => {
    const dir = tmp(t);
    const sink = createLogSink({ dir });
    sink.write('main', 'Authorization: Bearer s3cr3tTok');
    sink.chunk('engine', 'Media-User-Token: AAAA', 1);
    sink.chunk('engine', 'BBBBsecret\n', 1);
    sink.close();
    const text = readFileSync(sink.file, 'utf8');
    assert.ok(!/s3cr3t|AAAA|BBBB/.test(text), text);
    assert.match(text, /\[engine#1\] Media-User-Token: \[redacted\]/);
});

test('teeConsole keeps terminal output, logs as main, and quiet() suppresses the copy', (t) => {
    const dir = tmp(t);
    const sink = createLogSink({ dir, now: fixedNow });
    const seen = [];
    const con = { log: (...a) => seen.push(['log', ...a]), warn: (...a) => seen.push(['warn', ...a]), error: (...a) => seen.push(['error', ...a]) };
    const quiet = teeConsole(sink, con);
    con.log('[Kapple Music] started', 42);
    con.error(new Error('boom'));
    quiet(() => con.warn('[engine] already logged'));
    sink.close();
    assert.equal(seen.length, 3);
    assert.deepEqual(seen[2], ['warn', '[engine] already logged']);
    const text = readFileSync(sink.file, 'utf8');
    assert.match(text, /\[main\] \[Kapple Music\] started 42\n/);
    assert.match(text, /\[main\] Error: boom\n/);
    assert.ok(!text.includes('already logged'));
});

test('redaction stays fast on long unbroken engine output', () => {
    const blob = 'a-'.repeat(32 * 1024) + 'A+/'.repeat(20000);
    const t0 = process.hrtime.bigint();
    redact(blob);
    assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 1000);
});
