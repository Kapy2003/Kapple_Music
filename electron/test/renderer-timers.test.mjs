// Behavioral tests for renderer observer coalescing, scoped observation, and
// lifecycle-bound timers/rAF loops in vision-glass.js and engine-playback.js.
//
// Run:  node --test electron/test/renderer-timers.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const dir = path.dirname(fileURLToPath(import.meta.url));
const VG = readFileSync(path.join(dir, '..', 'src', 'vision-glass.js'), 'utf8');
const PB = readFileSync(path.join(dir, '..', 'src', 'engine-playback.js'), 'utf8');

function extractFn(src, name) {
    const m = new RegExp('function\\s+' + name + '\\s*\\(').exec(src);
    if (!m) throw new Error('function not found: ' + name);
    const open = src.indexOf('{', m.index);
    let depth = 0;
    for (let j = open; j < src.length; j++) {
        const ch = src[j];
        if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) return src.slice(m.index, j + 1);
    }
    throw new Error('unbalanced braces: ' + name);
}

function createStyle(onSet) {
    const map = new Map();
    return new Proxy({
        cssText: '',
        setProperty(k, v) {
            map.set(k, v);
            if (onSet) onSet(k, v);
        },
        removeProperty(k) {
            map.delete(k);
        },
        getPropertyValue(k) {
            return map.get(k) || '';
        },
    }, {
        get(target, prop) {
            if (prop in target) return target[prop];
            return map.get(prop) || '';
        },
        set(target, prop, value) {
            if (prop === 'cssText') {
                target.cssText = value;
                for (const part of String(value).split(';')) {
                    const [k, v] = part.split(':').map(s => s && s.trim());
                    if (k && v) map.set(k, v.replace(/\s*!important$/, ''));
                }
                return true;
            }
            map.set(prop, value);
            if (onSet) onSet(prop, value);
            return true;
        },
    });
}

function createClassList(initial = []) {
    const set = new Set(initial);
    return {
        contains: (c) => set.has(c),
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        toggle: (c, force) => {
            if (force === undefined) {
                if (set.has(c)) { set.delete(c); return false; }
                set.add(c); return true;
            }
            if (force) set.add(c); else set.delete(c);
            return !!force;
        },
    };
}

function createMockElement(tagName, { id = '', classes = [], onStyleSet = null } = {}) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        id,
        classList: createClassList(classes),
        style: createStyle(onStyleSet),
        children,
        parentNode: null,
        isConnected: false,
        offsetHeight: 0,
        offsetTop: 0,
        textContent: '',
        innerHTML: '',
        title: '',
        disabled: false,
        dataset: {},
        appendChild(child) {
            child.parentNode = el;
            child.isConnected = el.isConnected || el.tagName === 'BODY';
            children.push(child);
            return child;
        },
        append(...nodes) { for (const n of nodes) el.appendChild(n); },
        remove() {
            if (el.parentNode) {
                const idx = el.parentNode.children.indexOf(el);
                if (idx >= 0) el.parentNode.children.splice(idx, 1);
                el.parentNode = null;
            }
            el.isConnected = false;
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev) {
            for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev);
        },
        getBoundingClientRect() { return { top: 0, bottom: 40, left: 0, width: 200, height: 40 }; },
        querySelector() { return null; },
        matches() { return false; },
        closest() { return null; },
        get firstElementChild() { return children[0] || null; },
    };
    return el;
}

