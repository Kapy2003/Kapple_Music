// Adapted from Kapy2003/Kapple_Music PR #1 (https://github.com/Kapy2003/Kapple_Music/pull/1), Kapple Music naming.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountSignedIn, authProgress, drmURL, musicKitPlaybackStorefront, musicKitSession, resolveMusicKitStorefront } from '../../src/engine/auth.js';

test('a saved account survives a lazy backend restart', () => {
    assert.equal(accountSignedIn({ state: { session: 'valid', authentication: 'logged_in', process: 'stopped' } }), true);
    assert.equal(authProgress({ state: { session: 'valid', authentication: 'logging_in', process: 'starting' } }), 'pending');
});
test('a fresh challenge or failure wins over retained session/capabilities', () => {
    const saved = { capabilities: { cbcs: true }, state: { session: 'valid', authentication: 'challenging' }, challenge: { type: '2fa' } };
    assert.equal(authProgress(saved), 'challenge');
    saved.state.authentication = 'failed';
    assert.equal(authProgress(saved), 'failed');
    assert.equal(accountSignedIn(saved), false);
});
test('successful live authentication completes polling', () => {
    assert.equal(authProgress({ state: { authentication: 'logged_in', process: 'running' } }), 'done');
    assert.equal(authProgress({}), 'pending');
});
test('challenge endpoint is valid with and without a trailing slash', () => {
    for (const base of ['https://127.0.0.1:20025', 'https://127.0.0.1:20025/']) {
        assert.equal(new URL(drmURL(base, 'challenge')).pathname, '/api/v1/drm/challenge');
    }
});

test('MusicKit hands off the signed-in country even when browsing another storefront', async () => {
    const mk = { isAuthorized: true, musicUserToken: 'india', developerToken: 'developer',
        storefrontId: 'us', storefrontCountryCode: 'us',
        api: { music: async path => {
            assert.equal(path, '/v1/me/storefront');
            return { data: { data: [{ id: mk.musicUserToken === 'india' ? 'IN' : 'gb' }] } };
        } } };
    assert.equal(musicKitSession(mk).storefront, '');
    assert.equal(await resolveMusicKitStorefront(mk), 'in');
    assert.deepEqual(musicKitSession(mk), {
        musicUserToken: 'india', developerToken: 'developer', storefront: 'in',
    });
    mk.musicUserToken = 'britain';
    assert.equal(musicKitSession(mk).storefront, '');
    assert.equal(await resolveMusicKitStorefront(mk), 'gb');
    assert.deepEqual(musicKitSession(mk), {
        musicUserToken: 'britain', developerToken: 'developer', storefront: 'gb',
    });
    mk.isAuthorized = false;
    assert.equal(await resolveMusicKitStorefront(mk), '');
    assert.deepEqual(musicKitSession(mk), {
        musicUserToken: '', developerToken: 'developer', storefront: '',
    });
});

test('MusicKit omits missing or malformed account storefronts', async () => {
    for (const id of [undefined, '143467-2,31', '../us']) {
        const mk = { authorizationStatus: 3, musicUserToken: 'user', storefrontId: 'us',
            api: { music: async () => ({ data: { data: [{ id }] } }) } };
        assert.equal(await resolveMusicKitStorefront(mk), '');
        assert.equal(musicKitSession(mk).storefront, '');
        assert.equal(musicKitSession(mk).musicUserToken, 'user');
    }
});

test('a late storefront response cannot overwrite the current MusicKit account', async () => {
    let finishIndia;
    const mk = { isAuthorized: true, musicUserToken: 'india', api: { music: () =>
        mk.musicUserToken === 'india' ? new Promise(resolve => { finishIndia = resolve; })
            : Promise.resolve({ data: { data: [{ id: 'gb' }] } }) } };
    const old = resolveMusicKitStorefront(mk);
    await Promise.resolve();
    mk.musicUserToken = 'britain';
    assert.equal(await resolveMusicKitStorefront(mk), 'gb');
    finishIndia({ data: { data: [{ id: 'in' }] } });
    assert.equal(await old, '');
    assert.equal(musicKitSession(mk).storefront, 'gb');
});

test('playback uses the authorized MusicKit storefront while lookup is pending or fails', async () => {
    let finishLookup;
    const published = [];
    const mk = { isAuthorized: true, musicUserToken: 'india', storefrontId: 'IN',
        api: { music: () => new Promise((_, reject) => { finishLookup = reject; }) } };
    const publish = () => published.push(musicKitSession(mk).storefront);
    const lookup = resolveMusicKitStorefront(mk, publish);
    await Promise.resolve();
    assert.equal(musicKitPlaybackStorefront(mk), 'in');
    finishLookup(new Error('lookup unavailable'));
    assert.equal(await lookup, '');
    assert.equal(musicKitPlaybackStorefront(mk), 'in');
    assert.equal(musicKitSession(mk).storefront, '');

    mk.api.music = async () => ({ data: { data: [{ id: 'gb' }] } });
    assert.equal(await resolveMusicKitStorefront(mk, publish), 'gb');
    assert.equal(musicKitPlaybackStorefront(mk), 'gb');
    assert.deepEqual(published, ['gb']);
    mk.isAuthorized = false;
    assert.equal(musicKitPlaybackStorefront(mk), '');
});

test('playback leaves the storefront empty when MusicKit has no valid code', () => {
    const mk = { authorizationStatus: 3, musicUserToken: 'user', storefrontId: '../in' };
    assert.equal(musicKitPlaybackStorefront(mk), '');
});
