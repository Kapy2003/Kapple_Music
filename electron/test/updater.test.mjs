import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { applyAppImageUpdate, checkAppUpdate, detectInstallMode, downloadAsset, isNewerVersion, launchInstallerUpdate } from '../updater.mjs';
import { writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, statSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('isNewerVersion compares semver strings accurately', () => {
    assert.equal(isNewerVersion('v1.2.0', '1.1.1'), true);
    assert.equal(isNewerVersion('1.1.2', '1.1.1'), true);
    assert.equal(isNewerVersion('2.0.0', '1.9.9'), true);
    assert.equal(isNewerVersion('1.1.1', '1.1.1'), false);
    assert.equal(isNewerVersion('1.1.0', '1.1.1'), false);
    assert.equal(isNewerVersion('1.0.9', '1.1.0'), false);
    assert.equal(isNewerVersion('v1.1.1-alpha.1', '1.1.1'), false);
    assert.equal(isNewerVersion('v1.1.2-alpha.1', '1.1.1'), true);
    assert.equal(isNewerVersion('', '1.1.1'), false);
    assert.equal(isNewerVersion('v1.2.0', ''), false);
});

test('checkAppUpdate detects newer release and keeps verification metadata for the selected asset', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'kapple-installed-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(path.join(root, 'resources'));
    writeFileSync(path.join(root, 'resources', 'BUILD_INFO'), '');
    const mockRelease = {
        tag_name: 'v1.2.0',
        html_url: 'https://github.com/Kapy2003/Kapple_Music/releases/tag/v1.2.0',
        body: 'Release notes here',
        assets: [
            {
                name: 'kapple-music.run',
                browser_download_url: 'https://example.com/kapple-music.run',
                digest: `sha256:${'1'.repeat(64)}`,
                size: 120000000,
            },
            {
                name: 'Kapple-Music-1.2.0-x86_64.AppImage',
                browser_download_url: 'https://example.com/Kapple-Music-1.2.0-x86_64.AppImage',
                digest: `sha256:${'2'.repeat(64)}`,
                size: 130000000,
            },
        ],
    };

    let fetchCount = 0;
    const mockFetch = async () => {
        fetchCount++;
        return {
            ok: true,
            status: 200,
            json: async () => mockRelease,
        };
    };

    const res = await checkAppUpdate({
        currentVersion: '1.1.1',
        netFetch: mockFetch,
        force: true,
        envAppImage: '/tmp/test.AppImage',
    });

    assert.equal(res.hasUpdate, true);
    assert.equal(res.currentVersion, '1.1.1');
    assert.equal(res.latestVersion, '1.2.0');
    assert.equal(res.assetName, 'Kapple-Music-1.2.0-x86_64.AppImage');
    assert.equal(res.assetUrl, 'https://example.com/Kapple-Music-1.2.0-x86_64.AppImage');
    assert.equal(res.assetDigest, mockRelease.assets[1].digest);
    assert.equal(res.assetSize, 130000000);
    assert.equal(res.isAppImage, true);
    assert.equal(fetchCount, 1);

    // Throttled: subsequent non-forced check returns cached info without re-fetching
    const cached = await checkAppUpdate({
        currentVersion: '1.1.1',
        netFetch: mockFetch,
        force: false,
        envAppImage: '/tmp/test.AppImage',
    });
    assert.equal(cached.latestVersion, '1.2.0');
    assert.equal(fetchCount, 1);

    const installed = await checkAppUpdate({
        currentVersion: '1.1.1',
        netFetch: mockFetch,
        force: true,
        envAppImage: '',
        execPath: path.join(root, 'kapple-music'),
    });
    assert.equal(installed.isInstalled, true);
    assert.equal(installed.assetName, 'kapple-music.run');
    assert.equal(installed.assetDigest, mockRelease.assets[0].digest);
    assert.equal(installed.assetSize, 120000000);
});

test('checkAppUpdate handles network failure gracefully', async () => {
    const failingFetch = async () => {
        throw new Error('Connection refused');
    };

    const res = await checkAppUpdate({
        currentVersion: '1.1.1',
        netFetch: failingFetch,
        force: true,
    });

    assert.equal(res.hasUpdate, false);
    assert.match(res.error, /Connection refused/);
});

test('detectInstallMode correctly classifies appimage, installed and dev modes', () => {
    assert.equal(detectInstallMode({ envAppImage: '/tmp/test.AppImage' }).mode, 'appimage');

    const tmpDir = path.join(os.tmpdir(), `kapple-detect-test-${Date.now()}`);
    mkdirSync(path.join(tmpDir, 'resources'), { recursive: true });
    writeFileSync(path.join(tmpDir, 'resources', 'BUILD_INFO'), 'version=1.0.0\n');
    const fakeExe = path.join(tmpDir, 'kapple-music');
    writeFileSync(fakeExe, '');

    try {
        assert.equal(detectInstallMode({ envAppImage: '', execPath: fakeExe }).mode, 'installed');
        assert.equal(detectInstallMode({ envAppImage: '', execPath: '/dev/null/nowhere' }).mode, 'dev');
    } finally {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    }
});