function createFakeBrowserEnv() {
    const observers = [];
    const intervals = [];
    const rafQueue = new Map();
    let nextRafId = 1;
    let rafCalls = 0;
    let cancelRafCalls = 0;
    const docListeners = new Map();
    const winListeners = new Map();

    class FakeMutationObserver {
        constructor(cb) {
            this.cb = cb;
            this.target = null;
            this.options = null;
            this.disconnected = false;
            observers.push(this);
        }
        observe(target, options) {
            this.target = target;
            this.options = options;
            this.disconnected = false;
        }
        disconnect() {
            this.disconnected = true;
        }
        trigger(records = [{ type: 'childList', addedNodes: [], removedNodes: [] }]) {
            if (!this.disconnected) this.cb(records, this);
        }
    }

    class FakeResizeObserver {
        observe() {}
        disconnect() {}
    }

    class FakeCSSStyleSheet {
        replaceSync() {}
    }

    const requestAnimationFrame = (cb) => {
        rafCalls++;
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
    };
    const cancelAnimationFrame = (id) => {
        if (rafQueue.delete(id)) cancelRafCalls++;
    };
    const flushRaf = (ts = 100) => {
        const batch = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, cb] of batch) cb(ts);
        return batch.length;
    };

    const setInterval = (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        intervals.push(entry);
        return entry;
    };
    const clearInterval = (entry) => { if (entry) entry.cleared = true; };

    const addListener = (map, type, fn) => {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type).add(fn);
    };
    const emit = (map, type, ev = { type }) => {
        for (const fn of [...(map.get(type) || [])]) fn(ev);
    };

    return {
        observers,
        intervals,
        rafQueue,
        flushRaf,
        stats: () => ({ rafCalls, cancelRafCalls, pendingRafs: rafQueue.size }),
        FakeMutationObserver,
        FakeResizeObserver,
        FakeCSSStyleSheet,
        requestAnimationFrame,
        cancelAnimationFrame,
        setInterval,
        clearInterval,
        docListeners,
        winListeners,
        addDocListener: (t, fn) => addListener(docListeners, t, fn),
        addWinListener: (t, fn) => addListener(winListeners, t, fn),
        emitDoc: (t, ev) => emit(docListeners, t, ev),
        emitWin: (t, ev) => emit(winListeners, t, ev),
    };
}

