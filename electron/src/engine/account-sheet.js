// Apple Account sheet: sign-in for lossless (FairPlay) and the 6-digit
// verification code, in one modal sheet styled after macOS's own Apple Account
// sheets. It is a modal <dialog>, so it stacks above the Settings dialog (also
// modal, in the browser's top layer) instead of hiding behind it.
import { CODE_LENGTH, spreadDigits, promptAction } from './verification-code.js';

const ACCENT = '#fc3c44'; // Kapple Music's control accent (Settings UI rule)

const STYLE = `
#kapple-account{width:380px;max-width:calc(100vw - 32px);box-sizing:border-box;padding:0;border:0;border-radius:12px;
  background:rgba(43,43,45,.97);color:rgba(255,255,255,.88);overflow:hidden;
  box-shadow:0 0 0 .5px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.08) inset,0 22px 70px rgba(0,0,0,.55);
  font:13px/1.38 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",system-ui,sans-serif;
  -webkit-font-smoothing:antialiased}
#kapple-account[open]{animation:kappleSheetIn .2s ease-out}
#kapple-account::backdrop{background:rgba(0,0,0,.32)}
#kapple-account .body{padding:22px 22px 18px;display:flex;flex-direction:column;align-items:center;text-align:center}
#kapple-account .app-icon{width:56px;height:56px;margin-bottom:12px;filter:drop-shadow(0 2px 6px rgba(0,0,0,.35))}
#kapple-account h1{margin:0;font:600 15px/1.3 -apple-system,BlinkMacSystemFont,"SF Pro Display",system-ui,sans-serif;color:#fff}
#kapple-account .sub{margin:4px 0 16px;max-width:300px;font-size:12px;color:rgba(235,235,245,.6)}
#kapple-account .group{align-self:stretch;border-radius:7px;background:rgba(0,0,0,.22);
  box-shadow:0 0 0 .5px rgba(255,255,255,.14) inset;text-align:left;overflow:hidden}
#kapple-account .group input{display:block;width:100%;box-sizing:border-box;height:30px;padding:0 10px;border:0;margin:0;
  background:transparent;color:#fff;font:13px -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;outline:none}
#kapple-account .group .pw{position:relative;border-top:.5px solid rgba(255,255,255,.12)}
#kapple-account .group .pw input{padding-right:34px}
#kapple-account .group button.eye{position:absolute;top:3px;right:4px;min-width:0;width:24px;height:24px;padding:0;border-radius:5px;
  background:transparent;box-shadow:none;color:rgba(235,235,245,.45)}
#kapple-account .group button.eye:hover{color:rgba(235,235,245,.8)}
#kapple-account .group button.eye[aria-pressed="true"]{color:${ACCENT}}
#kapple-account .group button.eye svg{width:16px;height:16px}
#kapple-account .group input::placeholder{color:rgba(235,235,245,.3)}
#kapple-account .group input:disabled{color:rgba(255,255,255,.45)}
#kapple-account .note{align-self:stretch;margin:8px 2px 0;font-size:11px;color:rgba(235,235,245,.38);text-align:left}
#kapple-account .msg{align-self:stretch;min-height:16px;margin:8px 0 0;font-size:12px;color:rgba(235,235,245,.6)}
#kapple-account .msg.err{color:#ff6961}
#kapple-account .msg button.link{min-width:0;height:auto;padding:0;background:none;box-shadow:none;color:#ff9a94;text-decoration:underline;cursor:pointer;font:inherit}
#kapple-account .remember{display:flex;align-items:center;gap:6px;align-self:flex-start;margin:10px 2px 0;font-size:12px;color:rgba(235,235,245,.6)}
#kapple-account .remember input{accent-color:#fc3c44;margin:0}
#kapple-account .digits{display:flex;gap:7px;align-items:center;justify-content:center;margin:2px 0 0}
#kapple-account .digits .sep{width:8px;height:1px;background:rgba(255,255,255,.25);margin:0 2px}
#kapple-account .digits input{width:38px;height:46px;box-sizing:border-box;padding:0;border:0;border-radius:7px;text-align:center;
  background:rgba(0,0,0,.22);box-shadow:0 0 0 .5px rgba(255,255,255,.14) inset;color:#fff;caret-color:${ACCENT};
  font:500 22px/1 -apple-system,BlinkMacSystemFont,"SF Pro Rounded","SF Pro Display",system-ui,sans-serif;
  font-variant-numeric:tabular-nums;outline:none}
#kapple-account .digits input:disabled{opacity:.55}
#kapple-account.shake .digits{animation:kappleShake .4s}
#kapple-account .bar{display:flex;justify-content:flex-end;gap:8px;padding:12px 16px 14px;
  border-top:.5px solid rgba(255,255,255,.08);background:rgba(255,255,255,.02)}
#kapple-account button{min-width:76px;height:24px;padding:0 12px;border:0;border-radius:6px;cursor:default;
  display:inline-flex;align-items:center;justify-content:center;gap:6px;
  font:13px -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;color:#fff;
  background:rgba(255,255,255,.14);box-shadow:0 .5px 0 rgba(255,255,255,.08) inset,0 1px 1.5px rgba(0,0,0,.25)}
#kapple-account button.primary{background:${ACCENT};box-shadow:0 .5px 0 rgba(255,255,255,.25) inset,0 1px 1.5px rgba(0,0,0,.3)}
#kapple-account button:disabled{opacity:.45}
#kapple-account button{outline:none}
#kapple-account .spin{width:11px;height:11px;border-radius:50%;border:1.5px solid rgba(255,255,255,.35);border-top-color:#fff;
  animation:kappleSpin .8s linear infinite}
@keyframes kappleSheetIn{from{opacity:0;transform:translateY(-8px) scale(.98)}}
@keyframes kappleShake{0%,100%{transform:none}20%,60%{transform:translateX(-7px)}40%,80%{transform:translateX(7px)}}
@keyframes kappleSpin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){#kapple-account[open],#kapple-account.shake .digits,#kapple-account .spin{animation:none}}
`;

