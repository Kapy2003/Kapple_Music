// What a click or a MusicKit descriptor refers to, and how the session list follows MusicKit's queue.
// Pure functions: no DOM, MusicKit or module state, so the track-selection rules can be tested directly.

const CATALOG_ID = /^\d{6,}$/;

// The song or music video a link points at. A link to an album, playlist or artist also ends in a number, but that
// number is not something the engine can play, so those return null.
export function playableFromHref(href) {
    if (typeof href !== 'string') return null;
    let m;
    if ((m = href.match(/\/music-video\/(?:[^/?#]+\/)?(\d{6,})(?:[/?#]|$)/))) return { id: m[1], video: true };
    if ((m = href.match(/\/song\/(?:[^/?#]+\/)?(\d{6,})(?:[/?#]|$)/))) return { id: m[1], video: false };
    if ((m = href.match(/\/album\/[^?#]*\?(?:[^#]*&)?i=(\d{6,})(?:[&#]|$)/))) return { id: m[1], video: false };
    return null;
}

// The catalog album or playlist a URL names, or null.
export function contextFromUrl(url) {
    if (typeof url !== 'string' || /\/library\//.test(url)) return null;
    let m;
    if ((m = url.match(/\/album\/(?:[^/?#]+\/)?(\d{6,})(?:[/?#]|$)/))) return { kind: 'albums', id: m[1] };
    if ((m = url.match(/\/playlist\/(?:[^/?#]+\/)?(pl\.[A-Za-z0-9_-]+)(?:[/?#]|$)/))) return { kind: 'playlists', id: m[1] };
    return null;
}

// The catalog ID of the track a library descriptor starts at. The descriptor names the clicked row, so it is tried
// before the ID read off the page. Returns null when the row cannot be identified: the caller must then hand the
// descriptor to MusicKit, never start at the first track.
// tracks: [{ lid, cid }]
export function resolveStartId(tracks, startLid, domId) {
    if (startLid) {
        const bare = String(startLid).replace(/^[a-z]\./, '');
        const hit = tracks.find(t => t.lid === startLid) ?? tracks.find(t => t.lid === bare || t.cid === bare);
        if (hit) return hit.cid && CATALOG_ID.test(hit.cid) ? hit.cid : null;
        if (CATALOG_ID.test(bare)) return bare;
    }
    return domId && CATALOG_ID.test(domId) ? domId : null;
}

// True when one list holds every item of the other: the same album or playlist, possibly still loading.
export function sameContext(a, b) {
    if (!a?.length || !b?.length) return false;
    const [small, big] = a.length <= b.length ? [a, b] : [b, a];
    const set = new Set(big);
    return small.every(id => set.has(id));
}

// MusicKit reorders its queue for shuffle, "Play Next", and edits in the Up Next panel. Returns the session list and
// position that match it, or null when nothing changed or the queue belongs to something else.
export function mirrorQueue(items, index, live, livePos) {
    const current = items[index];
    if (current == null || !live.length || !live.includes(current)) return null;
    if (items.length === live.length && items.every((id, i) => id === live[i])) return null;
    // MusicKit keeps only the last copy of a song that is listed twice. That is not an edit: following it would
    // move the current song to the later copy and skip everything between them.
    const deduped = items.filter((id, i) => items.lastIndexOf(id) === i);
    if (deduped.length < items.length && deduped.length === live.length && deduped.every((id, i) => id === live[i])) return null;
    const liveSet = new Set(live);
    const missing = items.reduce((n, id) => n + (liveSet.has(id) ? 0 : 1), 0);
    const removedOne = missing === 1 && live.length > 1 && live.length === items.length - 1;
    if (missing > 0 && !removedOne) return null;
    return { items: live.slice(), index: live[livePos] === current ? livePos : live.indexOf(current) };
}
