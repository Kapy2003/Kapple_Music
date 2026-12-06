/**
 * vision-glass.js — visionOS glass + event-driven art tinting
 *
 * Improvements applied:
 *  1. Art tinting is MutationObserver-driven (no more 2s poll)
 *  2. All glass values driven by CSS custom properties
 *  3. Single Constructable StyleSheet — no tag duplication after SPA nav
 *  4. Resilient selectors (role/nav tag only — no Svelte hash classes)
 */

// ── Show-when-ready signal ────────────────────────────────────────────────────
(function detectUIReady() {
    const readyFn = typeof window.kappleReady === 'function' ? window.kappleReady : window.adamReady;
    if (typeof readyFn !== 'function') return;
    if (window._kappleReadyFired || window._adamReadyFired) return;

    const fire = () => {
        if (window._adamReadyFired) return;
        window._adamReadyFired = true;
        readyFn();
    };

    const checkPage = () => {
        const nav = document.querySelector('nav.navigation');
        if (!nav || nav.children.length === 0) return false;
        // Also wait for the player bar — confirms MusicKit has initialised
        return !!document.querySelector('.web-chrome-playback-lcd, .player-lcd, [data-testid="lcd-metadata"]');
    };

    if (checkPage()) { fire(); return; }
    const obs = new MutationObserver(() => { if (checkPage()) { obs.disconnect(); fire(); } });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => { obs.disconnect(); fire(); }, 5000);
})();

