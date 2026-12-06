#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
wrap=
for name in drm_init_internal start_recovery_thread offline_available drm_init_ctx authenticate_account \
    get_account_storefront_id get_dev_token get_guid get_music_user_token mkstemp rename; do
    wrap="$wrap -Wl,--wrap=$name"
done
${CC:-cc} -std=gnu11 -ffunction-sections -fdata-sections -c drm_linux.c -o "$tmp/drm_linux.o"
${CC:-cc} -D_GNU_SOURCE -DDRM_LIB_BUILD -DMyRelease -include sys/time.h -std=gnu11 \
    -ffunction-sections -fdata-sections -Inative -Wl,--gc-sections $wrap \
    tests/session_reuse_test.c native/drm_lib.c native/main.c "$tmp/drm_linux.o" -pthread -o "$tmp/test"
"$tmp/test" "$tmp"
