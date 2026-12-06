//   node --test electron/test/link-packaging.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json'));
const ownMimeTypes = ['x-scheme-handler/kapple-music', 'x-scheme-handler/kapple'];

test('the installer desktop declares only the two Kapple schemes, once each', () => {
    const mimeTypeLines = read('../../scripts/installer-header.sh').match(/^MimeType=.*$/gm);
    assert.deepEqual(mimeTypeLines, [`MimeType=${ownMimeTypes.join(';')};`]);
});

test('the AppImage desktop declares only the two Kapple schemes, once each', () => {
    const { linux, protocols } = pkg.build;
    // electron-builder appends protocol schemes to the explicit Linux MIME types.
    const schemes = [...(protocols ?? []), ...(linux.protocols ?? [])].flatMap(p => p.schemes);
    assert.deepEqual([...(linux.mimeTypes ?? []), ...schemes.map(s => `x-scheme-handler/${s}`)], ownMimeTypes);
});

test('the Windows installer registers kapple-music:// and kapple://', () => {
    const schemes = pkg.build.protocols.flatMap(p => p.schemes);
    assert.deepEqual(schemes, ['kapple-music', 'kapple']);
});
