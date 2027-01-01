// What to do when the main window cannot load Apple Music (offline, DNS failure, captive portal,
// bad certificate, proxy down). Without this the window stays a blank frame.

const FRIENDLY = new Map([
    [-106, '当前处于离线状态'],
    [-105, '无法找到 Apple Music，请检查网络连接或 DNS'],
    [-109, '当前网络无法访问 Apple Music'],
    [-102, '连接被拒绝'],
    [-118, '连接超时'],
    [-7,   '连接超时'],
    [-130, '无法连接到代理服务器'],
]);

// Main-frame failures only: sub-resource failures are normal on a flaky network, and -3 is an
// aborted load (a newer navigation replaced it), which is not a failure at all.
export function shouldShowOffline({ errorCode, isMainFrame, validatedURL = '' }) {
    if (!isMainFrame || errorCode === -3 || errorCode === 0) return false;
    if (validatedURL.startsWith('file:')) return false; // the offline page itself
    return true;
}

export function offlineHash(errorCode, description = '') {
    const text = FRIENDLY.get(errorCode)
        ?? (errorCode <= -200 && errorCode > -300 ? '无法与 Apple Music 建立安全连接' : '无法加载 Apple Music');
    const detail = `${description || 'error'} (${errorCode})`;
    return `m=${encodeURIComponent(text)}&d=${encodeURIComponent(detail)}`;
}
