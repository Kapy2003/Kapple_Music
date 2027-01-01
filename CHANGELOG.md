# Changelog

All notable changes to Kapple Music, from the first release. The format follows Keep a
Changelog, and releases are numbered MAJOR.MINOR.PATCH.

## [Unreleased]

### Added
- **Always-On Debug Logs & Folder Button**: always write `~/Kapple-Music-Logs/latest.log` (rotating the prior run to `previous.log`) without requiring a terminal or `KAPPLE_DEBUG=1`, and added an **Open Logs Folder** button in Settings so users can attach logs easily to bug reports.

### Fixed
- **Wrong Song on Click**: clicking a song in an album or playlist could play track 1, a neighbouring song, or nothing. The clicked row now decides the track, the whole album or playlist is queued behind it, and the newest of several quick clicks wins.
- **Pause Button on the Playing Row**: pausing or resuming from a track's own row no longer restarts the album.
- **Next/Previous**: pressing it several times quickly moves that many songs, and it follows shuffle, Play Next and edits made in Up Next.
- **Full-Screen Player Gaps**: the full-screen player fills windows larger than 2560 × 1440, including tall ones.
- **Sidebar Overlaps**: the logo and the account name no longer run under the sidebar buttons.
- **Silent Playback After a Crossfade**: pausing or seeking during a fade-out restores the volume, and crossfade is off until it is turned on in Settings.
- **Hover Preloading**: hovering album and artist links no longer opens engine sessions that fail and block playback.
- **History, Links and Resume**: these start reliably while another song is playing, and resume returns to the saved position in the list.
- **Mini Player Volume**: shows the real level in AAC mode.
- **Lyrics Timing**: both lyrics panels follow the exact audio position instead of a clock rounded to whole seconds, and adapt to the output device's delay, playback speed and seeks.
- **Library Playlists**: their pages are recognised by the smart cache.

## [1.3.3] - 2026-12-29

