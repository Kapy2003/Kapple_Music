import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { once } from 'events';
import { constants as fsConstants, createReadStream, createWriteStream, existsSync } from 'fs';
import { chmod, mkdir, mkdtemp, open, rename, rm } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

/**
 * Compare two semver-like version strings (e.g. 'v1.2.0' vs '1.1.1').
 * Returns true if remote is strictly newer than local.
 */
export function isNewerVersion(remote, local) {
    if (!remote || !local) return false;
    const clean = s => String(s).replace(/^v/, '').split('-')[0].trim();
    const r = clean(remote).split('.').map(n => parseInt(n, 10) || 0);
    const l = clean(local).split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(r.length, l.length); i++) {
        const rv = r[i] || 0, lv = l[i] || 0;
        if (rv > lv) return true;
        if (rv < lv) return false;
    }
    return false;
}

/**
 * Detect how the app was packaged and launched:
 * - 'appimage': running from a portable .AppImage file
 * - 'installed': running an installed build (resources/BUILD_INFO present, e.g. ~/.local/lib/kapple-music)
 * - 'dev': running unpacked from git/source via electron .
 */
export function detectInstallMode({ envAppImage = process.env.APPIMAGE, execPath = process.execPath } = {}) {
    if (envAppImage) {
        return { mode: 'appimage', path: envAppImage };
    }
    const dir = path.dirname(execPath || '');
    if (existsSync(path.join(dir, 'resources', 'BUILD_INFO'))) {
        return { mode: 'installed', path: execPath, dir };
    }
    return { mode: 'dev', path: execPath };
}

let _cachedUpdateInfo = null;
let _lastUpdateCheckMs = 0;

/**
 * Check for newer releases via GitHub Releases API.
 * Throttled to once per 24 hours unless force = true.
 */
