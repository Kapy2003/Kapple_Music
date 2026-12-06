// Direct-play fast-path codec fallback.
// _triggerDirectPlay only handles AAC audio; when the engine returns ALAC/Atmos
// or a music video, any NPIDF that was short-circuited while direct play was
// probing must be replayed through handleTrackChange(mk) — passing the MusicKit
// instance `mk`, not the saved MediaItem.
import { extractItemId } from './catalog.js';

/** True when a direct-play session cannot use the AAC fast path. */
export function needsDirectPlayFallback(sess) {
    return Boolean(sess?.capabilities?.video) || sess?.codec !== 'aac';
}

/**
 * Re-invoke handleTrackChange(mk) if an NPIDF for `adamId` was deferred while
 * direct play was probing. Returns true when fallback playback was triggered.
 */
export function replaySkippedTrackChange({ skippedItem, adamId, mk, onTrackChange }) {
    if (!skippedItem || !mk) return false;
    const pendingId = extractItemId(skippedItem);
    if (pendingId == null || String(pendingId) !== String(adamId)) return false;
    onTrackChange(mk);
    return true;
}
