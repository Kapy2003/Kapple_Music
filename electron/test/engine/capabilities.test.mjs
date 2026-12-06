import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_ATMOS_ENABLED,
    resolveAtmosEnabled,
    buildPlaybackCapabilities,
} from '../../src/engine/capabilities.js';

test('Dolby Atmos defaults to opt-in (false) when no preference is stored', () => {
    assert.equal(DEFAULT_ATMOS_ENABLED, false);
    assert.equal(resolveAtmosEnabled(undefined), false);
    assert.equal(resolveAtmosEnabled(null), false);
    assert.equal(resolveAtmosEnabled({}), false);
    assert.equal(resolveAtmosEnabled({ 'atmos-enabled': undefined }), false);
});

test('resolveAtmosEnabled respects explicit persisted preferences', () => {
    assert.equal(resolveAtmosEnabled({ 'atmos-enabled': true }), true);
    assert.equal(resolveAtmosEnabled({ 'atmos-enabled': 'true' }), true);
    assert.equal(resolveAtmosEnabled({ 'atmos-enabled': false }), false);
    assert.equal(resolveAtmosEnabled({ 'atmos-enabled': 'false' }), false);
});

test('with Atmos off by default, hi-res lossless requests ALAC hi-res instead of Atmos', () => {
    const caps = buildPlaybackCapabilities({
        engineCaps: { lossless: true, atmos: true },
        streamingQuality: 'hi-res-lossless',
        atmosEnabled: resolveAtmosEnabled({}),
    });
    assert.deepEqual(caps, { lossless: true, hiRes: true, atmos: false, video: false });
});

test('standard lossless with Atmos off requests lossless ALAC without hi-res or Atmos', () => {
    const caps = buildPlaybackCapabilities({
        engineCaps: { lossless: true, atmos: true },
        streamingQuality: 'lossless',
        atmosEnabled: false,
    });
    assert.deepEqual(caps, { lossless: true, hiRes: false, atmos: false, video: false });
});

test('explicitly enabled Atmos is requested when engine supports it and lossless is on', () => {
    const caps = buildPlaybackCapabilities({
        engineCaps: { lossless: true, atmos: true },
        streamingQuality: 'hi-res-lossless',
        atmosEnabled: resolveAtmosEnabled({ 'atmos-enabled': true }),
    });
    assert.deepEqual(caps, { lossless: true, hiRes: true, atmos: true, video: false });
});

test('Atmos is suppressed when engine lacks Atmos, lossless is disabled, or item is video', () => {
    assert.deepEqual(
        buildPlaybackCapabilities({
            engineCaps: { lossless: true, atmos: false },
            streamingQuality: 'hi-res-lossless',
            atmosEnabled: true,
        }),
        { lossless: true, hiRes: true, atmos: false, video: false },
    );
    assert.deepEqual(
        buildPlaybackCapabilities({
            engineCaps: { lossless: true, atmos: true },
            streamingQuality: 'high-quality',
            atmosEnabled: true,
        }),
        { lossless: false, hiRes: false, atmos: false, video: false },
    );
    assert.deepEqual(
        buildPlaybackCapabilities({
            engineCaps: { lossless: true, atmos: true },
            streamingQuality: 'hi-res-lossless',
            atmosEnabled: true,
            isVideo: true,
        }),
        { lossless: false, hiRes: false, atmos: false, video: true },
    );
});