// App-style icon: a red rounded square with a beamed note, in the Apple Music icon idiom.
const APP_ICON = `<svg class="app-icon" viewBox="0 0 56 56" aria-hidden="true">
<defs><linearGradient id="kappleIconBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fb5c74"/><stop offset="1" stop-color="#fa233b"/></linearGradient></defs>
<rect width="56" height="56" rx="12.5" fill="url(#kappleIconBg)"/>
<path fill="#fff" d="M37.6 13.2v20.6c0 2.9-2.1 5-5 5.4-2.4.3-4.3-1-4.3-3.1 0-1.9 1.4-3.3 3.6-3.8l2.4-.5c.8-.2 1.2-.7 1.2-1.5V20.4l-12 2.5v14.6c0 2.9-2.1 5-5 5.4-2.4.3-4.3-1-4.3-3.1 0-1.9 1.4-3.3 3.6-3.8l2.4-.5c.8-.2 1.2-.7 1.2-1.5V18.2c0-1 .6-1.6 1.6-1.8l13.1-2.8c.9-.2 1.5.4 1.5 1.3z"/>
</svg>`;

// SF Symbols-style eye / eye.slash for the show-password button.
const EYE = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2.2"/></svg>`;
const EYE_SLASH = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2.2"/><path d="M2.5 2.5l11 11"/></svg>`;
const REVEAL_MS = 8000; // the password hides itself again after this long

function el(doc, tag, props = {}, ...children) {
    const n = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'class') n.className = v;
        else if (k in n) n[k] = v;
        else n.setAttribute(k, v);
    }
    n.append(...children);
    return n;
}