// ── 1. vision-glass.js: observer coalescing, no 500ms interval, gated hit-test ──
test('vision-glass.js coalesces mutations to 1 rAF, drops permanent interval, and gates elementsFromPoint', () => {
    const env = createFakeBrowserEnv();
    const styleWrites = [];
    const navEl = createMockElement('nav', { classes: ['navigation'] });
    navEl.isConnected = true;
    const headerEl = createMockElement('header');
    navEl.appendChild(headerEl);

    const body = createMockElement('body');
    body.isConnected = true;
    body.classList.add('kapple-sidebar-collapsed');
    const docEl = createMockElement('html');
    docEl.isConnected = true;

    let elementsFromPointCalls = 0;
    let computedStyleCalls = 0;
    const selectors = new Map([
        ['nav.navigation', navEl],
        ['nav.navigation header', headerEl],
    ]);

    let floatingNavEl = null;
    const document = {
        hidden: false,
        fullscreenElement: null,
        documentElement: docEl,
        body,
        adoptedStyleSheets: [],
        createElement(tag) {
            const el = createMockElement(tag, {
                onStyleSet: (k, v) => {
                    if (el.id === 'kapple-sidebar-floating-nav') styleWrites.push(`${k}:${v}`);
                },
            });
            if (tag === 'canvas') {
                el.getContext = () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(256) }) });
            }
            return el;
        },
        getElementById(id) {
            if (id === 'kapple-sidebar-floating-nav') return floatingNavEl?.isConnected ? floatingNavEl : null;
            if (id === 'kapple-nav-buttons') return navEl.children.find(c => c.id === id) || null;
            return null;
        },
        querySelector(sel) {
            return selectors.get(sel) || null;
        },
        elementsFromPoint() {
            elementsFromPointCalls++;
            return [];
        },
        addEventListener: env.addDocListener,
    };
    const origAppend = body.appendChild;
    body.appendChild = (child) => {
        if (child.id === 'kapple-sidebar-floating-nav') floatingNavEl = child;
        return origAppend(child);
    };

    const window = {
        innerHeight: 900,
        addEventListener: env.addWinListener,
        dispatchEvent() {},
        getComputedStyle(el) {
            computedStyleCalls++;
            return { display: 'block', visibility: el._vis || 'visible', opacity: el._opacity || '1' };
        },
    };
    const history = { pushState() {}, replaceState() {}, back() {}, forward() {} };
    const localStorage = { getItem: () => null, setItem() {} };

    const ctx = {
        window, document, history, location: { href: 'https://music.apple.com/' },
        localStorage, Event: class { constructor(t) { this.type = t; } },
        MutationObserver: env.FakeMutationObserver,
        ResizeObserver: env.FakeResizeObserver,
        CSSStyleSheet: env.FakeCSSStyleSheet,
        requestAnimationFrame: env.requestAnimationFrame,
        cancelAnimationFrame: env.cancelAnimationFrame,
        setInterval: env.setInterval,
        clearInterval: env.clearInterval,
        setTimeout: () => 0,
        clearTimeout() {},
        console,
    };
    vm.createContext(ctx);
    vm.runInContext(VG, ctx);

    // No permanent setInterval registered by vision-glass.js
    assert.equal(env.intervals.filter(i => !i.cleared).length, 0, 'no permanent setInterval');

    // Flush initial scheduled sync
    env.flushRaf();
    assert.equal(elementsFromPointCalls, 0, 'elementsFromPoint skipped when no exit element exists');
    assert.equal(computedStyleCalls, 0, 'getComputedStyle skipped when no overlay exists');
    assert.equal(floatingNavEl.style.display, 'flex', 'floatingNav visible when sidebar collapsed & not fullscreen');

    // Reset counters and simulate a 200-mutation scroll burst
    styleWrites.length = 0;
    const beforeBurstRafs = env.stats().rafCalls;
    const docObservers = env.observers.filter(o => o.target === docEl && !o.disconnected);
    assert.ok(docObservers.length > 0, 'main document observer exists');
    const triggerDocMutation = () => { for (const o of docObservers) o.trigger(); };
    for (let i = 0; i < 200; i++) triggerDocMutation();

    assert.equal(env.stats().rafCalls - beforeBurstRafs, 1, '200 mutations coalesce into exactly 1 rAF');
    assert.equal(env.flushRaf(), 1, 'only 1 rAF callback executes');
    assert.equal(elementsFromPointCalls, 0, 'still 0 elementsFromPoint calls during normal scroll');
    assert.equal(styleWrites.length, 0, '0 redundant style writes when state unchanged');

    // While hidden, mutations schedule zero work
    document.hidden = true;
    const hiddenRafsBefore = env.stats().rafCalls;
    for (let i = 0; i < 50; i++) triggerDocMutation();
    assert.equal(env.stats().rafCalls, hiddenRafsBefore, 'no rAF queued while hidden');

    // Mount video takeover shadowRoot and unhide: visibilitychange triggers sync and attaches shadow observer
    const exitBtn = createMockElement('amp-playback-controls-exit');
    exitBtn.offsetHeight = 32;
    const takeover = createMockElement('div');
    takeover.offsetHeight = 800;
    const shadowRoot = {
        _active: false,
        querySelector(sel) {
            if (!shadowRoot._active) return null;
            if (sel === '.container.takeover.show') return takeover;
            if (sel === 'amp-playback-controls-exit') return exitBtn;
            return null;
        },
    };
    selectors.set('apple-music-video-player', { shadowRoot });

    document.hidden = false;
    env.emitDoc('visibilitychange');
    env.flushRaf();
    const shadowObs = env.observers.find(o => o.target === shadowRoot && !o.disconnected);
    assert.ok(shadowObs, 'scoped observer attached to video player shadowRoot');
    assert.deepEqual([...shadowObs.options.attributeFilter], ['class', 'style', 'hidden']);

    // Activate takeover inside shadowRoot → triggers shadow observer → hides floatingNav
    shadowRoot._active = true;
    shadowObs.trigger();
    env.flushRaf();
    assert.equal(body.classList.contains('kapple-fullscreen'), true);
    assert.equal(floatingNavEl.style.display, 'none');

    // Deactivate shadow takeover; mount light-DOM exit button → elementsFromPoint now runs
    shadowRoot._active = false;
    const lightExit = createMockElement('amp-playback-controls-exit');
    lightExit.offsetHeight = 32;
    lightExit.closest = (s) => s === 'amp-playback-controls-exit' ? lightExit : null;
    selectors.set('amp-playback-controls-exit', lightExit);
    document.elementsFromPoint = () => { elementsFromPointCalls++; return [lightExit]; };

    triggerDocMutation();
    env.flushRaf();
    assert.equal(elementsFromPointCalls, 1, 'elementsFromPoint runs when exit button exists in DOM');
    assert.equal(body.classList.contains('kapple-fullscreen'), true);
});