// ── CSS custom properties ─────────────────────────────────────────────────────
// All tuneable values live here. main.mjs writes only these vars when the
// user changes a View menu setting — no style regeneration needed.
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  :root {
    --adam-glass-blur:    20px;
    --adam-glass-opacity: 0.07;
    /* Art tint — updated by MutationObserver when album art changes */
    --adam-art-r: 255;
    --adam-art-g: 255;
    --adam-art-b: 255;
    --adam-art-tint: rgba(var(--adam-art-r), var(--adam-art-g), var(--adam-art-b), 0.4);
  }

  html, body { background: transparent !important; }

  /* ── Sidebar glass ──
     Confirmed stable selector. Svelte hash classes change on every deploy;
     nav.navigation (tag + base class) is stable across versions. */
  nav.navigation {
    background: var(--kapple-nav-bg, var(--adam-nav-bg, color-mix(
      in srgb,
      rgba(255, 255, 255, var(--kapple-glass-opacity, var(--adam-glass-opacity))) 80%,
      var(--adam-art-tint) 20%
    ))) !important;
    backdrop-filter: blur(var(--kapple-glass-blur, var(--adam-glass-blur))) saturate(2.2) brightness(1.08) !important;
    -webkit-backdrop-filter: blur(var(--kapple-glass-blur, var(--adam-glass-blur))) saturate(2.2) brightness(1.08) !important;
    border-right: 1px solid var(--kapple-nav-border, var(--adam-nav-border, rgba(255,255,255,0.12))) !important;
    box-shadow: 1px 0 32px rgba(0,0,0,0.18) !important;
    transition: background 1.4s ease !important;
    color: var(--kapple-nav-text, var(--adam-nav-text, inherit)) !important;
    contain: layout paint style !important;
    transform: translateZ(0) !important;
  }

  /* Strip backgrounds only from layout shells while hovered — :not(:hover)
     yields to Apple Music's native Svelte-scoped hover CSS on hover. */
  nav.navigation > li:not(:hover),
  nav.navigation > ul:not(:hover),
  nav.navigation > div:not(:hover),
  nav.navigation > section:not(:hover) {
    background: transparent !important;
  }
  nav.navigation [class*="active"],
  nav.navigation [class*="selected"] {
    background: var(--kapple-accent-active, var(--adam-accent-active, rgba(255,255,255,0.12))) !important;
    border-radius: 8px !important;
  }


  /* ── Vignette removal — content-scope-bar has a dark solid + gradient that shows as black bar when inactive ── */
  [class*="content-scope-bar"] { background: transparent !important; }

  /* ── Footer: hide its content, keep its box ──
     The footer's own padding is Apple's clearance for the player bar, so the box stays and
     only its children go. Apple paints the page colour (--joe-color) on the header wrapper's
     ::after, which ends where main ends, so the footer takes the same colour to continue it
     (transparent on pages that have none). Its own backdrop blur is dropped. */
  footer { background: var(--joe-color, transparent) !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
  footer { border: 0 !important; }
  footer::before, footer::after { display: none !important; }
  footer > * { display: none !important; }

  /* ── Songs library column header bar — glass-themed instead of solid dark ── */
  [class*="library-track--header"] {
    background: rgba(255,255,255,0.05) !important;
    backdrop-filter: blur(20px) saturate(1.8) !important;
    -webkit-backdrop-filter: blur(20px) saturate(1.8) !important;
    border-bottom: 0.5px solid rgba(255,255,255,0.10) !important;
    color: rgba(255,255,255,0.45) !important;
  }
  [class*="library-track--header"] * {
    color: rgba(255,255,255,0.45) !important;
    font-size: 11px !important;
    letter-spacing: 0.04em !important;
    text-transform: uppercase !important;
  }

  /* ── Strip alternating row zebra striping in virtual lists ── */
  [class*="row-zebra-striping"] [class*="virtual-row"],
  [class*="songs-list__item--alternate"],
  [class*="songs-list__item--odd"],
  [class*="songs-list__item--even"] { background: transparent !important; }

  /* Stats injected into headings element by JS (initTracklistStatsInHeader).
     No grid-template-areas override — Apple's native two-column desktop layout
     is preserved; stats flows as a block after the subtitle inside headings. */
  #kapple-tracklist-stats, #adam-tracklist-stats {
    display: block;
    font-size: 13px;
    color: rgba(255,255,255,0.52);
    margin: 4px 0 0;
    padding: 0;
    letter-spacing: 0.01em;
  }


  /* ── Library scope bar — glass pill container + selected chip ──
     Selectors use 3 attribute chains (specificity 0,3,0) to beat Apple's
     Svelte-scoped 2-class rules (0,2,0) even with equal !important weight. */
  [class*="pill-container"] {
    background: rgba(255,255,255,0.08) !important;
    backdrop-filter: blur(20px) saturate(1.8) !important;
    -webkit-backdrop-filter: blur(20px) saturate(1.8) !important;
    border: 0.5px solid rgba(255,255,255,0.12) !important;
    border-radius: 9999px !important;
    padding: 3px !important;
  }
  [class*="pill-container"] [class*="pill-option"] {
    position: relative !important;
    border-radius: 9999px !important;
    transition: background 0.18s ease !important;
  }
  /* White glass pill overlay via ::before — unaffected by Apple's background rules */
  [class*="pill-container"] [class*="pill-option--selected"]::before {
    content: '' !important;
    display: block !important;
    position: absolute !important;
    inset: 0 !important;
    border-radius: 9999px !important;
    background: rgba(255,255,255,0.13) !important;
    backdrop-filter: blur(12px) !important;
    -webkit-backdrop-filter: blur(12px) !important;
    box-shadow: 0 1px 3px rgba(0,0,0,0.12), inset 0 0 0 0.5px rgba(255,255,255,0.18) !important;
    pointer-events: none !important;
    z-index: 0 !important;
  }
  /* Keep label text above the overlay */
  [class*="pill-container"] [class*="pill-option"] [class*="pill-label"] {
    position: relative !important;
    z-index: 1 !important;
  }
  [class*="pill-container"] [class*="pill-option"] [class*="pill-label"] {
    color: rgba(255,255,255,0.45) !important;
    transition: color 0.15s !important;
  }
  [class*="pill-container"] [class*="pill-option--selected"] [class*="pill-label"] {
    color: rgba(255,255,255,0.95) !important;
    font-weight: 600 !important;
  }

  /* ── Accessory button select (Playlist Type, Sort dropdowns) — strip dark background ──
     Apple: .select.svelte-XXXX = specificity 0,2,0. Use 3 attr selectors (0,3,0) to win. */
  [class*="accessory-button"] [class*="select"][class*="svelte"],
  [class*="accessory-button"] [class*="select-text"][class*="svelte"],
  [class*="accessory-button"] [class*="select-chevron"][class*="svelte"] {
    background: transparent !important;
    background-color: transparent !important;
  }

  /* ── Sidebar scroll performance & isolation ──
     Apple sets scrollbar-width:thin on the nav container, which suppresses
     ::-webkit-scrollbar pseudo-elements entirely in Chrome 121+. Force auto
     to restore webkit control, then apply custom styles and GPU layer promotion. */
  [class*="navigation__scrollable"] {
    will-change: scroll-position, transform !important;
    transform: translateZ(0) !important;
    contain: content !important;
    overscroll-behavior: contain !important;
  }
  [class*="navigation__scrollable"][class*="svelte"] { scrollbar-width: auto !important; }
  [class*="navigation__scrollable"]::-webkit-scrollbar       { width: 3px !important; }
  [class*="navigation__scrollable"]::-webkit-scrollbar-track { background: transparent !important; box-shadow: none !important; }
  [class*="navigation__scrollable"]::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.28) !important; border-radius: 9999px !important; border: none !important; }
  [class*="navigation__scrollable"]::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.55) !important; }
  [class*="navigation__scrollable"]:hover::-webkit-scrollbar { width: 7px !important; }

  /* ── Hardware-accelerated compositing for lyrics & animations ── */
  [data-testid="lyrics-fullscreen-modal"],
  [class*="lyrics-fullscreen"],
  [class*="lyrics-display"],
  [class*="lyrics-page"],
  amp-lyrics,
  #kapple-lyrics-overlay {
    contain: layout paint style !important;
    transform: translateZ(0) !important;
    will-change: transform !important;
    backface-visibility: hidden !important;
  }
  [class*="lyrics-line"] {
    will-change: transform, opacity !important;
    transform: translateZ(0) !important;
  }

  /* ── Collapsible sidebar ── */
  body.kapple-sidebar-collapsed nav.navigation,
  body.kapple-sidebar-collapsed [data-testid="header"] {
    display: none !important;
    width: 0 !important;
    min-width: 0 !important;
    max-width: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    border: none !important;
    opacity: 0 !important;
    pointer-events: none !important;
    visibility: hidden !important;
  }
  body.kapple-sidebar-collapsed,
  html:has(body.kapple-sidebar-collapsed) {
    --web-navigation-width: 0px !important;
    --navigation-width: 0px !important;
    --web-navigation-sidebar-width: 0px !important;
  }
  body.kapple-sidebar-collapsed .web-chrome,
  body.kapple-sidebar-collapsed [class*="web-chrome"],
  body.kapple-sidebar-collapsed .app-container,
  body.kapple-sidebar-collapsed [data-testid="app-container"],
  body.kapple-sidebar-collapsed [class*="app-container"],
  body.kapple-sidebar-collapsed [class*="body-container"],
  body.kapple-sidebar-collapsed [class*="content-container"] {
    grid-template-columns: 0px 1fr !important;
  }
  body.kapple-sidebar-collapsed main,
  body.kapple-sidebar-collapsed [role="main"] {
    grid-column: 1 / -1 !important;
    width: 100% !important;
    max-width: 100% !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    margin-inline: 0 !important;
    padding-left: 0 !important;
    left: 0 !important;
  }
  body.kapple-sidebar-collapsed main > div {
    margin-left: auto !important;
    margin-right: auto !important;
    margin-inline: auto !important;
  }
  #kapple-sidebar-floating-nav {
    display: none;
    position: fixed;
    top: 12px;
    left: 14px;
    z-index: 99999;
    gap: 6px;
    align-items: center;
    padding: 3px 6px;
    background: rgba(20, 20, 22, 0.85);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 20px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    -webkit-app-region: no-drag !important;
    pointer-events: auto !important;
  }
  #kapple-sidebar-floating-nav button,
  #kapple-sidebar-floating-nav .kapple-nav-btn {
    -webkit-app-region: no-drag !important;
    pointer-events: auto !important;
  }
  body.kapple-sidebar-collapsed #kapple-sidebar-floating-nav {
    display: flex !important;
  }
  :fullscreen #kapple-sidebar-floating-nav,
  :-webkit-full-screen #kapple-sidebar-floating-nav,
  html:fullscreen #kapple-sidebar-floating-nav,
  body:has(:fullscreen) #kapple-sidebar-floating-nav,
  body:has(amp-playback-controls-exit)[data-kapple-fullscreen="true"] #kapple-sidebar-floating-nav,
  body:has(amp-window-takeover)[data-kapple-fullscreen="true"] #kapple-sidebar-floating-nav,
  body:has([data-testid="lyrics-fullscreen-modal"])[data-kapple-fullscreen="true"] #kapple-sidebar-floating-nav,
  body.kapple-fullscreen #kapple-sidebar-floating-nav {
    display: none !important;
  }

  /* ── Account button — strip pill, keep context menu ──
     Apple: .account-menu.svelte-XXXX.account-menu--expanded = 3 classes (0,3,0).
     Ancestor + 2 self attr selectors = (0,3,0); adoptedStyleSheets wins the cascade tie. */
  [class*="navigation"] [class*="account-menu"][class*="svelte"] {
    background: transparent !important;
    border: none !important;
    box-shadow: none !important;
    border-radius: 0 !important;
    padding: 0 !important;
  }
  [class*="navigation"] [class*="account-menu"][class*="svelte"]:hover {
    background: rgba(255,255,255,0.08) !important;
    border-radius: 8px !important;
  }

  /* ── Search bar glass ──
     JS portal (initSearchSuggestionsPortal in engine-playback.js) moves
     .search-suggestions to <body> when Svelte mounts it, so the wrapper's
     compositing layer no longer traps the dropdown's backdrop-filter.
     Both can now blur independently and always-on. */
  [class*="search-input-wrapper"] {
    background: rgba(255,255,255,0.11) !important;
    backdrop-filter: blur(24px) saturate(1.8) !important;
    -webkit-backdrop-filter: blur(24px) saturate(1.8) !important;
    border: 0.5px solid rgba(255,255,255,0.18) !important;
    border-radius: 9999px !important;
    box-shadow: none !important;
  }
  /* Strip the inner input's own background so it doesn't double-layer */
  [class*="search-input__text-field"],
  [id="search-input__text-field"] {
    background: transparent !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    border: none !important;
    box-shadow: none !important;
  }

