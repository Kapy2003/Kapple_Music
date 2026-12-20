<div align="center">

<img src="assets/banner.jpg" alt="Kapple Music Banner" width="100%"/>

# Kapple Music

[![GitHub release](https://img.shields.io/github/v/release/Kapy2003/Kapple_Music?include_prereleases&style=for-the-badge)](https://github.com/Kapy2003/Kapple_Music/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-linux-blue?style=for-the-badge)](https://github.com/Kapy2003/Kapple_Music/releases/latest)

An Apple Music desktop client for Linux — lossless audio (ALAC up to 192kHz), music videos, downloads, and a native-feeling visionOS glass UI.

</div>

https://github.com/user-attachments/assets/fd0ad5e3-c5da-4722-96c0-22102a8e0fd0


> [!IMPORTANT]
> **Disclaimer**
>
> **No Affiliation**
>
> This project and its contributors are not affiliated with, authorized by, endorsed by, or in any way officially connected with Apple Inc. or any of its subsidiaries or affiliates. This is an independent, unofficial client developed for personal use.
>
> **Trademarks**
>
> "Apple Music", "Apple", and related names, marks, and logos are registered trademarks of Apple Inc. Any use of these trademarks is for identification and reference purposes only and does not imply any association with the trademark holder.
>
> **Limitation of Liability**
>
> This application is provided "AS IS". The developers are not liable for any claim, damages, or legal consequences arising from its use. You use it entirely at your own risk. An active Apple Music subscription is required.

## Contents

[Features](#features) · [Roadmap](#roadmap) · [Requirements](#requirements) · [Download & Install](#download--install) · [Opening links](#opening-links-in-kapple-music) · [Login](#login) · [Dev](#dev) · [Build](#build) · [Build on arm64 (source)](#build-on-arm64-source) · [Project structure](#project-structure) · [Changelog](#changelog) · [Community](#community) · [References](#references)

## Features

### Playback
- **Lossless & Hi-Res** — ALAC up to 192kHz via FairPlay-decrypted HLS
- **AAC streaming** — dedicated MSE pipeline for AAC with accurate seek
- **In-process DRM** — FairPlay runs inside the engine, with no helper process or local sockets
- **Clean mode switching** — moving between lossless, AAC and music video stops the previous player first, so tracks never overlap
- **Dolby Atmos** — spatial audio capability detection and session routing
- **Offline player fallback** — standalone offline player page (`offline.html`) when network connectivity is lost
- **Music Videos** — full MV playback with resolution selector (480p → 1080p), subtitles, fullscreen, and fast fragment-level seeking; H.264-preferred to avoid HEVC decode issues on Linux
- **Audio quality badge** — shows codec, bit depth, and sample rate right in the player bar; click for full stream details

### Downloads
- Save individual tracks, full albums, or entire playlists to disk in one click
- Music videos download as a properly muxed file (audio + video combined)
- Live byte-by-byte progress during download
- Configurable filename templates: `{artist}`, `{album}`, `{quality}`, `{isrc}`, `{release_date}`, and more
- Cover art embedded in every file, including FLAC
- Output folder configurable via a native folder picker

### Themes & Appearance
- **Three theme modes**: Blur (your wallpaper, blurred, behind the app), Accent (the fixed Apple Music palette, with per-colour pickers and your own saved presets), or a fully custom CSS file. Signed-out pages always use Blur
- **Album art theming** — album and playlist pages take their colours from the artwork, and follow the playing track
- Save and share your own theme presets (export/import JSON)
- Adjustable blur strength and sidebar opacity sliders
- Collapsible sidebar & floating nav — collapse the sidebar anytime (Ctrl+S); a floating glass navigation pill provides quick sidebar toggle, back/forward history navigation, and miniplayer access without cluttering full-screen lyrics or video takeovers
- Light and dark mode support

<div align="center">
  <img src="assets/screenshots/Features.png" alt="Features" width="49%"/>
</div>

<details open>
<summary><b>Compositor &amp; blur details</b></summary>

- Native `blur-behind` on Hyprland (via `hyprpaper` / `swww`) and KDE X11 (KWin)
- Solid dark background on KDE Wayland / GNOME to eliminate compositor transparency voids
- Software blur fallback on X11 and Sway
- Automatically switches to software blur if the GPU crashes

</details>

### System Integration
- **Background OTA Updater** — zero-dependency automatic background update checks and downloads via GitHub Releases; downloads new releases silently in the background for both portable AppImages and installed desktop builds, with instant 1-click in-place application from the toast notification, Settings dialog, or system tray menu
- **MPRIS2** — play/pause, next/prev, seek, shuffle, and volume via D-Bus (works with KDE, GNOME shell, Waybar, etc.)

<div align="center">
  <img src="assets/screenshots/MPRIS_integration.png" alt="MPRIS2 integration" width="600"/>
</div>

- **Media keys** — hardware play/pause, next, and previous keys work even when the window is in the background (includes Bluetooth AVRCP)
- **System tray** — minimize to tray; playback controls and update checking in the right-click menu
- **Mini player** — compact always-on-top now-playing window with track progress, volume control, favorite toggle, and quality badge
- **Discord Rich Presence**, **Last.fm** and **ListenBrainz** scrobbling
- **Wayland + X11** — tested on Hyprland, KDE Plasma, GNOME, and Sway

<details open>
<summary><b>Other</b></summary>

- **Play History** — last 30 songs in the native Up Next panel; click any to replay; persists across restarts
- Back / Forward navigation buttons in the sidebar header
- Smart segment cache — tracks pre-warmed before you press play
- Separate cache for music video segments (2 GiB by default, adjustable)
- Encrypted local library cache that persists across restarts
- Settings auto-save with visual confirmation

</details>

## Roadmap

- **arm64 support** — source builds and `.run` installs work on arm64; prebuilt arm64 release downloads are still to come

## Requirements

- Linux x86_64 or arm64 with glibc ≥ 2.38 (Ubuntu 24.04+, Fedora 39+, Debian 13+, Arch), PulseAudio or PipeWire
- Active Apple Music subscription

VLC (audio subset) and a minimal FFmpeg are bundled in every Linux package — no system VLC or FFmpeg needed.

A Wayland compositor with blur support (Hyprland, KWin) gives the best glass UI. X11, GNOME, and Sway use a software blur fallback.

## Download & Install

Two formats are available (both contain the same build). Published `.run` and AppImage downloads are x86_64; on arm64, [build the `.run` installer from source](#build-on-arm64-source).

| | Format | Size | Best for |
|:-:|---|--:|---|
| **A** | [`.run` installer](#option-a--run-installer-96-mb-recommended) | 96 MB | Most Linux users — no root needed (**recommended**) |
| **B** | [AppImage](#option-b--appimage-140-mb-portable) | 140 MB | Portable, nothing installed |

### Option A — `.run` installer (96 MB, recommended)

No dependencies, no root required for a user install.

```bash
chmod +x kapple-music.run
./kapple-music.run
```

This installs to `~/.local/lib/kapple-music` and adds a launcher to `~/.local/bin`. A desktop entry and icon are registered automatically.

**Other install options:**

```bash
./kapple-music.run --system       # install system-wide to /opt/ (needs sudo)
./kapple-music.run --force        # overwrite an existing installation
./kapple-music.run --no-lossless  # skip the FairPlay library download (lossless stays off)
./kapple-music.run --uninstall    # remove the installation
./kapple-music.run --help         # show all options
```

After install, launch from your app menu or run `kapple-music` in a terminal.

### Lossless (ALAC) and the FairPlay libraries

Lossless and hi-res playback decrypt through Apple's own Android FairPlay libraries, which Kapple Music
is not allowed to redistribute. They are downloaded on your machine instead (about 65 MB, pinned and checksum-verified), so Kapple Music itself stays
open source. The `.run` installer fetches them at the end of the install; the other formats fetch them on first launch.

> [!NOTE]
> Without them everything else works and playback uses AAC 256 kbps.

<details open>
<summary>Where they come from and how to repair them</summary>

- The `.run` installer downloads them at the end of a user install (~65 MB).
- The AppImage and a `--system` install download them in the background on first launch;
  lossless switches on by itself once they are in place (at the next pause if something is playing).
- x86_64 uses `drm/fairplay-libs.lock` — the [wrapper project](https://github.com/WorldObservationLog/wrapper),
  pinned to a fixed commit, with [a fork](https://github.com/Kapy2003/wrapper) as fallback. arm64 uses
  `drm/fairplay-libs-arm64.lock` — the arm64-v8a libraries pinned to a fixed commit of
  [SyngUp/wrapper](https://github.com/SyngUp/wrapper). Every file is checked against the SHA-256 list
  in its lock file; a file that does not match is refused.
- `scripts/fetch-fairplay-libs.sh` picks the lock file from the host architecture (`make fairplay`
  leaves the choice to the script), and `electron/main.mjs` does the same when fetching for the
  AppImage and `--system` installs.
- They go to `~/.config/kapple-music/drm/rootfs/system/lib64`. To retry or repair, run the bundled
  script: `sh ~/.local/lib/kapple-music/resources/fetch-fairplay-libs.sh` (adjust the path for `--system`
  installs or an extracted AppImage), or in a source checkout: `sh scripts/fetch-fairplay-libs.sh`.

</details>

### Option B — AppImage (140 MB, portable)

No install needed — just run it directly.

```bash
chmod +x Kapple-Music-*-x86_64.AppImage
./Kapple-Music-*-x86_64.AppImage
```

[AppImageLauncher](https://github.com/TheAssassin/AppImageLauncher) can integrate it into your app menu automatically on first run.

Release builds are made on Ubuntu 22.04 (glibc 2.35, checked in CI by `scripts/check-glibc.sh`) and packed with the static AppImage runtime, so the app starts on 22.04 and newer without `libfuse2`, but lossless FairPlay needs glibc 2.38 for the bundled libhybris loader binaries. If your system still has trouble mounting AppImages, run it without FUSE: `./Kapple-Music-*-x86_64.AppImage --appimage-extract-and-run`.

### GNOME

The system tray requires the [AppIndicator extension](https://extensions.gnome.org/extension/615/appindicator-support/). The glass UI uses a software blur fallback on GNOME — Mutter does not support compositor blur-behind.

## Opening links in Kapple Music

Kapple Music opens Apple Music links from other apps and from the command line (`kapple-music <link>`):

- **`kapple-music://`** links always work: `kapple-music://song/<id>`, `kapple-music://album/<id>`, `kapple-music://playlist/<id>`, `kapple-music://play/<s|a|p|r>/<id>`, `kapple-music://open/<s|a|p|r>/<id>` (add `?sf=us` for a storefront), or `kapple-music://music.apple.com/...` with any Apple Music path.
- **Apple Music URLs** (`https://music.apple.com/...` on any Apple Music host, including legacy `itunes.apple.com` links and `?i=` song links) play when they point at a song, album, playlist, artist or music video, and open in the app for any other page (browse, radio, search, curators, library, stations).
- **Apple's own schemes** are the ones the Apple Music app registers (full list below). **Kapple Music claims none of them until you turn them on in Settings → Links**, one by one, because claiming a scheme takes it away from whatever handles it now. `daap://` (shared iTunes libraries) and `itpc://` (podcast subscriptions) cannot be played in a web client, so Kapple Music shows a notice for them.

<details open>
<summary>Apple Music URI schemes Settings → Links can claim</summary>

`music://` `musics://` `itms://` `itmss://` `itunes://` `itals://` `italss://` `itvls://` `itvlss://` `itsradio://` `itunesradio://` `daap://` `itpc://`

</details>

A plain `https://music.apple.com` link clicked in another app opens in your browser: operating systems do not let an app claim links for another company's website. To get from the browser into Kapple Music, turn on `music://` and click **Open in Music** on the website, or use a URL-redirect browser extension that rewrites `music.apple.com` to `kapple-music://music.apple.com`.

## Login

Two sign-ins are needed on Linux.

### 1. Apple Music web session

Sign in on first launch the same way you would at music.apple.com. This covers AAC playback, the catalog, and your library.

<div align="center">
  <img src="assets/screenshots/electron_login.png" alt="Apple Music web login" width="600"/>
</div>

### 2. Lossless account activation (lossless, hi-res)

This authenticates the FairPlay DRM layer. Without it, playback seamlessly uses AAC 256 kbps.

<div align="center">
  <img src="assets/screenshots/engine_login.png" alt="Apple Account sign-in sheet" width="49%"/>
  <img src="assets/screenshots/Account_logged_in.png" alt="FairPlay active and valid" width="49%"/>
</div>

1. Click the **Settings** cog wheel in the top-right corner.
2. In the **Apple Account** section, click **Enable Lossless…**.
3. Sign in with your **Apple ID email address** (e.g. `user@gmail.com` or `user@icloud.com`) or your phone number with country code (e.g. `+911234567890`).
   > [!TIP]
   > Phone numbers must include the international country code (e.g. `+91` for India). If you are unsure, use the primary email address linked to your Apple Account.
4. Enter your password, check **Remember password on this computer**, and click **Sign In**.
5. Enter the six-digit verification code (2FA) displayed on your Apple devices when prompted.

Under **Engine Status** in Settings, FairPlay will show **ready** (green) and Session will show **valid** (green).

## Dev

The bundled FFmpeg prebuilts are stored with [Git LFS](https://git-lfs.com), so install it before cloning. `scripts/build-ffmpeg.sh` writes `third_party/ffmpeg` on x86_64 and `third_party/ffmpeg-arm64` on aarch64/arm64; both prebuilt directories are committed in LFS. The arm64 FFmpeg prebuilt is portable (built on Ubuntu 22.04, glibc 2.35), but stock Debian/Ubuntu VLC plugins link an older FFmpeg soname, so `scripts/bundle-vlc.sh` may still require the matching VLC FFmpeg build described under [Build on arm64 (source)](#build-on-arm64-source). To rebuild the prebuilt anyway, `FFMPEG_NATIVE=1` links the host glibc (fine for a local build on a rolling distro); for glibc 2.35-compatible output run `FFMPEG_NATIVE=1 scripts/build-ffmpeg.sh` inside an Ubuntu 22.04 arm64 container. Without `FFMPEG_NATIVE=1`, the script requires Flatpak `org.freedesktop.Sdk//25.08` (glibc 2.42) and is not portable to 22.04.

```bash
git lfs install
git clone https://github.com/Kapy2003/Kapple_Music
cd Kapple_Music
```

### Quick start (Makefile)

```bash
make fairplay    # Download & verify Apple FairPlay libraries (for ALAC lossless)
make dev         # Install dependencies, build bundles & engine, and launch the app
```

### Manual development setup

**Dependencies:**

```bash
# Arch
sudo pacman -S vlc nodejs npm go

# Ubuntu/Debian
sudo apt install vlc nodejs npm build-essential
```

**Fetch Apple's FairPlay libraries:**

```bash
make -C drm android-stubs
sh scripts/fetch-fairplay-libs.sh
```

**Launch local development instance:**

```bash
cd electron
bash build.sh
```

`build.sh` automatically installs npm dependencies if missing, bundles renderer scripts via esbuild, builds the Go engine and C DRM client, bundles VLC libs into `dist/resources/vlc`, and launches Electron.

**Rebuilding individual components:**

```bash
# Renderer bundles (engine-playback, smart-cache, engine-sse, vision-glass)
node electron/build-renderer.mjs

# Go playback engine
bash scripts/build-engine.sh electron/dist/resources -ldflags="-w -s" -trimpath

# Run test suites
node --test electron/test/*.test.mjs
```

## Build

### Quick build

```bash
make build                  # Builds DRM library, Go engine, and AppImage → electron/dist/*.AppImage (x86_64)
scripts/build-installer.sh  # Self-extracting .run installer → dist/kapple-music.run (x86_64 and arm64)
```

### Cleaning

```bash
make clean                  # Remove compiler objects and intermediate staging files
scripts/clean.sh --dist     # Also remove packaged output (dist/, AppImage, linux-unpacked, linux-arm64-unpacked)
scripts/clean.sh --all      # Also remove built libdrm_client.so and electron/dist
scripts/clean.sh --dry-run  # Preview files that would be removed without deleting
```

Your Apple session credentials (`drm/files`) are never touched by clean scripts.

## Build on arm64 (source)

Published downloads are x86_64. On Linux arm64 (aarch64) with glibc ≥ 2.38, build the `.run` installer from source (the committed arm64 libhybris/q loader binaries require glibc 2.38):

**Prerequisites:**

```bash
sudo apt install build-essential clang git-lfs zstd patchelf xxd curl \
  libcurl4-openssl-dev libssl-dev vlc libvlc-dev dpkg-dev zlib1g-dev
```

- Go 1.26+ matching `engine/go.mod` — Debian/Ubuntu apt Go may be older, so install from [go.dev](https://go.dev/dl/).
- Node.js 22+ with npm (Node 22 LTS matches CI).
- `dpkg-dev` and `zlib1g-dev` build FFmpeg matching your system VLC's plugins (needed on stock Debian/Ubuntu; skip on rolling distros whose VLC already uses FFmpeg 9).
- `xxd` (from `vim-common` on older releases) and `curl` (or `wget`) are required by the DRM build and the FairPlay installer script.

On Debian/Ubuntu arm64, multiarch VLC paths live under `/usr/lib/aarch64-linux-gnu`; `scripts/bundle-vlc.sh` and
`scripts/build-vlc-ffmpeg.sh` auto-detect the multiarch directory. `KAPPLE_VLC_LIBDIR`, `KAPPLE_VLC_PLUGINS` and
`KAPPLE_VLC_FFMPEG_LIBDIR` override them.

**Clone and fetch LFS:**

```bash
git lfs install
git clone https://github.com/Kapy2003/Kapple_Music
cd Kapple_Music
git lfs pull
```

The committed arm64 prebuilt is `third_party/ffmpeg-arm64` (FFmpeg 9.0.2, Ubuntu 22.04, glibc 2.35). It is portable, but stock Debian/Ubuntu VLC plugins link an older FFmpeg soname, so a normal source build still needs matching VLC FFmpeg unless `bundle-vlc.sh` accepts the bundled `.so.63`.

**Matching VLC FFmpeg (required on stock Debian/Ubuntu; skip only if `bundle-vlc.sh` accepts the bundled `.so.63`):**

The packaged FFmpeg is FFmpeg 9 (`libavcodec.so.63`). Stock Ubuntu/Debian VLC plugins link a different FFmpeg soname
(for example `.so.58` on 22.04, `.so.60` on 24.04, `.so.62` on 26.04), so `scripts/bundle-vlc.sh` rejects normal source
builds until matching libraries are built. Enable `deb-src`, then build libraries matching your VLC and point the bundler at them:

```bash
sudo apt update && sudo apt install dpkg-dev zlib1g-dev
KAPPLE_VLC_PLUGINS=/usr/lib/aarch64-linux-gnu/vlc/plugins \
  scripts/build-vlc-ffmpeg.sh "$PWD/.vlc-ffmpeg"
export KAPPLE_VLC_FFMPEG_LIBDIR="$PWD/.vlc-ffmpeg"
```

`scripts/bundle-vlc.sh` rejects bundled libraries needing more than glibc 2.38 by default (`KAPPLE_MAX_GLIBC`). This is a
rejection ceiling, not a portability guarantee: for a glibc 2.35 release target build on Ubuntu 22.04 (as the release
workflow does) or set `KAPPLE_MAX_GLIBC=2.35`. For a local-only build on a newer distro (for example Ubuntu 26.04), lift it with:

```bash
export KAPPLE_MAX_GLIBC=$(getconf GNU_LIBC_VERSION | awk '{print $2}')
```

After changing the FFmpeg libraries, regenerate a cached VLC bundle with `scripts/bundle-vlc.sh --force` (or remove `electron/dist/resources/vlc`).

**Build and install:**

```bash
cd electron && npm ci && cd ..
CXX=clang++ scripts/build-installer.sh
./dist/kapple-music.run          # add --force to overwrite an existing install
```

arm64 builds produce the `.run` installer; AppImage repacking remains x86_64.

## Project structure

<details open>
<summary>Directory tree</summary>

```
Kapple_Music/
├── electron/                  Desktop shell
│   ├── main.mjs               Main process: window, IPC, MPRIS2, tray, themes, prefs,
│   │                          Discord / Last.fm / ListenBrainz, engine lifecycle
│   ├── preload.cjs            kappleBridge: IPC surface exposed to music.apple.com
│   ├── auth-preload.cjs       Preload script for Apple ID login modal sheet
│   ├── miniplayer.html        Mini player window (with miniplayer-preload.cjs)
│   ├── offline.html           Offline fallback page
│   ├── build-renderer.mjs     Bundles renderer scripts with esbuild
│   ├── build.sh               Dev startup script
│   ├── src/                   Renderer code injected into the Apple Music web player
│   │   ├── engine-playback.js Playback, queue, settings panel, theming, MSE and MV pipelines
│   │   ├── engine/            ES modules bundled into engine-playback.js
│   │   │                      (handoff rules, catalog helpers, album palette, MP4 parser)
│   │   ├── engine-sse.js      Server-sent-events client for engine state
│   │   ├── smart-cache.js     Reports what you are looking at so the engine can pre-warm it
│   │   └── vision-glass.js    Glass UI and CSS overrides
│   ├── *-bundle.js            Generated by build-renderer.mjs (do not edit)
│   └── test/                  node --test suites for renderer and main process
├── engine/                    Go HTTP engine (127.0.0.1:20025, TLS)
│   ├── cmd/                   Server, routes and handlers (playback, VLC, cache, export, library)
│   ├── core/
│   │   ├── apple/             Apple Music provider (catalog → HLS → sessions)
│   │   ├── playback/          Session lifecycle and stream coordination
│   │   ├── pipeline/          Source / stage types for the media pipeline
│   │   ├── fairplay/          CBCS ALAC decryption and license pool
│   │   ├── drm/               DRM manager and in-process native backend (cgo)
│   │   ├── hls/               Playlist parsing
│   │   ├── vlc/               In-process libvlc for lossless playback
│   │   ├── diskcache/         Disk cache with LRU eviction
│   │   ├── prefetch/          Background pre-warm scheduler
│   │   ├── export/            Track and music-video export
│   │   ├── library/           Encrypted local library cache
│   │   └── archtest/          Import-boundary tests
│   ├── internal/              Internal engine helpers
│   └── utils/                 aacstream, alacstream, ampapi, lyrics, mvlabel, config
├── drm/                       DRM library (libdrm_client.so)
│   ├── drm_linux.c            Session lifecycle and account files
│   ├── drm_hybris.c           Loads Apple's Android FairPlay libraries through libhybris
│   ├── embedded_loader.c      In-memory ELF / SO loader for Android stubs
│   ├── native/                Vendored wrapper: FairPlay login, lease, key contexts, decrypt
│   ├── stubs/                 Stand-ins for Android libraries Apple's code links but never calls
│   ├── fairplay-libs.lock     Pinned sources + SHA-256 of Apple's x86_64 libraries (fetched, never shipped)
│   ├── fairplay-libs-arm64.lock  Pinned sources + SHA-256 of Apple's arm64-v8a libraries (fetched, never shipped)
│   ├── hybris-linker/         x86_64 loader libraries (libhybris-core.so, q.so)
│   ├── arm64/                 aarch64 loader libraries (libhybris-core.so, hybris-linker/q.so)
│   └── files/                 Your Apple session (never packaged or committed)
├── third_party/               Prebuilt minimal FFmpeg (LGPL, Git LFS): ffmpeg/ (x86_64), ffmpeg-arm64/ (arm64)
├── scripts/                   build-installer.sh, build-engine.sh, build-renderer.sh,
│                              bundle-vlc.sh, build-ffmpeg.sh (writes ffmpeg/ or ffmpeg-arm64/ by host arch), build-vlc-ffmpeg.sh, clean.sh,
│                              check-glibc.sh, repack-appimage.sh, fetch-fairplay-libs.sh, lint.sh
├── verification/              API schema, QA console, benchmark and test harnesses
├── assets/                    Screenshots and tray icon
├── kapple-music-custom.example.css     Template for the Custom CSS theme
├── CHANGELOG.md
├── Makefile                   Root Makefile: make fairplay, make dev, make build, make clean
└── LICENSE
```

</details>

How the pieces fit: the Electron app loads music.apple.com and injects the renderer bundles. The renderer asks the engine for a session per track. The engine fetches the stream and either serves AAC to a MediaSource in the page, or decrypts the lossless stream fragment by fragment through Apple's FairPlay code (loaded by the DRM library) and plays it through libvlc inside the engine.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for what changed in each release.

## Community

Questions, bug reports, feature requests and polls live on the [Kapple Music Discord server](https://discord.gg/Chilling_Room/Tvf8UmyMJF).

## References

<details open>
<summary>libraries and projects Kapple Music builds on</summary>

**Inspiration & Acknowledgments**
- [Adam-desktop](https://github.com/silentone12725/Adam-desktop) by SilentOne (`Copyright (c) 2026 SilentOne`, MIT License) — original inspiration and shared MIT-licensed components

**Runtime**
- [Electron](https://electronjs.org) — desktop shell
- [libvlc](https://www.videolan.org/vlc/libvlc.html) — lossless audio playback, bundled as an audio-only subset
- [FFmpeg](https://ffmpeg.org) — a minimal LGPL build (9.0.2, [source](https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz)) is bundled for music-video remuxing and export, and supplies the codec libraries VLC loads
- [OpenSSL](https://www.openssl.org) and [libcurl](https://curl.se) — AES decryption and HTTP in the DRM client library
- [MusicKit JS](https://developer.apple.com/documentation/musickitjs) — Apple's web playback SDK, loaded from music.apple.com

**Go engine**
- [musickit-sdk-linux](https://github.com/Kapy2003/musickit-sdk-linux) — the engine as a standalone SDK: a local HTTP API for Apple Music playback, FairPlay DRM, lossless audio, lyrics and downloads
- [mp4ff](https://github.com/Eyevinn/mp4ff) (via the itouakirai fork) and [go-mp4tag](https://github.com/zhaarey/go-mp4tag) — MP4 parsing and tagging
- [grafov/m3u8](https://github.com/grafov/m3u8) — HLS playlists
- [modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite) — the encrypted library cache

**Electron app**
- [mpris-service](https://github.com/dbkr/mpris-service) — MPRIS2 over D-Bus
- [esbuild](https://esbuild.github.io) — renderer bundles
- [electron-builder](https://www.electron.build) — AppImage and package layout
- [Last.fm](https://www.last.fm/api) and [ListenBrainz](https://listenbrainz.readthedocs.io) — scrobbling APIs

</details>