// ── 2. engine-playback.js: lyrics rAF loop cancels on hide, track change, and hidden window ──
test('engine-playback.js cancels lyrics rAF on _slHide, track change, and document.hidden', () => {
    const env = createFakeBrowserEnv();
    const start = PB.indexOf('let _slGen = 0');
    const initFn = extractFn(PB, '_slInitForTrack');
    const end = PB.indexOf(initFn) + initFn.length;
    assert.ok(start > 0 && end > start, 'lyrics block found');

    let highlightCalls = 0;
    const body = createMockElement('body');
    const innerDiv = createMockElement('div', { id: 'kapple-sl-inner' });
    const document = {
        hidden: false,
        body,
        createElement(tag) {
            const el = createMockElement(tag);
            el.querySelector = (s) => s === '#kapple-sl-inner' ? innerDiv : null;
            return el;
        },
        addEventListener: env.addDocListener,
    };

    const prelude = `
        const ENGINE = 'https://127.0.0.1:20025';
        const _svgCloseLg = '';
        let _powerMode = 'full';
        let _mkInstance = { currentPlaybackTime: 1.5, storefrontId: 'us' };
    `;
    const ctx = {
        document,
        Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
        DOMParser: class { parseFromString() { return { querySelector: () => null, querySelectorAll: () => [] }; } },
        fetch: () => new Promise(() => {}), // pending fetch on track change
        requestAnimationFrame: env.requestAnimationFrame,
        cancelAnimationFrame: env.cancelAnimationFrame,
        setTimeout: () => 0,
        encodeURIComponent,
        console,
    };
    vm.createContext(ctx);
    vm.runInContext(
        prelude + PB.slice(start, end) + `
        const _origHighlight = _slUpdateHighlight;
        _slUpdateHighlight = (ms) => { globalThis.__onHighlight(ms); _origHighlight(ms); };
        globalThis.api = {
            show: _slShow,
            hide: _slHide,
            stop: _slStop,
            init: _slInitForTrack,
            setLines: (l) => { _slLines = l; },
            rafId: () => _slRAFId,
            active: () => _slActive,
        };
    `, ctx);
    ctx.__onHighlight = () => { highlightCalls++; };

    // Opening lyrics before lines are loaded does not spin rAF
    ctx.api.show();
    env.flushRaf(100); // fade-in rAF only
    assert.equal(ctx.api.rafId(), null, 'no highlight rAF when _slLines is null');

    // Load lines and open lyrics → rAF runs
    ctx.api.hide();
    ctx.api.setLines([{ begin: 0, end: 5000, agent: '', timing: 'Line', words: [{ begin: 0, end: 5000, text: 'Hello', ws: false }] }]);
    ctx.api.show();
    assert.notEqual(ctx.api.rafId(), null, 'rAF scheduled when active with lines');
    env.flushRaf(100);
    env.flushRaf(200);
    assert.ok(highlightCalls >= 1, 'highlight updates while open & visible');

    // 1) Closing lyrics cancels rAF immediately; 60 subsequent frames run 0 callbacks
    ctx.api.hide();
    assert.equal(ctx.api.rafId(), null, '_slHide clears _slRAFId');
    const callsAfterHide = highlightCalls;
    for (let i = 0; i < 60; i++) env.flushRaf(300 + i * 16);
    assert.equal(highlightCalls, callsAfterHide, '0 highlight calls after _slHide');
    assert.equal(env.rafQueue.size, 0, 'no dangling rAF queued after _slHide');

    // 2) Hiding the window cancels rAF; unhiding resumes it
    ctx.api.show();
    env.flushRaf(1500); // flush fade-in + highlight
    assert.notEqual(ctx.api.rafId(), null);
    document.hidden = true;
    env.emitDoc('visibilitychange');
    assert.equal(ctx.api.rafId(), null, 'rAF cancelled when document becomes hidden');
    assert.equal(env.rafQueue.size, 0);

    document.hidden = false;
    env.emitDoc('visibilitychange');
    assert.notEqual(ctx.api.rafId(), null, 'rAF resumes when document becomes visible');

    // 3) Track change immediately stops rAF
    ctx.api.init('new-track-id');
    assert.equal(ctx.api.rafId(), null, 'track change cancels rAF immediately');
    assert.equal(env.rafQueue.size, 0);
});