export async function checkAppUpdate({ currentVersion, netFetch, force = false, envAppImage = process.env.APPIMAGE, execPath = process.execPath }) {
    const now = Date.now();
    if (!force && _cachedUpdateInfo && (now - _lastUpdateCheckMs < 24 * 60 * 60 * 1000)) {
        return _cachedUpdateInfo;
    }
    try {
        const fetchFn = netFetch || globalThis.fetch;
        const res = await fetchFn('https://api.github.com/repos/Kapy2003/Kapple_Music/releases/latest', {
            headers: {
                'User-Agent': `Kapple-Music/${currentVersion}`,
                'Accept': 'application/vnd.github.v3+json',
            },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const tag = data.tag_name || '';
        const newer = isNewerVersion(tag, currentVersion);

        const install = detectInstallMode({ envAppImage, execPath });
        let asset = null;
        if (Array.isArray(data.assets)) {
            if (install.mode === 'appimage') {
                asset = data.assets.find(a => a.name?.endsWith('.AppImage'));
            } else if (install.mode === 'installed') {
                asset = data.assets.find(a => a.name?.endsWith('.run'));
            } else {
                asset = data.assets.find(a => a.name?.endsWith('.run')) || data.assets.find(a => a.name?.endsWith('.AppImage'));
            }
        }

        _lastUpdateCheckMs = now;
        _cachedUpdateInfo = {
            hasUpdate: newer,
            currentVersion,
            latestVersion: tag.replace(/^v/, ''),
            releaseUrl: data.html_url || 'https://github.com/Kapy2003/Kapple_Music/releases/latest',
            releaseNotes: data.body || '',
            assetName: asset?.name || null,
            assetUrl: asset?.browser_download_url || null,
            assetDigest: asset?.digest ?? null,
            assetSize: asset?.size ?? null,
            installMode: install.mode,
            isAppImage: install.mode === 'appimage',
            isInstalled: install.mode === 'installed',
            isDev: install.mode === 'dev',
        };
        return _cachedUpdateInfo;
    } catch (err) {
        return { hasUpdate: false, currentVersion, error: err.message };
    }
}

function assetVerifier({ assetDigest, assetSize }, onProgress) {
    if (typeof assetDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(assetDigest)) {
        throw new Error('Missing or invalid SHA-256 digest for update asset');
    }
    if (!Number.isSafeInteger(assetSize) || assetSize <= 0) {
        throw new Error('Missing or invalid size for update asset');
    }
    const hash = createHash('sha256');
    let downloaded = 0;
    return {
        add(chunk) {
            downloaded += chunk.length;
            if (downloaded > assetSize) throw new Error('Update asset size does not match release metadata');
            hash.update(chunk);
            onProgress?.({ downloaded, total: assetSize });
        },
        verify() {
            if (downloaded !== assetSize) throw new Error('Update asset size does not match release metadata');
            if (`sha256:${hash.digest('hex')}` !== assetDigest.toLowerCase()) {
                throw new Error('Update asset SHA-256 does not match release metadata');
            }
        },
    };
}

export async function discardStagedUpdate(update) {
    if (update) await rm(path.dirname(update.path), { recursive: true, force: true }).catch(() => {});
}

// The random directory is private (0700 on Linux). Keep the payload non-executable while staged.
export async function downloadAsset({ assetUrl, assetDigest, assetSize, stagingRoot, netFetch, onProgress, signal }) {
    const verifier = assetVerifier({ assetDigest, assetSize }, onProgress);
    await mkdir(stagingRoot, { recursive: true, mode: 0o700 });
    const stagingDir = await mkdtemp(path.join(stagingRoot, 'update-'));
    const update = { path: path.join(stagingDir, 'package'), assetDigest, assetSize };
    try {
        const response = await (netFetch || globalThis.fetch)(assetUrl, { signal });
        if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);
        await pipeline(
            Readable.fromWeb(response.body),
            async function* (source) {
                for await (const chunk of source) {
                    verifier.add(chunk);
                    yield chunk;
                }
            },
            createWriteStream(update.path, { flags: 'wx', mode: 0o600 }),
            { signal },
        );
        verifier.verify();
        return update;
    } catch (err) {
        await discardStagedUpdate(update);
        throw err;
    }
}

async function verifyStagedUpdate(update) {
    const verifier = assetVerifier(update);
    const handle = await open(update.path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
    try {
        if (!(await handle.stat()).isFile()) throw new Error('Staged update is not a regular file');
        for await (const chunk of handle.createReadStream({ autoClose: false })) {
            verifier.add(chunk);
        }
        verifier.verify();
    } finally {
        await handle.close();
    }
}

export async function applyAppImageUpdate(update, appImagePath) {
    let candidate;
    try {
        if (!appImagePath || !existsSync(appImagePath)) throw new Error('Current AppImage is missing');
        // The final rename must be atomic even when the AppImage and config are on different filesystems.
        const dir = await mkdtemp(path.join(path.dirname(appImagePath), '.kapple-update-'));
        candidate = { ...update, path: path.join(dir, 'package') };
        try {
            await rename(update.path, candidate.path);
        } catch (err) {
            if (err.code !== 'EXDEV') throw err;
            await pipeline(
                createReadStream(update.path, {
                    flags: fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
                    end: update.assetSize, // Read one extra byte so verification rejects an oversized copy.
                }),
                createWriteStream(candidate.path, { flags: 'wx', mode: 0o600 }),
            );
        }
        await verifyStagedUpdate(candidate);
        await chmod(candidate.path, 0o755);
        await rename(candidate.path, appImagePath);
    } finally {
        await discardStagedUpdate(candidate);
        await discardStagedUpdate(update);
    }
}

export async function launchInstallerUpdate(update, { waitPid = process.pid, execPath = process.execPath } = {}) {
    try {
        await verifyStagedUpdate(update);
        // The app flushes its state before quitting. Check the package again after that wait,
        // immediately before making it executable and running it.
        const script = `
            tail --pid="$1" -f /dev/null 2>/dev/null || sleep 1
            if [ ! -L "$2" ] && [ -f "$2" ] && [ "$(stat -c %s -- "$2")" = "$4" ] &&
               digest=$(sha256sum < "$2") && [ "$digest" = "$5  -" ]; then
                chmod 755 -- "$2" && "$2" --force >/dev/null 2>&1
            fi
            rm -f -- "$2"
            rmdir -- "$(dirname -- "$2")"
            "$3" &
        `;
        const child = spawn('bash', [
            '-c', script, '_', String(waitPid), update.path, execPath,
            String(update.assetSize), update.assetDigest.slice('sha256:'.length).toLowerCase(),
        ], { detached: true, stdio: 'ignore' });
        await once(child, 'spawn');
        child.unref();
        return child;
    } catch (err) {
        await discardStagedUpdate(update);
        throw err;
    }
}