### Fixed
- **Missing `enhancedHls` Playback Fallback**: allowed songs without `extendedAssetUrls.enhancedHls` in Apple's catalog response to fall back to the AAC webplayback (`28:ctrp256`) path instead of failing with HTTP 500 `no HLS URL for track ...` (fixes #30).
- **Crossfade on Lossless (VLC) & AAC**: added single-element fade-in/fade-out on the VLC/lossless path using a separate `_xfVlcGain` multiplier (preserving saved/muted volume), extracted shared `_xfTailFade()` so Manual mode honors the slider over `audio-analysis`, and ignored the trailing async `volumechange(0)` after fade-out so `_xfBaseVol` is not zeroed (refs #26).

## [1.3.2] - 2026-12-23

### Fixed
- **Arch Linux / Missing `libidn.so.12`**: bundled `libidn.so.12` (required by Ubuntu 22.04's `libvlccore.so.9`) in `scripts/bundle-vlc.sh` and checked `libvlccore.so.9` with `ldd` so the engine starts on distros that do not install GNU libidn v1 by default (fixes #29).

## [1.3.1] - 2026-12-14

### Fixed
- **CBCS Key Rotation**: preserved all declared `EXT-X-KEY` URIs (including segment 2+ rotations) in `upstreamKeyURIs` instead of slicing to the first two entries, reset `lastArmedKey` per stream attempt, bumped `alacCacheVersion` to `cbcs-fairplay-rotation-v10`, and updated CBCS key/pipeline tests.

## [1.3.0] - 2026-12-12

### Changed
- **License & Attribution**: preserved `Copyright (c) 2026 SilentOne` alongside `Copyright (c) 2026 Kapy2003` in `LICENSE`, and credited [Adam-desktop](https://github.com/silentone12725/Adam-desktop) (MIT License) for inspiration and shared MIT components in `README.md`, `CHANGELOG.md`, and `electron/package.json`.
- **Branding & Engine Internals**: renamed remaining legacy `adam*` VLC callbacks and internal identifiers across the Electron client, Go engine, and DRM layer to Kapple Music naming (`kappleVlcOpen`/`Read`/`Seek`/`Close`, etc.).

### Fixed
- **ALAC Decryption Safety**: handled sub-16-byte tail chunks in `cbcsFullSubsampleDecrypt`, restored `mdat` bytes on failed `DecryptFragment` calls, and added bounds/error-handling tests in `engine/utils/alacstream/decrypt_bounds_test.go`.
- **AAC Detach Guard**: added regression coverage in `electron/test/engine/aac-detach-guard.test.mjs`.
- **CBCS Key Filtering**: restricted `upstreamKeyURIs` to segments 0 and 1 (superseded in `1.3.1`).

## [1.2.1] - 2026-11-30

### Fixed
- **Background Updater Consent**: check updates once on launch and present a minimalist `Update` / `Not now` prompt instead of silently auto-downloading without consent.
- **Lossless DRM State Across Updates**: protected `drm/rootfs` (FairPlay libraries) in `config-cleanup.mjs` so startup/24h cleanup no longer deletes lossless libraries, refreshed FairPlay stubs/checksums during `.run` upgrades, unified dev/packaged `drmFilesDirPath()`, and retried auto-authentication if FairPlay libraries finish installing asynchronously after engine start.

## [1.2.0] - 2026-11-30

### Changed
- **Dependencies**: updated Go modules (`mp4ff`, `m3u8`, `etree`, `resty`, `sqlite`, `golang.org/x/sys`) and npm packages (`electron` to `43.8.13` plus transitive lockfile updates).

### Fixed
- **AAC & CBCS Streaming**: prevented duplicate/missing `tfdt` injection and summed/shifted all `trun` boxes across multi-`trun` AAC fragments, eliminated concurrent `SegmentCache.Put` temp file races, and supported CMAF constant-IV full-sample CBCS fragments without a `senc` box (ISO/IEC 23000-19 §8.2.2.1).
- **HLS Master Playlists**: preserved standalone `#EXT-X-MEDIA` renditions not explicitly bound to an `#EXT-X-STREAM-INF` variant under `m3u8` `v0.12.1`.
- **Background Updater & UI**: deduplicated concurrent update checks, emitted `updater:status` errors on failure, verified update artifact presence and used graceful `app.quit()` cleanup before relaunching, passed installed-mode updater paths via positional shell args, added `onUpdateStatus` unsubscribe cleanup in Settings, fixed the `'Hi-Res Lossless'` quality popup label, and encoded `#` and `?` in `offline.html` file URLs.

## [1.1.9] - 2026-11-21

### Changed
- **Release Workflow**: automatically extracts per-version release notes from `CHANGELOG.md` when publishing GitHub releases.

### Fixed
- **ALAC Playback & Seeking**: prevented duplicate `tfdt` box injection across multi-`trun` fragments when `tfdt` is absent, and patched seek fragment sequence numbers to start at `0` so VLC avoids sequence discontinuities.

## [1.1.8] - 2026-11-17

### Added
- **Background OTA Updates**: automated silent background downloading of new releases for both portable AppImage builds and desktop `.run` installations (`~/.local/lib/kapple-music`).
- **One-Click In-Place Apply**: instant relaunch upon clicking "Restart to Apply" without waiting for manual downloads or opening external browsers.
- **Updater Status Channel**: added `updater:status` IPC event streaming live download progress and ready state to the Settings dialog and system tray.
- **Media Showcase**: added banner image and 20s launch demo video preview to README.

### Fixed
- **Settings Dialog**: resolved a `TypeError` in `makeRow` when passed a string value, ensuring all 14 settings sections render reliably.
- **Dynamic Versioning**: removed hardcoded version fallback strings in `preload.cjs` and `engine-playback.js`, dynamically propagating git release tags end-to-end.

## [1.1.7] - 2026-11-17

### Added
- **Updates**: added "Check for Updates…" directly into the system tray / taskbar context menu with native dialog feedback.
- **Settings**: promoted the Updates section with current client version and update check button to the top of the Settings dialog.

### Fixed
- **UI & Navigation**: fixed floating sidebar expander disappearing when collapsing the sidebar; enforced direct inline styling and JS display management in `_syncSidebarDOM`.
- **Fullscreen & Takeover**: eliminated false fullscreen triggers in `checkFullscreenState`; properly hides the floating navigation in active full-window lyrics mode and video takeover while preserving visibility during normal browsing.
- **Wayland / KDE Transparency**: restricted window transparency to compositors providing native blur-behind (Hyprland and KDE X11), preventing completely transparent window voids on KDE Wayland.
- **Preload**: resolved synchronous application version retrieval via IPC to prevent module load failures on startup.

## [1.1.6] - 2026-11-17

### Added
- **Updater**: added native zero-dependency in-place OTA updater via GitHub Releases for AppImage builds.
- **Miniplayer**: added floating miniplayer toggle button to collapsed sidebar navigation.

### Security
- **Dependencies**: updated Electron to v43.8.10 with security fixes (including CVE-2026-2212).

## [1.1.5] - 2026-11-17

### Added
- **Playback**: added offline player fallback page (`offline.html`) when network connectivity is lost, with offline playback controls.
- **Audio**: wired Dolby Atmos capabilities detection and requests.

### Fixed
- **Branding**: replaced leftover legacy strings and log statements with Kapple Music branding.
- **UI**: initial floating navigation bar integration for collapsed sidebar mode.

## [1.1.4] - 2026-11-09

### Fixed
- **Playback**: isolated VLC mute actions strictly to speaker control clicks (`amp-volume-control`, `[aria-label*="volume"]`, `[aria-label*="mute"]`) and mute keybinds, preventing track initialization from auto-muting audio on song clicks.
- **Miniplayer**: fixed play/pause and volume icon state desynchronization when switching tracks; miniplayer volume now mirrors user mute state instead of dummy audio element state.
- **Documentation**: overhauled README with verified build targets, accurate project tree, and Apple Account modal sheet documentation.

## [1.1.3] - 2026-11-09

### Fixed
- **UI**: unblocked click and scroll events in the collapsed sidebar margin, setting pointer-events to none when the sidebar is retracted.

## [1.1.2] - 2026-11-09

### Added
- **Authentication**: added macOS-styled modal account sheet for Apple ID sign-in, verification code entry, and lossless FairPlay activation.

### Fixed
- **UI**: centered main page content and zeroed layout offsets when the sidebar is collapsed; eliminated black screen flash and transition lag during sidebar toggle.
- **Navigation**: restored working back/forward sidebar navigation buttons.
- **Miniplayer**: fixed favorite (love) button action in the miniplayer.
- **Settings**: set "Show in Up Next" toggle to off by default.
- **Packaging**: ensured desktop application menu icon and taskbar icon are correctly installed and displayed.

## [1.1.1] - 2026-11-08

### Fixed
- **Miniplayer**: prevented volume auto-muting by preserving volume state across track transitions and disabling Chromium native window occlusion.
- **Build**: dynamically synchronized application version from git tag in GitHub release workflow and build scripts.

## [1.1.0] - 2026-11-08

### Added
- **Installer**: added self-extracting `.run` installer script (`kapple-music.run`) for rootless user installs.
- **UI**: added collapsible sidebar and glass UI performance optimizations.

### Fixed
- **Playback**: eliminated 2-second playback stutter on track start and ensured reliable FairPlay ALAC session initialization.
- **DRM**: automated Android stub compilation, fixed international phone number formatting for 2FA, and ensured robust session status detection.

## [1.0.2] - 2026-11-08

### Added
- **UI**: native window dragging and streamlined desktop UI with direct VLC ALAC playback.

## [1.0.1] - 2026-11-08

### Changed
- **Architecture**: transitioned to a pure Linux-focused client; stripped dead Windows platform code and Flatpak manifests for a lean codebase.

## [1.0.0] - 2026-11-07

### Added
- **Release**: initial release of Kapple Music for Linux (inspired by [Adam-desktop](https://github.com/silentone12725/Adam-desktop) and incorporating MIT-licensed components by SilentOne), featuring lossless ALAC up to 192kHz, visionOS glass UI, AppImage packaging, and automated CI/CD.
