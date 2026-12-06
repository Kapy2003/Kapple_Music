// Runs scripts/fetch-fairplay-libs.sh against a fake curl (and a fake sleep) on PATH, so no network is used.
// The fake serves each URL by a per-URL plan of actions: ok (the right bytes), bad (wrong bytes),
// reset (curl exit 35, connection reset), 404 (curl exit 22), offline (curl exit 6); the last action repeats.
//   node --test electron/test/fairplay-fetch-script.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync } from 'node:fs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'fetch-fairplay-libs.sh');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const LIBS = { 'libA.so': Buffer.from('library A bytes'), 'libB.so': Buffer.from('library B bytes') };
const SRC1 = 'https://one.example/x';
const SRC2 = 'https://two.example/y';

const FAKE_CURL = `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do
    case "$1" in
        -o) out="$2"; shift 2 ;;
        *) url="$1"; shift ;;
    esac
done
echo "$url" >> "$FAKE/curl.log"
n=$(grep -cxF "$url" "$FAKE/curl.log")
plan=ok
while IFS=' ' read -r pat actions; do
    case "$url" in $pat) plan="$actions"; break ;; esac
done < "$FAKE/plan"
action=$(echo "$plan" | tr ',' '\\n' | sed -n "\${n}p")
[ -n "$action" ] || action=$(echo "$plan" | tr ',' '\\n' | tail -n 1)
case "$action" in
    ok) cat "$FAKE/files/\${url##*/}" > "$out"; [ -z "\${FAKE_SLOW:-}" ] || command -p sleep "$FAKE_SLOW" ;;
    bad) echo tampered > "$out" ;;
    reset) echo "curl: (35) Recv failure: Connection reset by peer" >&2; exit 35 ;;
    404) echo "curl: (22) The requested URL returned error: 404" >&2; exit 22 ;;
    offline) echo "curl: (6) Could not resolve host" >&2; exit 6 ;;
esac
`;

function setup(plan = '') {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'fp-sh-'));
    const fake = path.join(dir, 'fake');
    const bin = path.join(dir, 'bin');
    const stubs = path.join(dir, 'stubs');
    for (const d of [fake, path.join(fake, 'files'), bin, stubs]) mkdirSync(d, { recursive: true });
    for (const [n, b] of Object.entries(LIBS)) writeFileSync(path.join(fake, 'files', n), b);
    for (const n of ['libandroid.so', 'libOpenSLES.so', 'libdl.so']) writeFileSync(path.join(stubs, n), 'stub');
    writeFileSync(path.join(fake, 'plan'), plan);
    writeFileSync(path.join(bin, 'curl'), FAKE_CURL);
    writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\necho "$1" >> "$FAKE/sleep.log"\n');
    chmodSync(path.join(bin, 'curl'), 0o755);
    chmodSync(path.join(bin, 'sleep'), 0o755);
    const lock = path.join(dir, 'fairplay-libs.lock');
    writeFileSync(lock, `# test\nsource ${SRC1}\nsource ${SRC2}\n` +
        Object.entries(LIBS).map(([n, b]) => `${sha(b)}  ${n}`).join('\n') + '\n');
    return { dir, fake, bin, stubs, lock, dest: path.join(dir, 'lib64') };
}

function run(t, extraEnv = {}) {
    return new Promise(resolve => {
        const p = spawn('sh', [SCRIPT, '--dest', t.dest, '--lock', t.lock, '--stubs', t.stubs, '--quiet'], {
            env: { ...process.env, PATH: `${t.bin}:${process.env.PATH}`, FAKE: t.fake, ...extraEnv },
        });
        let stderr = '';
        p.stderr.on('data', d => { stderr += d; });
        p.on('close', code => resolve({ code, stderr }));
    });
}
const lines = f => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
const curlLog = t => lines(path.join(t.fake, 'curl.log'));
const sleepLog = t => lines(path.join(t.fake, 'sleep.log'));
const installed = (t, n) => existsSync(path.join(t.dest, n)) && readFileSync(path.join(t.dest, n)).equals(LIBS[n]);
const leftovers = t => readdirSync(t.dest).filter(n => n.endsWith('.part'));

