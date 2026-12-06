// Whether the store is encrypted with a real OS keyring, and what that allows us to keep.
//
// safeStorage.isEncryptionAvailable() alone is not enough on Linux: with no Secret Service
// or KWallet running, Chromium falls back to the 'basic_text' backend, which "encrypts" with a
// hard-coded key and still reports encryption as available. 'unknown' means no backend was
// chosen. In both cases the store is as good as plaintext, so the Apple ID password is not kept.

const WEAK_LINUX_BACKENDS = new Set(['basic_text', 'unknown']);

// True when secrets written through safeStorage are protected by the OS keyring (or DPAPI /
// Keychain). safeStorage is Electron's module; platform defaults to process.platform.
export function hasStrongEncryption(safeStorage, platform = process.platform) {
    try {
        if (!safeStorage?.isEncryptionAvailable()) return false;
        if (platform !== 'linux') return true;
        if (typeof safeStorage.getSelectedStorageBackend !== 'function') return false;
        return !WEAK_LINUX_BACKENDS.has(safeStorage.getSelectedStorageBackend());
    } catch {
        return false;
    }
}

// Removes a password saved when the store was (or now is) not strongly encrypted.
// Returns true when the store changed and must be written back.
export function dropUnsafePassword(store, strong) {
    if (strong || !store || !Object.hasOwn(store, 'drm_password')) return false;
    delete store.drm_password;
    return true;
}

// Applies an accepted sign-in to the store: the email always, the password only when the user
// asked for it and it can be kept safely. Returns whether the password was saved.
export function applySignIn(store, { email, password, remember }, strong) {
    store.drm_email = email.trim();
    store.drm_verified = true;
    const keep = remember === true && strong && typeof password === 'string' && password.length > 0 && password.length <= 256;
    if (keep) store.drm_password = password; else delete store.drm_password;
    return keep;
}
