// Playback capability and preference resolution.
// Dolby Atmos is opt-in because it streams lossy E-AC-3 multichannel audio and
// takes precedence over Lossless / Hi-Res ALAC in the engine provider.

export const DEFAULT_ATMOS_ENABLED = false;

export function resolveAtmosEnabled(prefs) {
    const value = prefs?.['atmos-enabled'];
    if (value === undefined) return DEFAULT_ATMOS_ENABLED;
    return value === true || value === 'true';
}

export function buildPlaybackCapabilities({
    engineCaps,
    streamingQuality,
    atmosEnabled,
    isVideo = false,
}) {
    const video = Boolean(isVideo);
    const lossless = !video && Boolean(engineCaps?.lossless) && streamingQuality !== 'high-quality';
    const hiRes = lossless && streamingQuality === 'hi-res-lossless';
    const atmos = !video && lossless && Boolean(atmosEnabled) && Boolean(engineCaps?.atmos);
    return { lossless, hiRes, atmos, video };
}
