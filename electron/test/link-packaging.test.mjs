// Every scheme Settings → Links can turn on must be declared by the Linux desktop entries, or the
// system cannot offer Kapple Music as a handler for it.
//   node --test electron/test/link-packaging.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APPLE_SCHEMES, OWN_SCHEME } from '../deeplink.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const linuxSchemes = [OWN_SCHEME, ...APPLE_SCHEMES.filter(s => !s.windowsOnly).map(s => s.scheme)];

test('the desktop entries and AppImage config declare every Linux scheme', () => {
    const pkg = JSON.parse(read('../package.json'));
    const targets = {
        'installer desktop': read('../../scripts/installer-header.sh'),
        'AppImage mimeTypes': pkg.build.linux.mimeTypes.join(';') + ';',
    };
    for (const [name, text] of Object.entries(targets)) {
        for (const s of linuxSchemes) assert.ok(text.includes(`x-scheme-handler/${s}`), `${name} is missing ${s}`);
    }
});

test('the Windows installer registers kapple-music:// and kapple://', () => {
    const pkg = JSON.parse(read('../package.json'));
    const schemes = pkg.build.protocols.flatMap(p => p.schemes);
    assert.deepEqual(schemes, ['kapple-music', 'kapple']);
});

test('Flatpak permits the MPRIS bus name and publishes its own desktop entry to GNOME', () => {
    const manifest = read('../../flatpak/io.github.Kapy2003.KappleMusic.yml');
    const main = read('../main.mjs');
    const desktop = read('../../flatpak/io.github.Kapy2003.KappleMusic.desktop');
    assert.match(main, /name:\s*'kapple_music'/);
    assert.match(manifest, /--own-name=org\.mpris\.MediaPlayer2\.kapple_music/);
    assert.match(main, /desktopEntry:\s*process\.env\.FLATPAK_ID\s*\|\|\s*'kapple-music'/);
    assert.match(desktop, /^Exec=kapple-music %u$/m);
});

test('Flatpak exports only the built-in Kapple Music schemes', () => {
    const desktop = read('../../flatpak/io.github.Kapy2003.KappleMusic.desktop');
    const mimeTypes = desktop.match(/^MimeType=(.+)$/m)?.[1].split(';').filter(Boolean);
    assert.deepEqual(mimeTypes, ['x-scheme-handler/kapple-music', 'x-scheme-handler/kapple']);
});