/**
 * Create the sheet. `signIn(email, password, remember)` resolves to { ok, error };
 * `submitCode(code)` resolves to true when the engine accepted the code;
 * `onDone()` runs after sign-in finishes; `onCancel()` runs when the user cancels a
 * sign-in the engine is already running (waiting for Apple or for the code), so it can
 * be stopped. `savedEmail()` gives the account signed in before (pre-fills the form); `openUrl(url)`
 * opens a help link. Feed DRM snapshots to `onSnapshot`. `fetchSnapshot()` (optional) reads the current
 * snapshot; while the sheet is open it is polled, so an outcome whose event was missed (a dropped
 * event stream) still ends the "Signing In…" wait.
 */
export function createAccountSheet({ signIn, submitCode, onDone = () => { }, onCancel = () => { }, fetchSnapshot = null, pollMs = 4000, savedEmail = async () => '', openUrl = () => { }, doc = globalThis.document }) {
    let dlg = null, view = null, busy = false, poll = null, remember = null;
    let challengeId = null, submittedId = null, dismissedId = null;
    let inputs = [], msg = null, primary = null;
    let hidePassword = () => { };

    function ensureDialog() {
        if (dlg) return dlg;
        if (!doc.getElementById('kapple-account-style')) {
            doc.head.appendChild(el(doc, 'style', { id: 'kapple-account-style', textContent: STYLE }));
        }
        dlg = el(doc, 'dialog', { id: 'kapple-account', 'aria-labelledby': 'kapple-account-title' });
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); cancel(); }); // Esc
        doc.body.appendChild(dlg);
        return dlg;
    }

    function setMessage(text, isError = false, failure = null) {
        if (!msg) return;
        msg.textContent = text;
        msg.className = isError ? 'msg err' : 'msg';
        if (failure?.url) {
            // Where the problem is fixed (reset a password, accept terms): one click away.
            const host = new URL(failure.url).host;
            const link = el(doc, 'button', { type: 'button', class: 'link' }, `打开 ${host}`);
            link.addEventListener('click', () => openUrl(failure.url));
            msg.append(' ', link);
        }
    }

    function setBusy(on, label) {
        busy = on;
        for (const i of inputs) i.disabled = on;
        if (!primary) return;
        primary.disabled = on || !ready();
        primary.replaceChildren(...(on ? [el(doc, 'span', { class: 'spin' }), label] : [primary.dataset.label]));
    }

    function ready() {
        if (view === 'signin') return inputs[0]?.value.trim() && inputs[1]?.value;
        return inputs.map(i => i.value).join('').length === CODE_LENGTH;
    }

    function render(header, content, buttons) {
        ensureDialog();
        const body = el(doc, 'div', { class: 'body' });
        body.insertAdjacentHTML('beforeend', APP_ICON);
        body.append(...header, ...content);
        dlg.replaceChildren(body, el(doc, 'div', { class: 'bar' }, ...buttons));
        if (!dlg.open) dlg.showModal();
    }

    function button(label, { isPrimary = false, onClick }) {
        const b = el(doc, 'button', { type: 'button', class: isPrimary ? 'primary' : '' }, label);
        b.dataset.label = label;
        b.addEventListener('click', onClick);
        return b;
    }

    function showSignIn(error = '', { email: knownEmail = '', failure = null } = {}) {
        view = 'signin';
        busy = false;
        const email = el(doc, 'input', { type: 'email', placeholder: '邮箱或手机号', autocomplete: 'username', spellcheck: false, value: knownEmail });
        const pass = el(doc, 'input', { type: 'password', placeholder: '密码', autocomplete: 'current-password' });
        inputs = [email, pass];
        const eye = el(doc, 'button', { type: 'button', class: 'eye', 'aria-label': '显示密码', 'aria-pressed': 'false' });
        let revealTimer = null;
        const reveal = (on) => {
            clearTimeout(revealTimer);
            pass.type = on ? 'text' : 'password';
            eye.setAttribute('aria-pressed', String(on));
            eye.setAttribute('aria-label', on ? '隐藏密码' : '显示密码');
            eye.innerHTML = on ? EYE_SLASH : EYE;
            if (on) revealTimer = setTimeout(() => reveal(false), REVEAL_MS);
        };
        reveal(false);
        eye.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus (and the caret) in the field
        eye.addEventListener('click', () => reveal(pass.type === 'password'));
        hidePassword = () => reveal(false);
        msg = el(doc, 'div', { class: 'msg', 'aria-live': 'polite' });
        remember = el(doc, 'input', { type: 'checkbox', id: 'kapple-account-remember' });
        const rememberRow = el(doc, 'label', { class: 'remember', htmlFor: 'kapple-account-remember' }, remember, ' 在此电脑上记住密码');
        primary = button('登录', { isPrimary: true, onClick: submitSignIn });
        render(
            [el(doc, 'h1', { id: 'kapple-account-title' }, knownEmail ? '需要登录' : '使用 Apple 账户登录'),
            el(doc, 'div', { class: 'sub' }, knownEmail
                ? `请输入 Apple 账户的密码 ${knownEmail}.`
                : '无损和高解析无损使用 Apple 的 FairPlay，需要单独登录。')],
            [el(doc, 'div', { class: 'group' }, email, el(doc, 'div', { class: 'pw' }, pass, eye)),
                rememberRow,
            el(doc, 'div', { class: 'note' }, '输入你的 Apple ID 邮箱（例如 user@gmail.com 或 @icloud.com）或带国家区号的手机号。密码只会发送给 Apple。'),
                msg],
            [button('取消', { onClick: cancel }), primary],
        );
        for (const i of inputs) {
            i.addEventListener('input', () => { primary.disabled = busy || !ready(); setMessage(''); });
            i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && ready()) submitSignIn(); });
        }
        primary.disabled = !ready();
        if (error) setMessage(error, true, failure);
        (knownEmail ? pass : email).focus();
    }

    async function submitSignIn() {
        if (busy || !ready()) return;
        hidePassword();
        setMessage('');
        let rawUser = inputs[0].value.trim();
        if (!rawUser.includes('@') && !rawUser.startsWith('+') && /^\d{10}$/.test(rawUser)) {
            if (/^[6-9]/.test(rawUser)) {
                rawUser = '+91' + rawUser;
                inputs[0].value = rawUser;
            }
        }
        setBusy(true, '正在登录…');
        let res;
        try { res = await signIn(rawUser, inputs[1].value, !!remember?.checked); }
        catch (e) { res = { ok: false, error: e?.message }; }
        if (view !== 'signin') return; // moved on to the code meanwhile
        if (!res?.ok) { setBusy(false); setMessage(res?.error || '无法登录，请重试。', true); }
        // ok: stay busy until the engine asks for the code or reports FairPlay ready
        else startPoll();
    }

    function showCode() {
        view = 'code';
        busy = false;
        const fields = el(doc, 'div', { class: 'digits' });
        inputs = [];
        for (let i = 0; i < CODE_LENGTH; i++) {
            if (i === CODE_LENGTH / 2) fields.appendChild(el(doc, 'span', { class: 'sep', 'aria-hidden': 'true' }));
            const inp = el(doc, 'input', {
                type: 'text', inputMode: 'numeric', maxLength: CODE_LENGTH,
                autocomplete: i === 0 ? 'one-time-code' : 'off', 'aria-label': `验证码第 ${i + 1} 位，共 ${CODE_LENGTH} 位`,
            });
            inp.addEventListener('input', () => fill(i, inp.value));
            inp.addEventListener('paste', (e) => { e.preventDefault(); fill(i, e.clipboardData?.getData('text') ?? ''); });
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Backspace' && !inp.value && i > 0) { inputs[i - 1].value = ''; inputs[i - 1].focus(); e.preventDefault(); }
                else if (e.key === 'ArrowLeft' && i > 0) { inputs[i - 1].focus(); e.preventDefault(); }
                else if (e.key === 'ArrowRight' && i < CODE_LENGTH - 1) { inputs[i + 1].focus(); e.preventDefault(); }
                else if (e.key === 'Enter') submitCodeNow();
            });
            inputs.push(inp);
            fields.appendChild(inp);
        }
        msg = el(doc, 'div', { class: 'msg', 'aria-live': 'polite' });
        primary = button('继续', { isPrimary: true, onClick: submitCodeNow });
        render(
            [el(doc, 'h1', { id: 'kapple-account-title' }, '输入验证码'),
            el(doc, 'div', { class: 'sub' }, '验证码已发送到你的其他设备，请输入以继续。')],
            [fields, msg,
                el(doc, 'div', { class: 'note' }, '没有收到验证码？已登录此 Apple 账户的其他设备上会显示验证码，也可以在 iPhone 或 iPad 的“设置 > 你的姓名 > 登录与安全性”中查看。Apple 只会在新的登录尝试后发送新验证码。')],
            [button('取消', { onClick: cancel }), primary],
        );
        primary.disabled = true;
        inputs[0].focus();
    }

    function fill(index, text) {
        const { digits, focus } = spreadDigits(inputs.map(i => i.value), index, text);
        digits.forEach((d, i) => { inputs[i].value = d || ''; });
        inputs[focus].focus();
        primary.disabled = busy || !ready();
        if (ready()) submitCodeNow();
    }

    async function submitCodeNow() {
        if (busy || !ready()) return;
        setMessage('');
        setBusy(true, '正在验证…');
        // Mark the challenge answered before the request: Apple's re-ask can arrive
        // over SSE before the POST resolves.
        submittedId = challengeId;
        let ok = false;
        try { ok = await submitCode(inputs.map(i => i.value).join('')); } catch { ok = false; }
        if (view !== 'code' || ok) return;
        submittedId = null;
        setBusy(false);
        setMessage('无法发送验证码，请重试。', true);
    }

    function wrongCode() {
        submittedId = null;
        setBusy(false);
        for (const i of inputs) i.value = '';
        primary.disabled = true;
        inputs[0]?.focus();
        setMessage('验证码不正确。请输入发送到你设备上的新验证码。', true);
        dlg.classList.remove('shake'); void dlg.offsetWidth; dlg.classList.add('shake');
    }

    function stopPoll() { clearInterval(poll); poll = null; }
    function startPoll() {
        if (!fetchSnapshot || poll) return;
        poll = setInterval(async () => {
            if (view === null) return stopPoll();
            try { const s = await fetchSnapshot(); if (s && view !== null) onSnapshot(s); } catch { /* engine unreachable: keep waiting */ }
        }, pollMs);
    }

    function close() {
        stopPoll();
        hidePassword();
        if (dlg?.open) dlg.close();
        view = null; busy = false; submittedId = null; inputs = []; msg = null; primary = null;
    }

    function cancel() {
        const running = view === 'code' || (view === 'signin' && busy);
        if (view === 'code') dismissedId = challengeId;
        close();
        if (running) onCancel();
    }

    function onSnapshot(snap) {
        const action = promptAction(snap, { open: view !== null, view, submittedId, dismissedId });
        if (snap?.challenge?.type === 'two_factor') challengeId = snap.challenge.id ?? null;
        switch (action) {
            case 'code': showCode(); break;
            case 'retry': wrongCode(); break;
            case 'close': close(); onDone(); break;
            case 'expired':
                showSignIn(snap?.failure?.message || snap?.message || '登录在验证码被接受前已结束，请重新登录。', { failure: snap?.failure });
                break;
            case 'failed':
                if (!busy) break; // a stale failure from an earlier attempt, nothing submitted now
                if (view === 'signin') { setBusy(false); setMessage(snap?.failure?.message || snap?.message || '无法登录。请检查你的 Apple 账户和密码。', true, snap?.failure); }
                else showSignIn(snap?.failure?.message || snap?.message || '登录失败，请重试。', { failure: snap?.failure });
                break;
        }
    }

    async function openSignIn() {
        let email = '';
        try { email = (await savedEmail()) || ''; } catch { /* no saved account: plain form */ }
        showSignIn('', { email });
    }

    return { openSignIn, onSnapshot, close, isOpen: () => view !== null };
}