test('a reset connection is retried with backoff on the same source', async () => {
    const t = setup(`${SRC1}/libA.so reset,reset,ok\n`);
    const r = await run(t);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(installed(t, 'libA.so') && installed(t, 'libB.so'));
    assert.deepEqual(curlLog(t).filter(u => u.endsWith('libA.so')), [`${SRC1}/libA.so`, `${SRC1}/libA.so`, `${SRC1}/libA.so`]);
    assert.deepEqual(sleepLog(t), ['2', '4']);
    assert.deepEqual(leftovers(t), []);
});

test('retries are bounded, then the next source is used', async () => {
    const t = setup(`${SRC1}/libA.so reset\n`);
    const r = await run(t);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(installed(t, 'libA.so'));
    assert.deepEqual(curlLog(t).filter(u => u.endsWith('libA.so')),
        [`${SRC1}/libA.so`, `${SRC1}/libA.so`, `${SRC1}/libA.so`, `${SRC2}/libA.so`]);
    assert.deepEqual(sleepLog(t), ['2', '4']);
});

test('a 404 is not retried and falls through to the next source', async () => {
    const t = setup(`${SRC1}/libB.so 404\n`);
    const r = await run(t);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(installed(t, 'libB.so'));
    assert.deepEqual(curlLog(t).filter(u => u.endsWith('libB.so')), [`${SRC1}/libB.so`, `${SRC2}/libB.so`]);
    assert.deepEqual(sleepLog(t), []);
});

test('offline (no DNS) is not retried, so a run without network fails fast', async () => {
    const t = setup('* offline\n');
    const r = await run(t);
    assert.equal(r.code, 1);
    assert.equal(curlLog(t).length, 4); // 2 files x 2 sources, one try each
    assert.deepEqual(sleepLog(t), []);
    assert.match(r.stderr, /missing: libA\.so libB\.so/);
});

test('a file missing from every source fails the run and names it', async () => {
    const t = setup(`*/libB.so 404\n`);
    const r = await run(t);
    assert.equal(r.code, 1);
    assert.ok(installed(t, 'libA.so'));
    assert.equal(existsSync(path.join(t.dest, 'libB.so')), false);
    assert.match(r.stderr, /missing: libB\.so/);
    assert.deepEqual(leftovers(t), []);
});

test('a checksum mismatch is refused and the next source is tried', async () => {
    const t = setup(`${SRC1}/libA.so bad\n`);
    const r = await run(t);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(installed(t, 'libA.so'));
    assert.match(r.stderr, /libA\.so from https:\/\/one\.example\/x failed or did not match/);
});

test('a file that never matches its checksum is not installed', async () => {
    const t = setup(`*/libA.so bad\n`);
    const r = await run(t);
    assert.equal(r.code, 1);
    assert.equal(existsSync(path.join(t.dest, 'libA.so')), false);
    assert.match(r.stderr, /missing: libA\.so/);
    assert.deepEqual(leftovers(t), []);
});

test('a partial install only downloads what is absent or wrong', async () => {
    const t = setup();
    mkdirSync(t.dest, { recursive: true });
    writeFileSync(path.join(t.dest, 'libA.so'), LIBS['libA.so']);
    writeFileSync(path.join(t.dest, 'libB.so'), 'truncated');
    const r = await run(t);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(curlLog(t), [`${SRC1}/libB.so`]);
    assert.ok(installed(t, 'libB.so'));
});

test('a rerun with everything in place downloads nothing', async () => {
    const t = setup();
    assert.equal((await run(t)).code, 0);
    const before = curlLog(t).length;
    const r = await run(t);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(curlLog(t).length, before);
    for (const n of ['libandroid.so', 'libOpenSLES.so', 'libdl.so']) assert.ok(existsSync(path.join(t.dest, n)));
});

test('concurrent runs do not clobber each other\'s downloads', async () => {
    const t = setup();
    // Each download stays "in flight" for a moment, so both runs write their temporary files at once.
    const [a, b] = await Promise.all([run(t, { FAKE_SLOW: '0.3' }), run(t, { FAKE_SLOW: '0.3' })]);
    assert.equal(a.code, 0, a.stderr);
    assert.equal(b.code, 0, b.stderr);
    assert.doesNotMatch(a.stderr + b.stderr, /failed/);
    assert.ok(installed(t, 'libA.so') && installed(t, 'libB.so'));
    assert.deepEqual(readdirSync(t.dest).filter(n => n.startsWith('.')), []);
});