// ── 3. engine-playback.js: Now Playing quality badge uses watchDomSettled, not setInterval ──
test('engine-playback.js Now Playing quality badge is event-driven with no 300ms setInterval', () => {
    const env = createFakeBrowserEnv();
    const watchStart = PB.indexOf('const _domSettleCbs = new Set();');
    const watchFn = extractFn(PB, 'watchDomSettled');
    const watchEnd = PB.indexOf(watchFn) + watchFn.length;

    const badgeStart = PB.indexOf('// ── Now Playing overlay quality badge');
    const badgeEnd = PB.indexOf('function deleteSession', badgeStart);
    const bridgeFn = extractFn(PB, 'bridgeDuration');

    const docEl = createMockElement('html');
    const remEl = createMockElement('span');
    remEl.textContent = '--:--';

    let attachedBadge = null;
    const shadowRoot = {
        children: [],
        appendChild(el) {
            el.parentNode = shadowRoot;
            el.isConnected = true;
            attachedBadge = el;
            this.children.push(el);
        },
        querySelector(sel) {
            if (sel === '.time.remaining') return remEl;
            return null;
        },
    };
    const scrubber = createMockElement('amp-playback-controls-progress');
    scrubber.shadowRoot = shadowRoot;

    let scrubberMounted = false;
    let queryCount = 0;
    const document = {
        hidden: false,
        documentElement: docEl,
        createElement: (tag) => createMockElement(tag),
        getElementById: (id) => (id === 'kapple-np-badge' && attachedBadge?.isConnected ? attachedBadge : null),
        querySelector(sel) {
            queryCount++;
            if (scrubberMounted && sel.includes('amp-playback-controls-progress')) return scrubber;
            return null;
        },
        addEventListener: env.addDocListener,
    };

    const mk = { currentPlaybackDuration: 0, nowPlayingItem: null };
    const window = { MusicKit: { getInstance: () => mk } };

    const ctx = {
        window, document, Set,
        MutationObserver: env.FakeMutationObserver,
        requestAnimationFrame: env.requestAnimationFrame,
        cancelAnimationFrame: env.cancelAnimationFrame,
        setInterval: env.setInterval,
        clearInterval: env.clearInterval,
        setTimeout: () => 0,
        console,
    };
    vm.createContext(ctx);
    vm.runInContext(`
        let _mkInstance = null;
        const _losslessSVG = '<svg/>';
        let _qualityBadgeInfo = { codec: 'alac', sampleRate: 96000, bitDepth: 24, spatialAudio: null };
        function _showQualityPopup() {}
        ${PB.slice(watchStart, watchEnd)}
        ${bridgeFn}
        ${PB.slice(badgeStart, badgeEnd)}
        globalThis.bridgeDuration = bridgeDuration;
    `, ctx);

    assert.equal(env.intervals.length, 0, 'no permanent 300ms setInterval registered');

    // Hidden check does zero DOM queries
    document.hidden = true;
    const qBefore = queryCount;
    window._syncNpBadge();
    assert.equal(queryCount, qBefore, 'skips DOM queries while hidden');

    // Mount Now Playing scrubber and trigger coalesced DOM settle
    document.hidden = false;
    scrubberMounted = true;
    const docObs = env.observers.find(o => o.target === docEl);
    for (let i = 0; i < 20; i++) docObs.trigger();
    assert.equal(env.flushRaf(), 1, 'burst coalesces to 1 rAF');
    assert.ok(attachedBadge, 'badge attached to scrubber shadowRoot');
    assert.match(attachedBadge.innerHTML, /Hi-Res Lossless/);

    // bridgeDuration immediately fixes "--:--" without any interval
    ctx.bridgeDuration(mk, 215);
    assert.equal(remEl.textContent, '-3:35', 'bridgeDuration updates remaining time immediately');

    // Shadow root mutation resetting "--:--" is caught by scoped shadowRoot observer
    remEl.textContent = '--:--';
    const srObs = env.observers.find(o => o.target === shadowRoot && !o.disconnected);
    assert.ok(srObs, 'scoped MutationObserver attached to scrubber shadowRoot');
    srObs.trigger();
    assert.equal(remEl.textContent, '-3:35', 'shadowRoot observer restores remaining time');

    // Disconnecting badge disconnects the shadowRoot observer
    attachedBadge.isConnected = false;
    scrubberMounted = false;
    docObs.trigger();
    env.flushRaf();
    assert.equal(srObs.disconnected, true, 'shadowRoot observer disconnected when badge detaches');
});

