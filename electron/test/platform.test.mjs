// Pure cross-platform helpers (platform.mjs) and Windows integration helpers (win-integration.mjs).
//   node --test electron/test/platform.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    configRoot, engineFileName, engineLibEnv, discordIpcPaths,
    parseSsListeningPid, isPortFree, yamlStr,
} from '../platform.mjs';

test('configRoot: %APPDATA% on Windows, ~/.config elsewhere, XDG_CONFIG_HOME override', () => {
    assert.equal(configRoot('win32', { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'C:\\Users\\a'), 'C:\\Users\\a\\AppData\\Roaming');
    assert.match(configRoot('win32', {}, '/h'), /AppData[\\/]Roaming$/);
    assert.equal(configRoot('linux', {}, '/home/a'), '/home/a/.config');
    assert.equal(configRoot('linux', { XDG_CONFIG_HOME: '/custom' }, '/home/a'), '/custom');
});

test('engineFileName', () => {
    assert.equal(engineFileName('win32'), 'engine.exe');
    assert.equal(engineFileName('linux'), 'engine');
});

test('engineLibEnv: Linux uses LD_LIBRARY_PATH, Windows prepends PATH', () => {
    const lin = engineLibEnv({ plat: 'linux', env: { PATH: '/usr/bin', LD_LIBRARY_PATH: '/old' },
        vlcDir: '/r/vlc', ffDir: '/r/ff', resDir: '/r', hasVlc: true, hasFfmpeg: true });
    assert.equal(lin.LD_LIBRARY_PATH, '/r/vlc:/r/ff/lib:/old');
    assert.equal(lin.VLC_PLUGIN_PATH, '/r/vlc/plugins');
    assert.equal(lin.PATH, '/r/ff/bin:/usr/bin');
    const win = engineLibEnv({ plat: 'win32', env: { PATH: 'C:\\Windows' },
        vlcDir: 'C:\\r\\vlc', ffDir: 'C:\\r\\ff', resDir: 'C:\\r', hasVlc: true, hasFfmpeg: true });
    assert.ok(win.PATH.startsWith('C:\\r\\vlc;'));
    assert.ok(win.PATH.endsWith(';C:\\Windows'));
    assert.ok(win.PATH.includes(';C:\\r;'));
    assert.equal(win.LD_LIBRARY_PATH, undefined);
    assert.deepEqual(engineLibEnv({ plat: 'linux', env: {}, hasVlc: false, hasFfmpeg: false }), {});
});

test('discordIpcPaths: named pipes on Windows, sockets elsewhere', () => {
    const w = discordIpcPaths('win32', {});
    assert.equal(w.length, 10);
    assert.equal(w[0], '\\\\.\\pipe\\discord-ipc-0');
    const l = discordIpcPaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000' });
    assert.ok(l.includes('/run/user/1000/discord-ipc-0'));
    assert.ok(l.includes('/run/user/1000/snap.discord/discord-ipc-3'));
});


test('parseSsListeningPid', () => {
    assert.equal(parseSsListeningPid('LISTEN 0 4096 127.0.0.1:20025 0.0.0.0:* users:(("engine",pid=777,fd=7))'), 777);
    assert.equal(parseSsListeningPid(''), 0);
});

test('isPortFree reflects a real listener', async () => {
    const net = await import('node:net');
    const srv = net.createServer();
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const { port } = srv.address();
    assert.equal(await isPortFree(port), false);
    await new Promise(r => srv.close(r));
    assert.equal(await isPortFree(port), true);
});




test('yamlStr escapes Windows paths so the engine config stays valid YAML', () => {
    assert.equal(yamlStr('C:\\Users\\a\\AppData'), '"C:\\\\Users\\\\a\\\\AppData"');
    assert.equal(yamlStr('/home/a/.config/x'), '"/home/a/.config/x"');
    assert.equal(yamlStr('a"b'), '"a\\"b"');
});

import { resolveThemeMode } from '../theme-mode.mjs';

test('signed-out users always get the plain blur theme, whatever was saved', () => {
    for (const themeMode of [undefined, 'accent', 'blur', 'custom']) {
        for (const isHyprland of [true, false]) {
            assert.equal(resolveThemeMode({ signedIn: false, themeMode, isHyprland }), 'blur', `${themeMode}/${isHyprland}`);
        }
    }
});

test('signed-in users get their saved theme, with the existing defaults and fallbacks', () => {
    assert.equal(resolveThemeMode({ signedIn: true, themeMode: 'accent', isHyprland: true }), 'accent');
    assert.equal(resolveThemeMode({ signedIn: true, themeMode: 'custom', isHyprland: false }), 'custom');
    assert.equal(resolveThemeMode({ signedIn: true, themeMode: undefined, isHyprland: false }), 'accent');
    assert.equal(resolveThemeMode({ signedIn: true, themeMode: undefined, isHyprland: true }), 'blur');
    assert.equal(resolveThemeMode({ signedIn: true, themeMode: 'blur', isHyprland: true }), 'blur');
    assert.equal(resolveThemeMode({ signedIn: true, themeMode: 'blur', isHyprland: false }), 'blur', 'blur works on every desktop');
});

import { hasSessionBus, mprisRetryDelay } from '../platform.mjs';

test('hasSessionBus needs an actual bus, not just environment variables', () => {
    const none = () => false, all = () => true;
    assert.equal(hasSessionBus({}, all), false, 'no variables at all');
    assert.equal(hasSessionBus({ XDG_RUNTIME_DIR: '/run/user/1000' }, none), false, 'runtime dir without a bus socket');
    assert.equal(hasSessionBus({ XDG_RUNTIME_DIR: '/run/user/1000' }, p => p === '/run/user/1000/bus'), true);
    assert.equal(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' }, none), false, 'address points at a missing socket');
    assert.equal(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' }, all), true);
    assert.equal(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:abstract=/tmp/dbus-x,guid=1' }, none), true, 'abstract sockets cannot be checked');
    assert.equal(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/a/b;unix:path=/c/d' }, p => p === '/c/d'), true, 'any listed transport will do');
    assert.equal(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus,guid=abc' }, p => p === '/run/user/1000/bus'), true, 'trailing parameters');
});

test('mprisRetryDelay doubles from 2 s up to a 60 s ceiling', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map(mprisRetryDelay), [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
    assert.equal(mprisRetryDelay(0), 2000);
});
