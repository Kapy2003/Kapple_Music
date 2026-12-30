import test from 'node:test';
import assert from 'node:assert/strict';
import { isNewerVersion, checkAppUpdate, applyAppImageUpdate, detectInstallMode, downloadAsset } from '../updater.mjs';
import { writeFileSync, mkdirSync, rmSync, existsSync, statSync, readFileSync } from 'node:fs';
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

test('checkAppUpdate detects newer release and selects matching asset', async () => {
    const mockRelease = {
        tag_name: 'v1.2.0',
        html_url: 'https://github.com/Kapy2003/Kapple_Music/releases/tag/v1.2.0',
        body: 'Release notes here',
        assets: [
            {
                name: 'kapple-music.run',
                browser_download_url: 'https://example.com/kapple-music.run',
                size: 120000000,
            },
            {
                name: 'Kapple-Music-1.2.0-x86_64.AppImage',
                browser_download_url: 'https://example.com/Kapple-Music-1.2.0-x86_64.AppImage',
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

test('applyAppImageUpdate streams and atomically replaces target AppImage', async () => {
    const tmpDir = path.join(os.tmpdir(), `kapple-updater-test-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const fakeAppImage = path.join(tmpDir, 'test.AppImage');
    writeFileSync(fakeAppImage, 'old binary content', 'utf8');

    const newBinaryContent = 'new binary v1.2.0 content';
    const mockFetch = async () => ({
        ok: true,
        body: new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode(newBinaryContent));
                controller.close();
            },
        }),
    });

    try {
        const res = await applyAppImageUpdate({
            assetUrl: 'https://example.com/update.AppImage',
            envAppImage: fakeAppImage,
            netFetch: mockFetch,
        });

        assert.equal(res.ok, true);
        assert.equal(res.path, fakeAppImage);
        assert.equal(readFileSync(fakeAppImage, 'utf8'), newBinaryContent);

        if (process.platform !== 'win32') {
            // Check executable permission (POSIX mode bits are not tracked on Windows NTFS).
            const mode = statSync(fakeAppImage).mode;
            assert.ok((mode & 0o111) !== 0, 'AppImage must be executable');
        }
    } finally {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('applyAppImageUpdate returns not-appimage when running unpacked or outside AppImage', async () => {
    const res = await applyAppImageUpdate({
        assetUrl: 'https://example.com/update.AppImage',
        envAppImage: null,
    });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'not-appimage');
});

test('detectInstallMode correctly classifies appimage, installed and dev modes', () => {
    assert.equal(detectInstallMode({ envFlatpakId: 'io.github.Kapy2003.KappleMusic' }).mode, 'flatpak');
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

test('checkAppUpdate reports Flatpak releases without offering an automatic bundle update', async () => {
    let fetchCount = 0;
    const mockRelease = {
        tag_name: 'v1.2.0',
        html_url: 'https://github.com/Kapy2003/Kapple_Music/releases/tag/v1.2.0',
        body: 'Flatpak bundle release',
        assets: [
            {
                name: 'io.github.Kapy2003.KappleMusic.flatpak',
                browser_download_url: 'https://example.com/KappleMusic.flatpak',
                size: 100000000,
            },
        ],
    };
    const res = await checkAppUpdate({
        currentVersion: '1.1.1',
        envFlatpakId: 'io.github.Kapy2003.KappleMusic',
        netFetch: async () => {
            fetchCount++;
            return { ok: true, status: 200, json: async () => mockRelease };
        },
        force: true,
    });
    assert.equal(res.hasUpdate, true);
    assert.equal(res.latestVersion, '1.2.0');
    assert.equal(res.installMode, 'flatpak');
    assert.equal(res.isFlatpak, true);
    assert.equal(res.assetName, null);
    assert.equal(res.assetUrl, null);
    assert.equal(fetchCount, 1);
});

test('checkAppUpdate ignores releases without a Flatpak bundle in Flatpak mode', async () => {
    const mockFetch = async () => ({
        ok: true,
        json: async () => ({
            tag_name: 'v1.2.0',
            assets: [{ name: 'Kapple-Music-1.2.0-x86_64.AppImage', browser_download_url: 'https://example.com/KappleMusic.AppImage' }],
        }),
    });
    const appImage = await checkAppUpdate({
        currentVersion: '1.1.1',
        envAppImage: '/tmp/test.AppImage',
        netFetch: mockFetch,
        force: true,
    });
    assert.equal(appImage.hasUpdate, true);

    const flatpak = await checkAppUpdate({
        currentVersion: '1.1.1',
        envFlatpakId: 'io.github.Kapy2003.KappleMusic',
        netFetch: mockFetch,
    });
    assert.equal(flatpak.installMode, 'flatpak');
    assert.equal(flatpak.hasUpdate, false);
    assert.equal(flatpak.assetUrl, null);
});

test('downloadAsset reports progress and marks file executable', async () => {
    const tmpDir = path.join(os.tmpdir(), `kapple-download-test-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const targetPath = path.join(tmpDir, 'downloaded.bin');
    const payload = 'hello downloaded update';

    const mockFetch = async () => ({
        ok: true,
        headers: new Map([['content-length', String(payload.length)]]),
        body: new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode(payload));
                controller.close();
            },
        }),
    });

    let progressCalls = 0;
    try {
        const res = await downloadAsset({
            assetUrl: 'https://example.com/file',
            targetPath,
            netFetch: mockFetch,
            onProgress: ({ downloaded, total }) => {
                progressCalls++;
                assert.equal(total, payload.length);
                assert.ok(downloaded > 0);
            },
        });

        assert.equal(res.ok, true);
        assert.equal(readFileSync(targetPath, 'utf8'), payload);
        assert.ok(progressCalls > 0);
        if (process.platform !== 'win32') {
            const mode = statSync(targetPath).mode;
            assert.ok((mode & 0o111) !== 0, 'file must be executable');
        }
    } finally {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    }
});
