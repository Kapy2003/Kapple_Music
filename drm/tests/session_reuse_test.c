#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define IMPORT_H_NO_DATA_DEFS
#include "import.h"
#include "drm_lib.h"
#include "session_files.h"
#include "../drm_types.h"

int drm_init(const struct drm_config *config);
void drm_shutdown(void);
char *drm_get_account(void);

extern char *amUsername;
extern char *g_storefront_id;
extern char *g_dev_token;
extern char *g_music_token;

uint8_t endLeaseCallback[32];
uint8_t pbErrCallback[32];

static const char *base_dir;
static const char *apple_account;
static int token_service_up = 1;
static int music_service_up = 1;
static int interactive_result = 6;
static int silent_result = DRM_INIT_OK;
static int interactive_calls;
static int silent_calls;
static const char *failed_stage;
static const char *failed_rename;

void __wrap_drm_init_internal(void) {}
void hybris_init_callbacks(void) {}
void __wrap_start_recovery_thread(void) {}
int hybris_init_libs(const char *path) { (void)path; return 0; }
int __wrap_offline_available(void) { return 0; }
struct shared_ptr __wrap_drm_init_ctx(void)
{ return (struct shared_ptr){.obj = &interactive_calls}; }

void _ZN22SVPlaybackLeaseManagerC2ERKNSt6__ndk18functionIFvRKiEEERKNS1_IFvRKNS0_10shared_ptrIN17storeservicescore19StoreErrorConditionEEEEEE(
    void *mgr, void *end, void *error) { (void)mgr; (void)end; (void)error; }
void _ZN22SVPlaybackLeaseManager25refreshLeaseAutomaticallyERKb(void *mgr, uint8_t *enable)
{ (void)mgr; (void)enable; }
void _ZN22SVPlaybackLeaseManager12requestLeaseERKb(void *mgr, uint8_t *enable)
{ (void)mgr; (void)enable; }
void *_ZN21SVFootHillSessionCtrl8instanceEv(void) { return NULL; }

int __real_authenticate_account(struct shared_ptr ctx);
int __wrap_authenticate_account(struct shared_ptr ctx)
{
    if (amUsername) return __real_authenticate_account(ctx);
    silent_calls++;
    return silent_result;
}

static struct shared_ptr response = {.obj = &interactive_result};

void _ZNSt6__ndk110shared_ptrIN17storeservicescore16AuthenticateFlowEE11make_sharedIJRNS0_INS1_14RequestContextEEEEEES3_DpOT_(
    struct shared_ptr *flow, struct shared_ptr *ctx) { *flow = *ctx; }
void _ZN17storeservicescore16AuthenticateFlow3runEv(void *flow)
{
    (void)flow;
    assert(amUsername);
    interactive_calls++;
    if (interactive_result == 6) {
        if (strcmp(amUsername, "first") == 0)
            apple_account = "first";
        else if (strcmp(amUsername, "first_alt") == 0)
            apple_account = "first_alt";
        else
            apple_account = "second";
    }
}
struct shared_ptr *_ZNK17storeservicescore16AuthenticateFlow8responseEv(void *flow)
{ (void)flow; return &response; }
int _ZNK17storeservicescore20AuthenticateResponse12responseTypeEv(void *obj)
{ return *(int *)obj; }
union std_string *_ZNK17storeservicescore20AuthenticateResponse15customerMessageEv(void *obj)
{ (void)obj; static union std_string empty; return &empty; }
struct shared_ptr *_ZNK17storeservicescore20AuthenticateResponse5errorEv(void *obj)
{ (void)obj; return NULL; }
struct native_error_code *_ZNK17storeservicescore19StoreErrorCondition9errorCodeEv(void *obj)
{ (void)obj; abort(); }
const char *_ZNK17storeservicescore19StoreErrorCondition4whatEv(void *obj)
{ (void)obj; abort(); }

char *__wrap_get_account_storefront_id(struct shared_ptr ctx)
{
    (void)ctx;
    int is_us = strcmp(apple_account, "first") == 0 || strcmp(apple_account, "first_alt") == 0;
    return strdup(is_us ? "US" : "IN");
}
char *__wrap_get_dev_token(struct shared_ptr ctx)
{ (void)ctx; return token_service_up ? strdup("developer") : NULL; }
char *__wrap_get_guid(void) { return strdup("guid"); }
char *__wrap_get_music_user_token(char *guid, char *dev, struct shared_ptr ctx)
{
    (void)guid; (void)dev; (void)ctx;
    return music_service_up ? strdup(apple_account) : NULL;
}