function updateFixture(t, extension) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'kapple-updater-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const stagingRoot = path.join(root, 'config');
    const current = path.join(root, 'installed');
    writeFileSync(current, 'old binary content');
    const newContent = 'new binary content';
    const payload = Buffer.from(extension === 'run'
        ? `#!/bin/sh\n[ "$1" = --force ] && printf '%s' '${newContent}' > "$(dirname "$0")/../../installed"\n`
        : newContent);
    const assetDigest = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
    const download = ({ bytes = payload, ...overrides } = {}) => downloadAsset({
        assetUrl: `https://example.com/package.${extension}`,
        assetDigest,
        assetSize: payload.length,
        stagingRoot,
        netFetch: async () => ({
            ok: true,
            body: new ReadableStream({
                start(controller) {
                    controller.enqueue(bytes.subarray(0, 1));
                    controller.enqueue(bytes.subarray(1));
                    controller.close();
                },
            }),
        }),
        ...overrides,
    });
    const launch = update => launchInstallerUpdate(update, { waitPid: 2147483647, execPath: '/bin/true' });
    return { current, newContent, payload, stagingRoot, download, launch };
}

for (const extension of ['AppImage', 'run']) {
    test(`.${extension} accepts exact bytes and keeps the staged file private and non-executable`, async (t) => {
        const { current, newContent, payload, stagingRoot, download, launch } = updateFixture(t, extension);
        const progress = [];
        const update = await download({ onProgress: event => progress.push(event) });
        assert.equal(path.dirname(path.dirname(update.path)), stagingRoot);
        assert.equal(statSync(path.dirname(update.path)).mode & 0o777, 0o700);
        assert.equal(statSync(update.path).mode & 0o777, 0o600);
        assert.deepEqual(readFileSync(update.path), payload);
        assert.ok(progress.every(({ downloaded, total }) => downloaded > 0 && total === payload.length));
        assert.deepEqual(progress.at(-1), { downloaded: payload.length, total: payload.length });
        assert.equal(readFileSync(current, 'utf8'), 'old binary content');

        if (extension === 'AppImage') {
            await applyAppImageUpdate(update, current);
            assert.equal(statSync(current).mode & 0o777, 0o755);
        } else {
            const child = await launch(update);
            child.ref();
            assert.deepEqual(await once(child, 'exit'), [0, null]);
        }
        assert.equal(readFileSync(current, 'utf8'), newContent);
        assert.deepEqual(readdirSync(stagingRoot), []);
    });

    test(`.${extension} rejects invalid downloads and leaves the current install intact`, async (t) => {
        const { current, payload, stagingRoot, download } = updateFixture(t, extension);
        const mutated = Buffer.from(payload);
        mutated[0] ^= 1;
        await assert.rejects(download({ bytes: mutated }), /SHA-256 does not match/);
        await assert.rejects(download({ bytes: payload.subarray(0, -1) }), /size does not match/);
        await assert.rejects(download({ assetSize: payload.length - 1 }), /size does not match/);
        await assert.rejects(download({ assetSize: null }), /invalid size/);
        await assert.rejects(download({ assetDigest: null }), /invalid SHA-256 digest/);
        await assert.rejects(download({ assetDigest: 'sha256:abc' }), /invalid SHA-256 digest/);
        assert.deepEqual(readdirSync(stagingRoot), []);
        assert.equal(readFileSync(current, 'utf8'), 'old binary content');
    });

    test(`.${extension} rejects a staged file modified after download`, async (t) => {
        const { current, payload, stagingRoot, download, launch } = updateFixture(t, extension);
        const update = await download();
        payload[0] ^= 1;
        writeFileSync(update.path, payload);
        const apply = extension === 'AppImage' ? applyAppImageUpdate(update, current) : launch(update);
        await assert.rejects(apply, /SHA-256 does not match/);
        assert.deepEqual(readdirSync(stagingRoot), []);
        assert.equal(readFileSync(current, 'utf8'), 'old binary content');
    });
}

test('the detached installer verifies the package after the app exits', async (t) => {
    const { current, payload, stagingRoot, download } = updateFixture(t, 'run');
    const update = await download();
    const runningApp = spawn('sleep', ['30']);
    t.after(() => runningApp.kill());
    await once(runningApp, 'spawn');
    const child = await launchInstallerUpdate(update, { waitPid: runningApp.pid, execPath: '/bin/true' });
    child.ref();
    assert.equal(statSync(update.path).mode & 0o777, 0o600);
    // Keep the fixture executable as a script if the verification gate is ever removed.
    payload[payload.indexOf('new binary content')] = 'N'.charCodeAt(0);
    writeFileSync(update.path, payload);
    runningApp.kill();
    await once(child, 'exit');
    assert.equal(readFileSync(current, 'utf8'), 'old binary content');
    assert.deepEqual(readdirSync(stagingRoot), []);
});

test('cancelling a download removes the private stage', async (t) => {
    const { current, stagingRoot, download } = updateFixture(t, 'AppImage');
    const controller = new AbortController();
    await assert.rejects(download({
        signal: controller.signal,
        onProgress: () => controller.abort(),
    }), { name: 'AbortError' });
    assert.equal(readFileSync(current, 'utf8'), 'old binary content');
    assert.deepEqual(readdirSync(stagingRoot), []);
});