/* ── Search suggestions dropdown glass ──
     Dark tint + blur matches the player bar look: blurred wallpaper shows through.
     Apple uses .search-suggestions.svelte-XXXX (specificity 0,2,0).
     Chain two attribute selectors to match; adoptedStyleSheets wins cascade ties. */
  [class*="search-suggestions"][class*="svelte"] {
    background: rgba(14,14,18,0.55) !important;
    backdrop-filter: blur(32px) saturate(1.8) brightness(0.92) !important;
    -webkit-backdrop-filter: blur(32px) saturate(1.8) brightness(0.92) !important;
    border: 0.5px solid rgba(255,255,255,0.10) !important;
    border-radius: 12px !important;
    box-shadow: 0 8px 32px rgba(0,0,0,0.35) !important;
  }
  /* Search hint icons — SVGs inside hint rows are black by default; make them white */
  [class*="search-suggestions"] [class*="search-hint"] > svg,
  [class*="search-suggestions"] [class*="search-hint"] > svg path {
    fill: rgba(255,255,255,0.5) !important;
  }

  /* ── Search result row hover / keyboard selection ──
     Apple highlights the active row in Apple Music pink. Use the theme's "active"
     tint instead so search, the nav selection and the MV quality menu all
     highlight with the same colour. The fallback applies because applyTheme in
     main.mjs REMOVES --adam-accent-active when no palette is set (an empty custom
     property would otherwise defeat the var() fallback). */
  [class*="search-suggestions"] li:hover,
  [class*="search-suggestions"] a:hover,
  [class*="search-suggestions"] button:hover,
  [class*="search-suggestions"] [role="option"]:hover,
  [class*="search-suggestions"] [role="option"][aria-selected="true"],
  [class*="search-suggestions"] [class*="list-item"]:hover,
  [class*="search-suggestions"] [class*="selected"],
  [class*="search-suggestions"] [class*="highlighted"] {
    background: var(--kapple-accent-active, var(--adam-accent-active, rgba(255,255,255,0.14))) !important;
    border-radius: 8px !important;
  }
  /* Keep ONE highlight — the big row hover above. Each row nests title/subtitle
     <li>s (ul.top-search-list-lockup__description > li.__explicit-wrapper /
     __secondary); the row-hover rule matches those too, painting a smaller pill on
     each line. Strip background + radius from every inner row element so only the
     row shows a highlight. Container-agnostic + !important so it applies whatever
     the dropdown wrapper class is and wins over the (also-!important) hover rule
     by coming later in source at equal specificity. */
  [class*="top-search-list-lockup__description"],
  [class*="top-search-list-lockup__description"] li,
  [class*="top-search-list-lockup__description"] li:hover,
  li[class*="top-search-list-lockup__explicit-wrapper"],
  li[class*="top-search-list-lockup__explicit-wrapper"]:hover,
  li[class*="top-search-list-lockup__secondary"],
  li[class*="top-search-list-lockup__secondary"]:hover,
  [class*="top-search-list-lockup__primary"] {
    background: transparent !important;
    border-radius: 0 !important;
  }
  /* If the pill is drawn as a pseudo-element on an inner row element rather than a
     plain background, the rule above can't reach it — kill the pseudos too. */
  [class*="top-search-list-lockup__description"]::before,
  [class*="top-search-list-lockup__description"]::after,
  [class*="top-search-list-lockup__description"] li::before,
  [class*="top-search-list-lockup__description"] li::after,
  li[class*="top-search-list-lockup__explicit-wrapper"]::before,
  li[class*="top-search-list-lockup__explicit-wrapper"]::after,
  li[class*="top-search-list-lockup__secondary"]::before,
  li[class*="top-search-list-lockup__secondary"]::after,
  [class*="top-search-list-lockup__primary"]::before,
  [class*="top-search-list-lockup__primary"]::after {
    background: transparent !important;
    display: none !important;
  }

  /* ── iOS/iPadOS-style back + forward navigation buttons (sidebar header row) ── */
  #kapple-nav-buttons, #adam-nav-buttons {
    position: absolute;
    /* top / height set by JS after measuring the header row */
    right: 8%;
    display: flex;
    gap: 8px;
    align-items: center;
    z-index: 20;
    -webkit-app-region: no-drag;
    min-height: 44px;
  }
  nav.navigation { position: relative !important; overflow: visible !important; }
  .kapple-nav-btn, .adam-nav-btn {
    /* explicit box model — hit area == visual circle */
    box-sizing: border-box !important;
    width: 30px !important;
    height: 30px !important;
    min-width: 30px !important;
    min-height: 30px !important;
    padding: 0 !important;
    margin: 0 !important;
    border-radius: 50% !important;
    border: none !important;
    cursor: pointer;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    background: rgba(255,255,255,0.13) !important;
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.20) !important;
    transition: background 0.15s, transform 0.1s, opacity 0.15s;
    -webkit-app-region: no-drag;
    overflow: visible !important;
    position: relative !important;
  }
  /* extend hit area to fill the full visual circle via pseudo-element */
  .kapple-nav-btn::before, .adam-nav-btn::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
  }
  .kapple-nav-btn:hover:not(:disabled), .adam-nav-btn:hover:not(:disabled) {
    background: rgba(255,255,255,0.22) !important;
  }
  .kapple-nav-btn:active:not(:disabled), .adam-nav-btn:active:not(:disabled) {
    transform: scale(0.88);
  }
  .kapple-nav-btn:disabled, .adam-nav-btn:disabled {
    opacity: 0.25;
    cursor: default;
  }
  .kapple-nav-btn svg, .adam-nav-btn svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: rgba(255,255,255,0.88);
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
    flex-shrink: 0;
    pointer-events: none;
    position: relative;
    z-index: 1;
  }

  /* Blur-over-blur note: terminal has no backdrop-filter — sidebar blur
     remains active at all times since they never overlap (sidebar=left,
     terminal=right). No :has() override needed. */

  /* ── Page-wide glass scrollbars — border-mask expansion technique ──
     The channel is fixed at 14px. A thick transparent border acts as a mask,
     shrinking the visible pill to ~6px at rest. On hover the border thins to 2px,
     expanding the pill to ~10px. border-width IS transitioable on webkit thumbs
     in Chromium, giving a smooth grow animation without animating width itself.
     display is never set so Apple's display:none rules on internal elements hold. */
  *::-webkit-scrollbar {
    width: 14px;
    height: 14px;
  }
  *::-webkit-scrollbar-track {
    background: transparent;
  }
  *::-webkit-scrollbar-thumb {
    background-color: rgba(255,255,255,0.22);
    border-radius: 9999px;
    border: 4px solid transparent;
    background-clip: padding-box;
    transition: background-color 0.2s ease, border-width 0.2s ease;
  }
  *::-webkit-scrollbar-thumb:hover {
    background-color: rgba(255,255,255,0.50);
    border-width: 2px;
  }
  *::-webkit-scrollbar-corner {
    background: transparent;
  }
