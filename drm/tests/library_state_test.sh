#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
wrap=
for name in drm_init_internal start_recovery_thread offline_available drm_init_ctx \
    get_account_storefront_id get_dev_token get_guid get_music_user_token write_storefront_id write_music_token save_account_tokens; do
    wrap="$wrap -Wl,--wrap=$name"
done
${CC:-cc} -D_GNU_SOURCE -DDRM_LIB_BUILD -DMyRelease -include sys/time.h -std=gnu11 \
    -fvisibility=hidden -ffunction-sections -fdata-sections -Inative -Wl,--gc-sections $wrap \
    tests/library_state_test.c native/drm_lib.c native/main.c -pthread -o "$tmp/test"
"$tmp/test" "$tmp"
