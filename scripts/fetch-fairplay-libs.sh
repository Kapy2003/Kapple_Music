#!/bin/sh
# Download Apple's Android FairPlay libraries that Kapple Music needs for lossless (ALAC)
# playback. They cannot ship with Kapple Music, so they are fetched from the sources pinned
# in fairplay-libs.lock and each file is checked against its SHA-256 before use.
#
# Usage: fetch-fairplay-libs.sh [--dest DIR] [--lock FILE] [--stubs DIR] [--quiet]
#
#   --dest   where the libraries go (default: Kapple Music's config dir,
#            ${XDG_CONFIG_HOME:-~/.config}/kapple-music/drm/rootfs/system/lib64)
#   --lock   the pinned source/checksum list (default: next to this script)
#   --stubs  directory holding our libandroid/libOpenSLES/libdl stubs
#            (default: android-stubs next to this script)
#
# Exit status: 0 when every library is in place and verified, 1 otherwise.
# Safe to re-run: files that already match their checksum are not downloaded again,
# and concurrent runs do not clash (each writes to its own temporary files).
set -u

here=$(cd "$(dirname "$0")" && pwd)
DEST="${XDG_CONFIG_HOME:-$HOME/.config}/kapple-music/drm/rootfs/system/lib64"
LOCK="$here/../drm/fairplay-libs.lock"
[ -f "$LOCK" ] || LOCK="$here/fairplay-libs.lock"
STUBS="$here/../drm/stubs/out"
[ -d "$STUBS" ] || STUBS="$here/android-stubs"
QUIET=0
MAX_BYTES=67108864 # 64 MiB; the largest library is ~14 MiB
ATTEMPTS=3         # tries per source when a connection drops (see fetch_once)

while [ $# -gt 0 ]; do
    case "$1" in
        --dest)  DEST="$2"; shift 2 ;;
        --lock)  LOCK="$2"; shift 2 ;;
        --stubs) STUBS="$2"; shift 2 ;;
        --quiet) QUIET=1; shift ;;
        -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "fetch-fairplay-libs: unknown option $1" >&2; exit 2 ;;
    esac
done

say() { [ "$QUIET" = 1 ] || echo "$@"; }
err() { echo "fetch-fairplay-libs: $*" >&2; }

[ -r "$LOCK" ] || { err "lock file $LOCK not found"; exit 1; }

if command -v sha256sum >/dev/null 2>&1; then
    sha256() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
    sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
    err "need sha256sum or shasum to verify downloads"; exit 1
fi

# curl's own --retry covers timeouts and HTTP 408/429/5xx but not a connection dropped mid-way,
# so fetch_once returns 75 for those (curl 18/35/52/55/56: reset, TLS failure, empty or partial
# reply; wget 4) and fetch retries them with a growing pause. Anything else, such as a 404, no DNS
# or a refused connection (offline), fails at once and the next source is tried.
if command -v curl >/dev/null 2>&1; then
    fetch_once() {
        curl --proto '=https' --tlsv1.2 -fsSL --retry 3 --connect-timeout 20 --max-time 600 \
             --max-filesize "$MAX_BYTES" -o "$2" "$1"
        rc=$?
        case $rc in 18|35|52|55|56) return 75 ;; esac
        return $rc
    }
elif command -v wget >/dev/null 2>&1; then
    fetch_once() {
        wget -q --https-only --tries=3 --timeout=60 -O "$2" "$1"
        rc=$?
        [ "$rc" = 4 ] && return 75
        [ "$rc" = 0 ] && [ "$(wc -c < "$2")" -le "$MAX_BYTES" ]
    }
else
    err "need curl or wget to download the libraries"; exit 1
fi

fetch() {
    try=1; pause=2
    while :; do
        fetch_once "$1" "$2"
        rc=$?
        [ "$rc" = 75 ] && [ "$try" -lt "$ATTEMPTS" ] || return $rc
        err "${1##*/}: connection failed, retrying in ${pause}s"
        sleep "$pause"
        try=$((try + 1)); pause=$((pause * 2))
    done
}

mkdir -p "$DEST" || { err "cannot create $DEST"; exit 1; }
# Temporary files carry this run's PID so concurrent runs never write the same file;
# only verified files are moved into place, and mv within one directory is atomic.
trap 'rm -f "$DEST"/.*."$$".part' EXIT
trap 'exit 1' HUP INT TERM

sources=$(sed -n 's/^source[[:space:]]\{1,\}//p' "$LOCK")
[ -n "$sources" ] || { err "no sources in $LOCK"; exit 1; }

total=0; fetched=0; failed=""
# Entries are "<sha256>  <filename>"; comments and source lines are skipped.
entries=$(grep -E '^[0-9a-f]{64}[[:space:]]+[A-Za-z0-9._+-]+\.so$' "$LOCK")
[ -n "$entries" ] || { err "no library entries in $LOCK"; exit 1; }

old_ifs=$IFS
IFS='
'
for line in $entries; do
    IFS=$old_ifs
    want=${line%% *}
    name=${line##* }
    total=$((total + 1))
    target="$DEST/$name"
    if [ -f "$target" ] && [ "$(sha256 "$target")" = "$want" ]; then
        continue
    fi
    part="$DEST/.$name.$$.part"
    ok=0
    for src in $sources; do
        rm -f "$part"
        if fetch "$src/$name" "$part" && [ "$(sha256 "$part")" = "$want" ]; then
            chmod 644 "$part" && mv -f "$part" "$target" && ok=1 && break
        fi
        err "$name from $src failed or did not match its checksum"
    done
    rm -f "$part"
    if [ "$ok" = 1 ]; then
        fetched=$((fetched + 1)); say "  $name"
    else
        failed="$failed $name"
    fi
    IFS='
'
done
IFS=$old_ifs

build_stub() {
    stub_name="$1"
    map_flag=""
    if [ "$stub_name" = "libdl.so" ]; then
        printf "LIBC { };\n" > "$DEST/.libdl.map.$$.part"
        map_flag="-Wl,--version-script=$DEST/.libdl.map.$$.part"
    fi
    for compiler in cc gcc clang; do
        if command -v "$compiler" >/dev/null 2>&1; then
            echo "char aml_empty_stub;" | "$compiler" -shared -fPIC -nostdlib -O2 -Wl,--hash-style=both -Wl,-soname,"$stub_name" $map_flag -x c - -o "$DEST/.$stub_name.$$.part" 2>/dev/null &&
                chmod 644 "$DEST/.$stub_name.$$.part" && mv -f "$DEST/.$stub_name.$$.part" "$DEST/$stub_name" && break
        fi
    done
    rm -f "$DEST/.libdl.map.$$.part" "$DEST/.$stub_name.$$.part"
}

for stub in libandroid.so libOpenSLES.so libdl.so; do
    if [ -f "$STUBS/$stub" ]; then
        cp -f "$STUBS/$stub" "$DEST/.$stub.$$.part" && chmod 644 "$DEST/.$stub.$$.part" &&
            mv -f "$DEST/.$stub.$$.part" "$DEST/$stub"
    elif [ ! -f "$DEST/$stub" ]; then
        build_stub "$stub"
        if [ ! -f "$DEST/$stub" ]; then
            failed="$failed $stub"
            err "stub $stub not found in $STUBS and could not compile"
        fi
    fi
done

if [ -n "$failed" ]; then
    err "missing:$failed — lossless playback stays off until this succeeds (re-run this script)"
    exit 1
fi
say "FairPlay libraries ready in $DEST ($fetched of $total downloaded, the rest already current)"
exit 0