int __real_mkstemp(char *path);
int __wrap_mkstemp(char *path)
{
    if (failed_stage && strstr(path, failed_stage)) {
        errno = ENOSPC;
        return -1;
    }
    return __real_mkstemp(path);
}

int __real_rename(const char *src, const char *dest);
int __wrap_rename(const char *src, const char *dest)
{
    if (failed_rename && strcmp(strrchr(dest, '/') + 1, failed_rename) == 0) {
        errno = EIO;
        return -1;
    }
    return __real_rename(src, dest);
}

static void expect_file(const char *file, const char *value)
{
    char path[1024], buf[64];
    assert(session_file_path(path, sizeof(path), base_dir, file) == 0);
    FILE *fp = fopen(path, "r");
    assert(fp && fgets(buf, sizeof(buf), fp) && fclose(fp) == 0);
    assert(strcmp(buf, value) == 0);
}

static void expect_account(const char *token)
{
    char *json = drm_get_account();
    if (token)
        assert(json && strstr(json, token));
    else
        assert(!json);
    free(json);
}

static void remove_marker(void)
{
    char path[1024];
    assert(session_file_path(path, sizeof(path), base_dir, DRM_SESSION_MARKER) == 0);
    assert(remove(path) == 0);
}

int main(int argc, char **argv)
{
    assert(argc == 2);
    base_dir = argv[1];
    struct drm_config config = {.base_directory = base_dir};
    assert(drm_init(&config) == 0);
    drm_lib_config_t use = {.base_dir = base_dir};
    drm_lib_config_t first = {.base_dir = base_dir, .username = "first", .password = "fixture"};

    /* Credentials were accepted before the developer token call failed. */
    token_service_up = 0;
    assert(drm_lib_init(&first) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(interactive_calls == 1 && silent_calls == 0);
    assert(read_session_marker(base_dir) == SESSION_MARKER_PENDING);
    expect_account(NULL);

    /* Retrying while pending never falls back when no ready cache exists. */
    assert(drm_lib_init(&use) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(silent_calls == 0 && read_session_marker(base_dir) == SESSION_MARKER_PENDING);

    token_service_up = 1;
    assert(drm_lib_init(&use) == DRM_INIT_OK);
    expect_file("MUSIC_TOKEN", "first");
    expect_file("STOREFRONT_ID", "US");
    expect_account(NULL);
    assert(set_session_marker(base_dir, "1") == 0);
    expect_account("first");

    /* A developer token outage on a ready same-account session uses the cached
     * MUSIC_TOKEN without renewing or rejecting the account. */
    token_service_up = 0;
    assert(drm_lib_init(&use) == DRM_INIT_OK);
    assert(silent_calls == 0 && read_session_marker(base_dir) == SESSION_MARKER_READY);
    assert(g_dev_token == NULL && g_music_token && strcmp(g_music_token, "first") == 0);
    expect_file("MUSIC_TOKEN", "first");
    expect_account("first");

    /* Without a ready marker (absent or pending), a dev-token outage must not
     * fall back to the stored MUSIC_TOKEN. */
    remove_marker();
    assert(drm_lib_init(&use) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(silent_calls == 0 && read_session_marker(base_dir) == SESSION_MARKER_ABSENT);

    assert(set_session_marker(base_dir, DRM_SESSION_PENDING) == 0);
    assert(drm_lib_init(&use) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(silent_calls == 0 && read_session_marker(base_dir) == SESSION_MARKER_PENDING);
    assert(set_session_marker(base_dir, "1") == 0);
    token_service_up = 1;

    /* A createMusicToken outage on a ready session whose native account is
     * still healthy falls back to the cached MUSIC_TOKEN. */
    music_service_up = 0;
    silent_result = DRM_INIT_OK;
    assert(drm_lib_init(&use) == DRM_INIT_OK);
    assert(silent_calls == 1 && read_session_marker(base_dir) == SESSION_MARKER_READY);
    assert(g_dev_token && strcmp(g_dev_token, "developer") == 0);
    assert(g_music_token && strcmp(g_music_token, "first") == 0);
    expect_file("MUSIC_TOKEN", "first");
    expect_account("first");

    /* A createMusicToken outage with an absent or pending marker never falls back. */
    remove_marker();
    assert(drm_lib_init(&use) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(silent_calls == 2 && read_session_marker(base_dir) == SESSION_MARKER_ABSENT);

    assert(set_session_marker(base_dir, DRM_SESSION_PENDING) == 0);
    assert(drm_lib_init(&use) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(silent_calls == 3 && read_session_marker(base_dir) == SESSION_MARKER_PENDING);
    assert(set_session_marker(base_dir, "1") == 0);

    /* Confirmed cancellation and rejection still bypass the cached token. */
    silent_result = DRM_INIT_CANCELLED;
    assert(drm_lib_init(&use) == DRM_INIT_CANCELLED);
    assert(silent_calls == 4 && read_session_marker(base_dir) == SESSION_MARKER_READY);
    silent_result = DRM_INIT_INVALID_ACCOUNT;
    assert(drm_lib_init(&use) == DRM_INIT_INVALID_ACCOUNT);
    assert(silent_calls == 5 && read_session_marker(base_dir) == SESSION_MARKER_INVALID);
    expect_file("MUSIC_TOKEN", "first");
    expect_account(NULL);

    /* An invalid marker blocks dev-token fallback too. */
    token_service_up = 0;
    assert(drm_lib_init(&use) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(silent_calls == 5 && read_session_marker(base_dir) == SESSION_MARKER_INVALID);
    token_service_up = 1;

    music_service_up = 1;
    assert(drm_lib_init(&first) == DRM_INIT_OK);
    assert(set_session_marker(base_dir, "1") == 0);
    interactive_result = 0;
    assert(drm_lib_login("second", "fixture") == DRM_INIT_FAILED);
    expect_account("first");

    /* Switching accounts (even within the same storefront) suppresses old files
     * and blocks cached-token fallback throughout both token outages. */
    interactive_result = 6;
    token_service_up = 0;
    assert(drm_lib_login("first_alt", "fixture") == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(read_session_marker(base_dir) == SESSION_MARKER_PENDING);
    expect_file("MUSIC_TOKEN", "first");
    expect_account(NULL);
    assert(drm_lib_login(NULL, NULL) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(read_session_marker(base_dir) == SESSION_MARKER_PENDING);

    token_service_up = 1;
    music_service_up = 0;
    silent_result = DRM_INIT_OK;
    assert(drm_lib_login(NULL, NULL) == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(read_session_marker(base_dir) == SESSION_MARKER_PENDING);
    expect_account(NULL);
    music_service_up = 1;

    /* Restore a ready "first" session, then switch to "second" under an outage. */
    assert(drm_lib_init(&first) == DRM_INIT_OK);
    assert(set_session_marker(base_dir, "1") == 0);
    token_service_up = 0;
    assert(drm_lib_login("second", "fixture") == DRM_INIT_TOKEN_UNAVAILABLE);
    assert(read_session_marker(base_dir) == SESSION_MARKER_PENDING);
    expect_file("MUSIC_TOKEN", "first");
    expect_account(NULL);
    token_service_up = 1;

    failed_stage = "/MUSIC_TOKEN.";
    assert(drm_lib_login(NULL, NULL) == DRM_INIT_PERSISTENCE);
    expect_file("MUSIC_TOKEN", "first");
    expect_file("STOREFRONT_ID", "US");
    expect_account(NULL);
    failed_stage = NULL;

    failed_rename = "MUSIC_TOKEN";
    assert(drm_lib_login(NULL, NULL) == DRM_INIT_PERSISTENCE);
    expect_file("MUSIC_TOKEN", "first");
    expect_account(NULL);
    failed_rename = NULL;

    assert(drm_lib_login(NULL, NULL) == DRM_INIT_OK);
    assert(read_session_marker(base_dir) == SESSION_MARKER_PENDING);
    expect_file("MUSIC_TOKEN", "second");
    expect_file("STOREFRONT_ID", "IN");
    assert(set_session_marker(base_dir, "1") == 0);
    expect_account("second");

    drm_shutdown();
    puts("native session reuse test passed");
}