`);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

// ── Event-driven art tinting ──────────────────────────────────────────────────
// Instead of polling every 2 seconds, watch for the player thumbnail img
// src to change via MutationObserver. On change → image.decode() → canvas
// sample → update CSS custom properties. Zero continuous CPU cost at idle.

const _canvas = document.createElement('canvas');
_canvas.width = 8; _canvas.height = 8;
const _ctx = _canvas.getContext('2d', { willReadFrequently: true });
let _lastSrc = '';

async function sampleArtwork(img) {
    if (!img || img.src === _lastSrc || !img.src) return;
    _lastSrc = img.src;
    try {
        // Wait for image to be fully decoded before sampling.
        await img.decode().catch(() => {});
        _ctx.drawImage(img, 0, 0, 8, 8);
        const data = _ctx.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < data.length; i += 4) {
            const lum = (data[i] + data[i+1] + data[i+2]) / 3;
            // Skip near-black and near-white — they flatten the tint.
            if (lum < 20 || lum > 235) continue;
            r += data[i]; g += data[i+1]; b += data[i+2]; n++;
        }
        if (n === 0) return;
        const root = document.documentElement;
        root.style.setProperty('--adam-art-r', Math.round(r / n));
        root.style.setProperty('--adam-art-g', Math.round(g / n));
        root.style.setProperty('--adam-art-b', Math.round(b / n));
    } catch (_) {}
}

function findPlayerArt() {
    return (
        document.querySelector('[class*="playback"] img[src]') ||
        document.querySelector('[class*="lcd"] img[src]') ||
        document.querySelector('[class*="player"] img[src]')
    );
}

// Observe src attribute changes on player art images — fires instantly
// when the user starts a new track, with no polling overhead at idle.
const artObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
        if (m.type === 'attributes' && m.attributeName === 'src') {
            sampleArtwork(m.target);
        }
    }
});

// Attach observer once the player bar area appears in the DOM.
const barObserver = new MutationObserver(() => {
    const img = findPlayerArt();
    if (!img) return;
    artObserver.observe(img, { attributes: true, attributeFilter: ['src'] });
    sampleArtwork(img);
    barObserver.disconnect();
});
barObserver.observe(document.documentElement, { childList: true, subtree: true });

function _findNavHeader() {
    return (
        document.querySelector('nav.navigation [class*="navigation-header"]') ||
        document.querySelector('nav.navigation [class*="sidebar-header"]') ||
        document.querySelector('nav.navigation [class*="NavigationHeader"]') ||
        document.querySelector('nav.navigation header') ||
        (() => {
            const nav = document.querySelector('nav.navigation');
            if (!nav) return null;
            for (const child of nav.children) {
                if (child.querySelector('img[src*="apple"], [aria-label*="Music"], [class*="logo"], [class*="brand"]'))
                    return child;
            }
            return nav.firstElementChild || null;
        })()
    );
}

function _findInNavStack(stack, cursor, href) {
    for (let i = cursor - 1; i >= 0; i--)
        if (stack[i] === href) return i;
    for (let i = cursor + 1; i < stack.length; i++)
        if (stack[i] === href) return i;
    return -1;
}

// ── iOS/iPadOS-style back + forward buttons ───────────────────────────────────
(function mountNavButtons() {
    if (document.getElementById('kapple-nav-buttons') || document.getElementById('adam-nav-buttons')) return;

    // ── Browser-style history stack ───────────────────────────────────────────
    // Home is the initial entry. pushState appends and truncates forward entries
    // exactly like a browser. popstate fires when back/forward actually lands,
    // so cursor is ONLY moved there — never in the click handler itself.
    const HOME = 'https://music.apple.com/';
    let stack  = [HOME];   // index 0 = home (oldest)
    let cursor = 0;        // points at current position in stack
    let positionButtons = null;

    const _pushState    = history.pushState.bind(history);
    const _replaceState = history.replaceState.bind(history);

    history.pushState = function(state, title, url) {
        _pushState(state, title, url);
        const href = location.href;
        // Ignore if it's the same page (replaceState semantics leak in sometimes)
        if (href === stack[cursor]) return;
        // Truncate any forward entries, push new entry
        stack = stack.slice(0, cursor + 1);
        stack.push(href);
        cursor = stack.length - 1;
        syncButtons();
    };

    history.replaceState = function(state, title, url) {
        _replaceState(state, title, url);
        stack[cursor] = location.href;
        // replaceState never changes back/forward availability
    };

    window.addEventListener('popstate', () => {
        const href = location.href;
        const idx = _findInNavStack(stack, cursor, href);
        if (idx !== -1) { cursor = idx; syncButtons(); return; }
        // Unknown location (external navigation / reload) — treat as new entry
        stack = stack.slice(0, cursor + 1);
        stack.push(href);
        cursor = stack.length - 1;
        syncButtons();
    });

    // ── DOM ───────────────────────────────────────────────────────────────────
    const wrap = document.createElement('div');
    wrap.id = 'kapple-nav-buttons';

    const SIDEBAR_SVG  = `<svg viewBox="0 0 14 14" style="stroke-width:1.5"><rect x="1.5" y="2" width="11" height="10" rx="2" fill="none"/><line x1="5" y1="2" x2="5" y2="12"/></svg>`;
    const chevronLeft  = `<svg viewBox="0 0 14 14"><polyline points="9,2 4,7 9,12"/></svg>`;
    const chevronRight = `<svg viewBox="0 0 14 14"><polyline points="5,2 10,7 5,12"/></svg>`;

    const sidebarBtn = document.createElement('button');
    sidebarBtn.className = 'kapple-nav-btn';
    sidebarBtn.innerHTML = SIDEBAR_SVG;
    sidebarBtn.title = 'Hide Sidebar (Ctrl+S)';
    sidebarBtn.setAttribute('aria-label', 'Hide Sidebar');

    const back = document.createElement('button');
    back.className = 'kapple-nav-btn';
    back.innerHTML = chevronLeft;
    back.title = 'Back';
    back.setAttribute('aria-label', 'Go back');
    back.disabled = true;

    const fwd = document.createElement('button');
    fwd.className = 'kapple-nav-btn';
    fwd.innerHTML = chevronRight;
    fwd.title = 'Forward';
    fwd.setAttribute('aria-label', 'Go forward');
    fwd.disabled = true;

    // Floating navigation row for when the sidebar is collapsed
    const floatingNav = document.createElement('div');
    floatingNav.id = 'kapple-sidebar-floating-nav';
    floatingNav.style.cssText = 'display:none;position:fixed;top:12px;left:14px;z-index:99999;gap:6px;align-items:center;padding:3px 6px;background:rgba(20,20,22,0.88);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,0.15);border-radius:20px;box-shadow:0 4px 16px rgba(0,0,0,0.5);-webkit-app-region:no-drag !important;pointer-events:auto !important;';

    const floatingSidebarBtn = document.createElement('button');
    floatingSidebarBtn.className = 'kapple-nav-btn';
    floatingSidebarBtn.innerHTML = SIDEBAR_SVG;
    floatingSidebarBtn.title = 'Show Sidebar (Ctrl+S)';
    floatingSidebarBtn.setAttribute('aria-label', 'Show Sidebar');

    const floatingBack = document.createElement('button');
    floatingBack.className = 'kapple-nav-btn';
    floatingBack.innerHTML = chevronLeft;
    floatingBack.title = 'Back';
    floatingBack.setAttribute('aria-label', 'Go back');
    floatingBack.disabled = true;

    const floatingFwd = document.createElement('button');
    floatingFwd.className = 'kapple-nav-btn';
    floatingFwd.innerHTML = chevronRight;
    floatingFwd.title = 'Forward';
    floatingFwd.setAttribute('aria-label', 'Go forward');
    floatingFwd.disabled = true;

    floatingNav.append(floatingSidebarBtn, floatingBack, floatingFwd);
    const MINI_SVG = `<svg viewBox="0 0 14 11" fill="none" stroke="currentColor" style="width:14px;height:11px"><rect x="0.75" y="0.75" width="12.5" height="9.5" rx="1.75" style="stroke-width:1;fill:none"/><rect x="7" y="5.5" width="6" height="4" rx="1" style="fill:currentColor;stroke:none"/></svg>`;
    const floatingMiniBtn = document.createElement('button');
    floatingMiniBtn.className = 'kapple-nav-btn';
    floatingMiniBtn.innerHTML = MINI_SVG;
    floatingMiniBtn.title = 'Mini Player (Ctrl+M)';
    floatingMiniBtn.setAttribute('aria-label', 'Mini Player');
    floatingMiniBtn.onclick = (e) => {
        e.stopPropagation();
        window.kappleBridge?.toggleMiniPlayer?.();
    };
    floatingNav.appendChild(floatingMiniBtn);
    if (document.body) {
        document.body.appendChild(floatingNav);
    } else {
        document.addEventListener('DOMContentLoaded', () => {
            if (document.body && !document.getElementById('kapple-sidebar-floating-nav')) {
                document.body.appendChild(floatingNav);
            }
        });
    }

    let _lastSyncedNav = null;
    let _lastSyncedCollapsed = null;
    function _syncSidebarDOM(collapsed) {
        const nav = document.querySelector('nav.navigation');
        if (nav && (nav !== _lastSyncedNav || collapsed !== _lastSyncedCollapsed || (collapsed && nav.style.display !== 'none'))) {
            _lastSyncedNav = nav;
            _lastSyncedCollapsed = collapsed;
            if (collapsed) {
                nav.style.setProperty('display', 'none', 'important');
                nav.style.setProperty('pointer-events', 'none', 'important');
                nav.style.setProperty('-webkit-app-region', 'no-drag', 'important');
                nav.style.setProperty('width', '0px', 'important');
                nav.style.setProperty('visibility', 'hidden', 'important');
            } else {
                nav.style.removeProperty('display');
                nav.style.removeProperty('pointer-events');
                nav.style.removeProperty('-webkit-app-region');
                nav.style.removeProperty('width');
                nav.style.removeProperty('visibility');
            }
        }
        if (floatingNav) {
            const isFS = document.body ? (document.body.classList.contains('kapple-fullscreen') || document.body.hasAttribute('data-kapple-fullscreen')) : false;
            const wantDisplay = (collapsed && !isFS) ? 'flex' : 'none';
            if (floatingNav.style.display !== wantDisplay) {
                if (collapsed && !isFS) {
                    floatingNav.style.setProperty('display', 'flex', 'important');
                } else {
                    floatingNav.style.setProperty('display', 'none', 'important');
                }
            }
        }
    }

    function toggleSidebar(forceState) {
        const collapsed = forceState != null
            ? !!forceState
            : !document.body.classList.contains('kapple-sidebar-collapsed');
        document.body.classList.toggle('kapple-sidebar-collapsed', collapsed);
        _syncSidebarDOM(collapsed);
        const title = collapsed ? 'Show Sidebar (Ctrl+S)' : 'Hide Sidebar (Ctrl+S)';
        sidebarBtn.title = title;
        sidebarBtn.setAttribute('aria-label', title);
        floatingSidebarBtn.title = title;
        floatingSidebarBtn.setAttribute('aria-label', title);
        try { localStorage.setItem('kapple-sidebar-collapsed', collapsed ? '1' : '0'); } catch (_) {}
        if (!collapsed && typeof positionButtons === 'function') {
            requestAnimationFrame(positionButtons);
        }
        requestAnimationFrame(() => {
            try { window.dispatchEvent(new Event('resize')); } catch (_) {}
        });
    }

    sidebarBtn.addEventListener('click', () => toggleSidebar());
    floatingSidebarBtn.addEventListener('click', () => toggleSidebar());

    try {
        if (localStorage.getItem('kapple-sidebar-collapsed') === '1') {
            toggleSidebar(true);
        }
    } catch (_) {}

    window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S' || e.key === 'b' || e.key === 'B')) {
            e.preventDefault();
            toggleSidebar();
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'm' || e.key === 'M')) {
            e.preventDefault();
            window.kappleBridge?.toggleMiniPlayer?.();
        }
    });

    function syncButtons() {
        const canBack = cursor > 0;
        const canFwd  = cursor < stack.length - 1;
        back.disabled = !canBack;
        fwd.disabled  = !canFwd;
        floatingBack.disabled = !canBack;
        floatingFwd.disabled  = !canFwd;
    }

    // Click handlers only call the browser API — popstate updates the cursor.
    back.addEventListener('click', () => { if (cursor > 0) history.back(); });
    fwd.addEventListener('click',  () => { if (cursor < stack.length - 1) history.forward(); });
    floatingBack.addEventListener('click', () => { if (cursor > 0) history.back(); });
    floatingFwd.addEventListener('click',  () => { if (cursor < stack.length - 1) history.forward(); });

    wrap.appendChild(sidebarBtn);
    wrap.appendChild(back);
    wrap.appendChild(fwd);

    const attach = () => {
        if (document.getElementById('kapple-nav-buttons') || document.getElementById('adam-nav-buttons')) return;
        const nav = document.querySelector('nav.navigation');
        const header = _findNavHeader();
        if (!nav || !header) return;

        // Append to nav (position:relative), then align to header row via JS measurement
        nav.appendChild(wrap);

        // Position buttons to sit inside the header row
        positionButtons = () => {
            const navRect    = nav.getBoundingClientRect();
            const headerRect = header.getBoundingClientRect();
            const top    = headerRect.top - navRect.top;
            const height = headerRect.height || 44; // fallback if not yet laid out
            wrap.style.top    = `${top}px`;
            wrap.style.height = `${height}px`;
        };

        positionButtons();
        // Re-measure if the header changes size (e.g. on zoom/resize or deferred layout)
        new ResizeObserver(positionButtons).observe(header);

        syncButtons();
    };

    // Initial attach (or watch for nav to appear on SPA first paint)
    const navWatcher = new MutationObserver(() => {
        if (_findNavHeader()) { attach(); navWatcher.disconnect(); }
    });
    if (_findNavHeader()) attach();
    else navWatcher.observe(document.documentElement, { childList: true, subtree: true });

    const checkFullscreenState = () => {
        if (document.hidden) return;
        let isFS = Boolean(document.fullscreenElement);

        if (!isFS) {
            const awk = document.querySelector('apple-music-video-player')?.shadowRoot;
            const container = awk?.querySelector('.container.takeover.show');
            if (container && container.offsetHeight > 0) {
                const exitBtn = awk?.querySelector('amp-playback-controls-exit');
                if (exitBtn && exitBtn.offsetHeight > 0 && typeof window.getComputedStyle === 'function' && window.getComputedStyle(exitBtn).visibility !== 'hidden') {
                    isFS = true;
                }
            }
        }

        if (!isFS) {
            const lyricsModal = document.querySelector('[data-testid="lyrics-fullscreen-modal"]');
            if (lyricsModal && typeof window.getComputedStyle === 'function') {
                const st = window.getComputedStyle(lyricsModal);
                const rect = lyricsModal.getBoundingClientRect();
                if (st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') > 0.5 && rect.height > window.innerHeight * 0.5) {
                    const hasLyrics = lyricsModal.querySelector('amp-playback-controls-progress, amp-lyrics, [class*="lyrics"]');
                    if (hasLyrics) {
                        isFS = true;
                    }
                }
            }
        }

        if (!isFS && typeof document.elementsFromPoint === 'function' && document.querySelector('amp-playback-controls-exit')) {
            const els = document.elementsFromPoint(24, 24);
            for (const el of els) {
                if (el.closest && (el.closest('#kapple-sidebar-floating-nav') || el.closest('#kapple-nav-buttons') || el.closest('nav.navigation'))) continue;
                if (el.closest && el.closest('amp-playback-controls-exit')) {
                    const exit = el.closest('amp-playback-controls-exit');
                    if (exit && exit.offsetHeight > 0 && typeof window.getComputedStyle === 'function') {
                        const st = window.getComputedStyle(exit);
                        if (st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') > 0.5) {
                            isFS = true;
                            break;
                        }
                    }
                }
            }
        }

        if (document.body) {
            if (document.body.classList.contains('kapple-fullscreen') !== isFS) {
                document.body.classList.toggle('kapple-fullscreen', isFS);
            }
            const hasAttr = document.body.hasAttribute('data-kapple-fullscreen');
            if (isFS && !hasAttr) {
                document.body.setAttribute('data-kapple-fullscreen', 'true');
            } else if (!isFS && hasAttr) {
                document.body.removeAttribute('data-kapple-fullscreen');
            }
        }

        if (floatingNav) {
            const collapsed = document.body ? document.body.classList.contains('kapple-sidebar-collapsed') : false;
            const wantDisplay = (isFS || !collapsed) ? 'none' : 'flex';
            if (floatingNav.style.display !== wantDisplay) {
                if (isFS || !collapsed) {
                    floatingNav.style.setProperty('display', 'none', 'important');
                } else {
                    floatingNav.style.setProperty('display', 'flex', 'important');
                }
            }
        }
    };

    let _navSyncRaf = null;
    let _watchedAwkRoot = null;
    let _awkObs = null;
    let _watchedLyricsModal = null;
    let _lyricsModalObs = null;

    const _watchDynamicOverlays = () => {
        const awk = document.querySelector('apple-music-video-player')?.shadowRoot || null;
        if (awk !== _watchedAwkRoot) {
            if (_awkObs) { _awkObs.disconnect(); _awkObs = null; }
            _watchedAwkRoot = awk;
            if (awk) {
                _awkObs = new MutationObserver(_scheduleNavSync);
                _awkObs.observe(awk, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
            }
        }
        const lyricsModal = document.querySelector('[data-testid="lyrics-fullscreen-modal"]');
        if (lyricsModal !== _watchedLyricsModal) {
            if (_lyricsModalObs) { _lyricsModalObs.disconnect(); _lyricsModalObs = null; }
            if (_watchedLyricsModal) _watchedLyricsModal.removeEventListener('transitionend', _scheduleNavSync);
            _watchedLyricsModal = lyricsModal;
            if (lyricsModal) {
                _lyricsModalObs = new MutationObserver(_scheduleNavSync);
                _lyricsModalObs.observe(lyricsModal, { attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'] });
                lyricsModal.addEventListener('transitionend', _scheduleNavSync);
            }
        }
    };

    const _runNavSync = () => {
        _navSyncRaf = null;
        if (document.hidden) return;
        if (!document.getElementById('kapple-nav-buttons') && !document.getElementById('adam-nav-buttons')) attach();
        if (document.body && (!floatingNav.isConnected || !document.getElementById('kapple-sidebar-floating-nav'))) {
            document.body.appendChild(floatingNav);
        }
        if (document.adoptedStyleSheets && !document.adoptedStyleSheets.includes(sheet)) {
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        }
        _watchDynamicOverlays();
        checkFullscreenState();
        const collapsed = document.body ? document.body.classList.contains('kapple-sidebar-collapsed') : false;
        _syncSidebarDOM(collapsed);
    };

    const _scheduleNavSync = () => {
        if (document.hidden || _navSyncRaf !== null) return;
        _navSyncRaf = requestAnimationFrame(_runNavSync);
    };

    document.addEventListener('fullscreenchange', checkFullscreenState);
    window.addEventListener('resize', _scheduleNavSync);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) _scheduleNavSync();
    });

    // Re-attach if SPA navigation removes and recreates the nav element (coalesced to 1 rAF)
    new MutationObserver(_scheduleNavSync).observe(document.documentElement, { childList: true, subtree: true });
    _scheduleNavSync();
})();
