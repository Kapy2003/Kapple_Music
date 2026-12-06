// Adapted from Kapy2003/Kapple_Music PR #1 (https://github.com/Kapy2003/Kapple_Music/pull/1), Kapple Music naming.
// A saved account is independent of whether the lazy DRM backend is running.
export function accountSignedIn(status) {
    const state = status?.state ?? {};
    if (state.authentication === 'failed' || state.session === 'expired') return false;
    return status?.capabilities?.cbcs === true || state.fairplay === 'ready' ||
        state.authentication === 'logged_in' || state.session === 'valid';
}

export function authProgress(status) {
    const state = status?.state ?? {};
    // A retained session must never hide a fresh challenge or failure.
    if (state.authentication === 'challenging' && status.challenge) return 'challenge';
    if (state.authentication === 'failed' || state.manager === 'failed') return 'failed';
    if (state.authentication === 'logging_in' || state.process === 'starting') return 'pending';
    if (state.authentication === 'logged_in' && state.process === 'running' ||
        state.fairplay === 'ready' || status?.capabilities?.cbcs === true) return 'done';
    return 'pending';
}

export function drmURL(base, endpoint) {
    return `${base.replace(/\/+$/, '')}/api/v1/drm/${endpoint}`;
}

const musicKitStorefronts = new WeakMap();

function musicKitAuthorized(mk) {
    return mk?.isAuthorized || mk?.authorizationStatus === 3;
}

function storefrontCode(value) {
    return typeof value === 'string' && /^[a-z]{2}$/i.test(value) ? value.toLowerCase() : '';
}

export function musicKitSession(mk) {
    const musicUserToken = musicKitAuthorized(mk) ? mk.musicUserToken || '' : '';
    const account = musicKitStorefronts.get(mk);
    const storefront = account?.token === musicUserToken ? account.storefront : '';
    return { musicUserToken, storefront, developerToken: mk?.developerToken || '' };
}

export function musicKitPlaybackStorefront(mk) {
    const { storefront } = musicKitSession(mk);
    return storefront || (musicKitAuthorized(mk) ? storefrontCode(mk.storefrontId) : '');
}

export async function resolveMusicKitStorefront(mk, onVerified) {
    const { musicUserToken } = musicKitSession(mk);
    if (!musicUserToken) {
        musicKitStorefronts.delete(mk);
        return '';
    }
    const previous = musicKitStorefronts.get(mk);
    if (previous?.token === musicUserToken) return previous.request;

    // MusicKit can supply a default country before it learns the account's region.
    const account = { token: musicUserToken, storefront: '' };
    musicKitStorefronts.set(mk, account);
    account.request = Promise.resolve()
        .then(() => mk.api.music('/v1/me/storefront'))
        .then(result => {
            if (musicKitStorefronts.get(mk) !== account || musicKitSession(mk).musicUserToken !== musicUserToken) return '';
            account.storefront = storefrontCode(result?.data?.data?.[0]?.id);
            if (account.storefront) onVerified?.();
            return account.storefront;
        })
        .catch(() => '')
        .finally(() => {
            if (!account.storefront && musicKitStorefronts.get(mk) === account) musicKitStorefronts.delete(mk);
        });
    return account.request;
}
