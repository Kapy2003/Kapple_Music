// Renderer side of Sign Out / Forget This Device: ask the engine, then hand the
// result to the main process (which records a backstop only if the engine route
// failed), and turn the outcome into what Settings shows.

export const SIGN_OUT_TEXT = {
    marker: "无法退出登录：引擎没有响应，退出操作也未能记录。请重试。",
    credentials: "已退出引擎登录，但无法移除已保存的登录信息。请重试。",
    durability: '已退出登录。如果重启后 Kapple Music 仍处于登录状态，请再次退出登录。',
};

// Above the engine's bounded sign-out (45 s route + 2 s exit): when this gives up,
// the engine has finished or exited, so the backstop reload cannot overlap it.
export const SIGN_OUT_TIMEOUT_MS = 60_000;

/**
 * @param {{ engine: string, scope?: 'account'|'device', fetchFn?: Function,
 *           clearCredentials?: Function, timeoutMs?: number }} o
 * @returns {Promise<{ ok: boolean, message?: string, note?: string }>}
 */
export async function signOutFlow({ engine, scope = 'account', fetchFn = fetch, clearCredentials, timeoutMs = SIGN_OUT_TIMEOUT_MS }) {
    const route = scope === 'device' ? 'forget-device' : 'logout';
    const r = await fetchFn(`${engine.replace(/\/+$/, '')}/api/v1/drm/${route}`, {
        method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => null);
    const engineOk = !!r?.ok;
    if (!clearCredentials) return engineOk ? { ok: true } : { ok: false, message: SIGN_OUT_TEXT.marker };
    const res = await clearCredentials({ reload: true, backstop: engineOk ? null : scope })
        .catch(() => ({ ok: false, error: 'marker' }));
    if (!res?.ok) return { ok: false, message: res?.error === 'credentials' ? SIGN_OUT_TEXT.credentials : SIGN_OUT_TEXT.marker };
    return { ok: true, note: res.warning === 'durability' ? SIGN_OUT_TEXT.durability : '' };
}
