import test from 'node:test';
import assert from 'node:assert/strict';
import { playableFromHref, contextFromUrl, resolveStartId, sameContext, mirrorQueue } from '../../src/engine/play-context.js';

const AM = 'https://music.apple.com/us';

test('only song and video links are playable', () => {
    assert.deepEqual(playableFromHref(`${AM}/song/faint/590423286`), { id: '590423286', video: false });
    assert.deepEqual(playableFromHref(`${AM}/song/590423286?l=en`), { id: '590423286', video: false });
    assert.deepEqual(playableFromHref(`${AM}/album/meteora/590423275?i=590423286`), { id: '590423286', video: false });
    assert.deepEqual(playableFromHref(`${AM}/music-video/numb/204668120`), { id: '204668120', video: true });
    for (const url of [`${AM}/album/meteora/590423275`, `${AM}/artist/linkin-park/148662`, `${AM}/playlist/x/pl.abc123`, '', null])
        assert.equal(playableFromHref(url), null);
});

test('a page URL names its catalog album or playlist', () => {
    assert.deepEqual(contextFromUrl(`${AM}/album/meteora/590423275`), { kind: 'albums', id: '590423275' });
    assert.deepEqual(contextFromUrl(`${AM}/playlist/todays-hits/pl.f4d106fe`), { kind: 'playlists', id: 'pl.f4d106fe' });
    for (const url of [`${AM}/library/albums/l.abc`, `${AM}/library/playlist/p.abc`, `${AM}/song/faint/590423286`, undefined])
        assert.equal(contextFromUrl(url), null);
});

test('the clicked row decides the start track, never the first track', () => {
    const tracks = [{ lid: 'i.one', cid: '1000001' }, { lid: 'i.two', cid: '1000002' }, { lid: 'i.upload', cid: null }];
    assert.equal(resolveStartId(tracks, 'i.two', null), '1000002');
    assert.equal(resolveStartId(tracks, 'i.two', '1000001'), '1000002');
    assert.equal(resolveStartId(tracks, 'a.1000002', null), '1000002');
    assert.equal(resolveStartId(tracks, 'i.upload', '1000001'), null);
    assert.equal(resolveStartId(tracks, 'i.unknown', null), null);
    assert.equal(resolveStartId(tracks, null, '1000002'), '1000002');
});

test('a partly loaded list is the same context, an overlapping one is not', () => {
    assert.equal(sameContext(['a', 'b', 'c'], ['b', 'a']), true);
    assert.equal(sameContext(['a', 'b'], ['b', 'c']), false);
    assert.equal(sameContext([], ['a']), false);
});

test('the session list follows shuffle, Play Next and a removal', () => {
    const list = ['a', 'b', 'c', 'd'];
    assert.deepEqual(mirrorQueue(list, 1, ['b', 'd', 'a', 'c'], 0), { items: ['b', 'd', 'a', 'c'], index: 0 });
    assert.deepEqual(mirrorQueue(list, 1, ['a', 'b', 'x', 'c', 'd'], 1), { items: ['a', 'b', 'x', 'c', 'd'], index: 1 });
    assert.deepEqual(mirrorQueue(list, 1, ['a', 'b', 'd'], 1), { items: ['a', 'b', 'd'], index: 1 });
    // queueItemsDidChange can arrive before the position does
    assert.deepEqual(mirrorQueue(list, 1, ['b', 'd', 'a', 'c'], 1), { items: ['b', 'd', 'a', 'c'], index: 0 });
});

test('the session list ignores an unchanged or unrelated queue', () => {
    const list = ['a', 'b', 'c', 'd'];
    assert.equal(mirrorQueue(list, 1, list.slice(), 1), null);
    assert.equal(mirrorQueue(list, 1, ['x', 'y'], 0), null);
    assert.equal(mirrorQueue(list, 1, ['b'], 0), null);
    assert.equal(mirrorQueue(list, 1, [], -1), null);
});

test('a song listed twice keeps its place when MusicKit drops the first copy', () => {
    const list = ['a', 'b', 'c', 'd', 'b'];
    assert.equal(mirrorQueue(list, 1, ['a', 'c', 'd', 'b'], 3), null);
});