// ── 4. engine-playback.js: search suggestions portal observer is scoped to wrapper ──
test('engine-playback.js scopes search suggestions observer to search-input-wrapper', () => {
    const env = createFakeBrowserEnv();
    const watchStart = PB.indexOf('const _domSettleCbs = new Set();');
    const watchFn = extractFn(PB, 'watchDomSettled');
    const watchEnd = PB.indexOf(watchFn) + watchFn.length;

    const portalStart = PB.indexOf('(function initSearchSuggestionsPortal()');
    const portalEnd = PB.indexOf('// ── Tracklist stats in detail header', portalStart);

    const docEl = createMockElement('html');
    const body = createMockElement('body');
    body.isConnected = true;
    const wrapper = createMockElement('div');
    wrapper.isConnected = true;
    const input = createMockElement('input');
    const sugg = createMockElement('div');
    sugg.matches = (sel) => sel.includes('search-suggestions');

    const document = {
        hidden: false,
        documentElement: docEl,
        body,
        querySelector(sel) {
            if (sel.includes('search-input-wrapper')) return wrapper;
            if (sel.includes('search-input__text-field')) return input;
            return null;
        },
        addEventListener: env.addDocListener,
    };
    const window = { addEventListener: env.addWinListener };

    const ctx = {
        window, document, Set,
        MutationObserver: env.FakeMutationObserver,
        requestAnimationFrame: env.requestAnimationFrame,
        cancelAnimationFrame: env.cancelAnimationFrame,
        setInterval: env.setInterval,
        clearInterval: env.clearInterval,
        console,
    };
    vm.createContext(ctx);
    vm.runInContext(PB.slice(watchStart, watchEnd) + '\n' + PB.slice(portalStart, portalEnd), ctx);

    const bodyObs = env.observers.find(o => o.target === body);
    assert.equal(bodyObs, undefined, 'must NOT observe document.body subtree');

    const wrapperObs = env.observers.find(o => o.target === wrapper && !o.disconnected);
    assert.ok(wrapperObs, 'observes search-input-wrapper directly');

    wrapperObs.trigger([{ type: 'childList', addedNodes: [sugg], removedNodes: [] }]);
    assert.equal(sugg.parentNode, body, 'suggestions synchronously portaled to document.body');
});

// ── 5. engine-playback.js: error dialog fallback observer coalesces non-dialog mutations ──
test('engine-playback.js error dialog observer coalesces scroll bursts and closes direct dialogs synchronously', () => {
    const env = createFakeBrowserEnv();
    const start = PB.indexOf('// Fallback: MutationObserver catches dialogs that slip through');
    const end = PB.indexOf('// Feature-detect native ALAC MSE support', start);
    assert.ok(start > 0 && end > start, 'error dialog observer block found');

    const body = createMockElement('body');
    const docEl = createMockElement('html');
    let queryCalls = 0;
    const document = {
        hidden: false,
        body,
        documentElement: docEl,
        querySelector() {
            queryCalls++;
            return null;
        },
    };
    const ctx = {
        document,
        MutationObserver: env.FakeMutationObserver,
        requestAnimationFrame: env.requestAnimationFrame,
        console,
    };
    vm.createContext(ctx);
    vm.runInContext(`
        const _inGotoWindow = () => true;
        const _isSpuriousDialog = (el) => el?.tagName === 'DIALOG' && el?.dataset?.testid === 'dialog' && el?.classList?.contains('error');
        ${PB.slice(start, end)}
    `, ctx);

    const obs = env.observers.find(o => o.target === body);
    assert.ok(obs, 'observes document.body');

    // 200 non-dialog element additions during scroll → 0 sync queries, coalesced to 1 rAF
    const row = createMockElement('div');
    for (let i = 0; i < 200; i++) {
        obs.trigger([{ type: 'childList', addedNodes: [row], removedNodes: [] }]);
    }
    assert.equal(queryCalls, 0, 'zero synchronous querySelector during scroll burst');
    assert.equal(env.flushRaf(), 1, 'coalesced to 1 rAF');
    assert.equal(queryCalls, 1, 'exactly 1 document.querySelector after rAF flush');

    // Direct spurious dialog attribute open → closed synchronously without querying document
    let closed = false;
    const dlg = createMockElement('dialog', { classes: ['error'] });
    dlg.dataset = { testid: 'dialog' };
    dlg.open = true;
    dlg.close = () => { closed = true; dlg.open = false; };
    obs.trigger([{ type: 'attributes', target: dlg, addedNodes: [], removedNodes: [] }]);
    assert.equal(closed, true, 'spurious dialog closed synchronously');
    assert.equal(queryCalls, 1, 'no extra document.querySelector needed for direct dialog');
});

