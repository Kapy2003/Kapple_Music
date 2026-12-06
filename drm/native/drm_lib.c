/*
 * drm_lib.c — in-process C API implementation.
 *
 * Built with -DDRM_LIB_BUILD alongside main.c (which guards int main() with
 * #ifndef DRM_LIB_BUILD).  The result is libdrm-native.so, loaded by the Go
 * engine via CGO instead of forking drm-native as a subprocess.
 */

#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>

#define IMPORT_H_NO_DATA_DEFS
#include "import.h"
#include "drm_lib.h"
#include "cmdline.h"
#include "session_files.h"

#ifdef _WIN32
static int drm_windows_setenv(const char *name, const char *value, int overwrite)
{
    if (!overwrite && getenv(name) != NULL) return 0;
    return _putenv_s(name, value != NULL ? value : "");
}
#define setenv drm_windows_setenv
#endif

/* ── Externs from hybris_stubs.c ────────────────────────────────────────────*/

extern uint8_t endLeaseCallback[32];
extern uint8_t pbErrCallback[32];

/* ── Forward declarations for functions in main.c ──────────────────────────*/

/* init helpers (defined in main.c, de-staticized) */
extern void              drm_init_internal(void);
extern struct shared_ptr drm_init_ctx(void);

/* globals in main.c (de-staticized) */
extern struct shared_ptr apInf;
extern uint8_t           leaseMgr[16];
extern struct shared_ptr reqCtx;
extern struct gengetopt_args_info args_info;
extern char             *amUsername, *amPassword;
extern size_t            amPasswordLen;
extern int               decryptCount;
extern int               offlineFlag;
extern char             *device_infos[9];
extern void             *FHinstance;
extern void             *preshareCtx;
extern struct shared_ptr g_itun_decryptor;
extern unsigned long     g_itun_adam_id;
extern pthread_mutex_t   g_itun_mutex;

extern drm_auth_cb_t  g_drm_auth_cb;
extern void          *g_drm_auth_ud;
extern drm_state_cb_t g_drm_state_cb;
extern void          *g_drm_state_ud;

/* init/codec helpers in main.c / hybris_stubs.c */
extern void hybris_init_callbacks(void);
extern void start_recovery_thread(void);
extern int hybris_init_libs(const char *lib64_path);
#ifdef _WIN32
extern void hybris_guest_fs_enter(void);
extern void hybris_guest_fs_leave(void);
#endif

/* account helpers */
extern char *get_account_storefront_id(struct shared_ptr reqCtx);
extern char *get_dev_token(struct shared_ptr reqCtx);
extern char *get_music_user_token(char *guid, char *authToken, struct shared_ptr reqCtx);
extern char *get_guid(void);
extern int   authenticate_account(struct shared_ptr ctx);
extern int   save_account_tokens(const char *dir, const char *storefront, const char *music_token);
extern int   offline_available(void);

/* decrypt helpers */
extern void *getKdContext(const char *adam, const char *uri);

/* m3u8 / progressive helpers */
extern const char *get_m3u8_method_play(uint8_t leaseMgr[16], unsigned long adamID, char **dk);
extern const char *get_m3u8_method_download(struct shared_ptr reqCtx, unsigned long adamID, char **dk);
extern const char *get_progressive_method_play(uint8_t leaseMgr[16], unsigned long adamID, char **dk);

/* NfcRKVnxuKZy04KWbdFu71Ou and _ZN17SVPastisDecryptor13decryptSampleEPKhRKjPj
 * are declared by import.h (included above with IMPORT_H_NO_DATA_DEFS). */

/* cached account info (in main.c) */
extern char *g_storefront_id;
extern char *g_dev_token;
extern char *g_music_token;

/* ── Module state ───────────────────────────────────────────────────────────*/

/* The host frees the strings it passes in as soon as the call returns, but the wrapper reads these
 * later (drm-state file, token files, a second credentials request), so it keeps its own copies. */
static char            g_base_dir_copy[1024];
static char            g_device_info_copy[512];
static char            g_username_copy[320];
static char            g_pw_buf[256]; /* the password (and the code appended to it) while a sign-in runs */

/* A sign-in is over: forget the account so a later request for credentials cannot resubmit it. */
static void forget_credentials(void)
{
    memset(g_pw_buf, 0, sizeof(g_pw_buf));
    memset(g_username_copy, 0, sizeof(g_username_copy));
    amPassword = NULL;
    amUsername = NULL;
    amPasswordLen = 0;
}
extern char            g_last_auth_error[];

static int             g_init_result = 0;  /* 0 = success, -1 = failed */
static pthread_mutex_t g_init_mutex  = PTHREAD_MUTEX_INITIALIZER;

/* ── drm_lib_init ───────────────────────────────────────────────────────────*/

static char *read_session_file(const char *base_dir, const char *name)
{
    char path[SESSION_FILE_PATH_SIZE];
    if (!base_dir || session_file_path(path, sizeof(path), base_dir, name) != 0)
        return NULL;
    FILE *fp = fopen(path, "rb");
    if (!fp) return NULL;
    char buf[8192];
    size_t n = fread(buf, 1, sizeof(buf) - 1, fp);
    int overflow = !feof(fp) && fgetc(fp) != EOF;
    int err = ferror(fp);
    fclose(fp);
    if (err || overflow) return NULL;
    buf[n] = '\0';
    while (n > 0 && (buf[n - 1] == '\n' || buf[n - 1] == '\r' ||
                     buf[n - 1] == ' ' || buf[n - 1] == '\t'))
        buf[--n] = '\0';
    if (n == 0) return NULL;
    return strdup(buf);
}

static char *read_cached_music_token(const char *base_dir, const char *storefront)
{
    if (!base_dir || !storefront || !storefront[0])
        return NULL;
    if (read_session_marker(base_dir) != SESSION_MARKER_READY)
        return NULL;
    char *cached_sf = read_session_file(base_dir, "STOREFRONT_ID");
    if (!cached_sf || strcmp(cached_sf, storefront) != 0) {
        free(cached_sf);
        return NULL;
    }
    free(cached_sf);
    return read_session_file(base_dir, "MUSIC_TOKEN");
}

/* A missing music token may need native account renewal. A missing developer
 * token belongs to the token service and must never start a sign-in. During
 * same-account session reuse, a ready cached MUSIC_TOKEN lets init survive a
 * transient token-service outage. */
static int fetch_account_tokens(const char *base_dir, int renew)
{
    char *dev = get_dev_token(reqCtx);
    if (!dev || !dev[0]) {
        free(dev);
        if (renew && base_dir && read_session_marker(base_dir) == SESSION_MARKER_READY) {
            char *sf = get_account_storefront_id(reqCtx);
            char *cached_mt = read_cached_music_token(base_dir, sf);
            if (sf && sf[0] && cached_mt) {
                fprintf(stderr, "[drm_lib] dev token unavailable; using cached MUSIC_TOKEN\n");
                g_storefront_id = sf;
                g_dev_token = NULL;
                g_music_token = cached_mt;
                return DRM_INIT_OK;
            }
            free(sf);
            free(cached_mt);
        }
        return DRM_INIT_TOKEN_UNAVAILABLE;
    }

    char *sf = get_account_storefront_id(reqCtx);
    char *guid = get_guid();
    char *mt = guid ? get_music_user_token(guid, dev, reqCtx) : NULL;
    free(guid);
    if (renew && (!sf || !sf[0] || !mt || !mt[0])) {
        int rc = authenticate_account(reqCtx);
        if (rc != DRM_INIT_OK) {
            free(sf);
            free(dev);
            free(mt);
            if (rc == DRM_INIT_INVALID_ACCOUNT && base_dir &&
                set_session_marker(base_dir, DRM_SESSION_INVALID) != 0) {
                perror("[drm] save rejected-session marker");
                snprintf(g_last_auth_error, 256, "Could not save the Apple Music session to disk.");
                return DRM_INIT_PERSISTENCE;
            }
            if (rc == DRM_INIT_INVALID_ACCOUNT || rc == DRM_INIT_CANCELLED)
                return rc;
            return DRM_INIT_TOKEN_UNAVAILABLE;
        }
        free(sf);
        free(mt);
        sf = get_account_storefront_id(reqCtx);
        guid = get_guid();
        mt = guid ? get_music_user_token(guid, dev, reqCtx) : NULL;
        free(guid);
    }

    if (renew && sf && sf[0] && (!mt || !mt[0])) {
        free(mt);
        mt = read_cached_music_token(base_dir, sf);
        if (mt) {
            fprintf(stderr, "[drm_lib] music token unavailable; using cached MUSIC_TOKEN\n");
            g_storefront_id = sf;
            g_dev_token = dev;
            g_music_token = mt;
            return DRM_INIT_OK;
        }
    }

    int rc = DRM_INIT_TOKEN_UNAVAILABLE;
    if (sf && sf[0] && mt && mt[0]) {
        rc = base_dir ? save_account_tokens(base_dir, sf, mt) : DRM_INIT_OK;
        if (rc == DRM_INIT_OK) {
            g_storefront_id = sf;
            g_dev_token = dev;
            g_music_token = mt;
            return rc;
        }
    }

    free(sf);
    free(dev);
    free(mt);
    return rc;
}

static int drm_lib_init_impl(const drm_lib_config_t *cfg)
{
    pthread_mutex_lock(&g_init_mutex);
    g_last_auth_error[0] = '\0';

    /* Store callbacks before any library call so write_drm_state fires them */
    g_drm_auth_cb  = cfg->auth_cb;
    g_drm_auth_ud  = cfg->auth_ud;
    g_drm_state_cb = cfg->state_cb;
    g_drm_state_ud = cfg->state_ud;

    /* The wrapper keeps its own handles for symbol forwarding.  Initialize
     * those handles here; hybris_init_libs() is idempotent, so this reuses the
     * namespace already opened by the backend rather than reloading it. */
    if (cfg->lib64_dir && cfg->lib64_dir[0]) {
        setenv("HYBRIS_ANDROID_LIB64", cfg->lib64_dir, 1);
        if (hybris_init_libs(cfg->lib64_dir) != 0) {
            g_init_result = -1;
            pthread_mutex_unlock(&g_init_mutex);
            return -1;
        }
    }

    /* Synthesise a fake args_info from cfg so the rest of main.c still works */
    memset(&args_info, 0, sizeof(args_info));
    if (cfg->base_dir) {
        if (snprintf(g_base_dir_copy, sizeof(g_base_dir_copy), "%s", cfg->base_dir) >= (int)sizeof(g_base_dir_copy)) {
            snprintf(g_last_auth_error, 256, "Apple Music session directory path is too long.");
            pthread_mutex_unlock(&g_init_mutex);
            return DRM_INIT_PERSISTENCE;
        }
        args_info.base_dir_arg = g_base_dir_copy;
        args_info.base_dir_given = 1;
    }
    {
        /* Use provided device_info or fall back to the same default as cmdline.c */
        const char *di = (cfg->device_info && cfg->device_info[0])
            ? cfg->device_info
            : "Music/4.9/Android/10/Samsung S9/7663313/en-US/en-US/dc28071e981c439e";
        snprintf(g_device_info_copy, sizeof(g_device_info_copy), "%s", di);
        args_info.device_info_arg = g_device_info_copy;
        args_info.device_info_given = (cfg->device_info && cfg->device_info[0]) ? 1 : 0;
        /* split device_infos just like main() does */
        static char *di_copy = NULL;
        if (di_copy) free(di_copy);
        di_copy = strdup(di);
        char *tok = strtok(di_copy, "/");
        for (int i = 0; i < 9 && tok; i++) {
            device_infos[i] = tok;
            tok = strtok(NULL, "/");
        }
    }
    offlineFlag = cfg->offline_only ? 1 : 0;

    /* Credentials for fresh login */
    if (cfg->username && cfg->password) {
        snprintf(g_username_copy, sizeof(g_username_copy), "%s", cfg->username);
        amUsername = g_username_copy;
        /* Allocate a mutable buffer (credentialHandler appends the 2FA code) */
        strncpy(g_pw_buf, cfg->password, sizeof(g_pw_buf) - 1);
        g_pw_buf[sizeof(g_pw_buf) - 1] = '\0';
        amPassword = g_pw_buf;
        amPasswordLen = strlen(g_pw_buf);
        args_info.login_arg = NULL; /* not used in library mode */
        args_info.login_given = 0;
    }

    /*
     * Run the exact same sequence as main() up to RUNNING state.
     * hybris_init_libs() was already called by hybris_ctor.c's __attribute__((constructor)).
     */
#ifdef _WIN32
    /* q.so rewrites normal guest TLS accesses to its Windows TLS backend;
     * leave the host TEB installed while entering the wrapper. */
    hybris_guest_fs_leave();
#endif
    drm_init_internal();
    hybris_init_callbacks();

    reqCtx = drm_init_ctx();
    if (reqCtx.obj == NULL) {
        fprintf(stderr, "[drm_lib] drm_init_ctx failed\n");
        g_init_result = -1;
#ifdef _WIN32
        hybris_guest_fs_leave();
#endif
        pthread_mutex_unlock(&g_init_mutex);
        return -1;
    }

    const int interactive = cfg->username && cfg->password;
    int rc = interactive ? authenticate_account(reqCtx) : DRM_INIT_OK;
    if (rc == DRM_INIT_OK)
        rc = fetch_account_tokens(args_info.base_dir_arg, !interactive);
    if (rc != DRM_INIT_OK) {
        g_init_result = -1;
#ifdef _WIN32
        hybris_guest_fs_leave();
#endif
        pthread_mutex_unlock(&g_init_mutex);
        return rc;
    }

    /* Lease */
    DRM_DEBUG("[drm_lib] lease ctor\n");
    _ZN22SVPlaybackLeaseManagerC2ERKNSt6__ndk18functionIFvRKiEEERKNS1_IFvRKNS0_10shared_ptrIN17storeservicescore19StoreErrorConditionEEEEEE(
        leaseMgr, &endLeaseCallback, &pbErrCallback);
    uint8_t autom = 1;
    DRM_DEBUG("[drm_lib] refreshLeaseAutomatically\n");
    _ZN22SVPlaybackLeaseManager25refreshLeaseAutomaticallyERKb(leaseMgr, &autom);
    DRM_DEBUG("[drm_lib] requestLease\n");
    _ZN22SVPlaybackLeaseManager12requestLeaseERKb(leaseMgr, &autom);
    DRM_DEBUG("[drm_lib] requestLease returned\n");

    DRM_DEBUG("[drm_lib] FHinstance\n");
    FHinstance = _ZN21SVFootHillSessionCtrl8instanceEv();
    DRM_DEBUG("[drm_lib] start_recovery_thread\n");
    start_recovery_thread();
    DRM_DEBUG("[drm_lib] offline_available\n");

    offlineFlag = offline_available();
    DRM_DEBUG("[drm_lib] offline=%d, get_storefront_id\n", offlineFlag);

    DRM_DEBUG("[drm_lib] calling state_cb RUNNING\n");

    if (g_drm_state_cb)
        g_drm_state_cb("RUNNING", g_drm_state_ud);

    g_init_result = 0;
#ifdef _WIN32
    hybris_guest_fs_leave();
#endif
    pthread_mutex_unlock(&g_init_mutex);
    return 0;
}

int drm_lib_init(const drm_lib_config_t *cfg)
{
    int rc = drm_lib_init_impl(cfg);
    forget_credentials();
    return rc;
}

/* ── drm_lib_login ──────────────────────────────────────────────────────────*/

static int drm_lib_login_impl(const char *username, const char *password)
{
    if (!username && !password)
        return fetch_account_tokens(args_info.base_dir_arg, 1);
    if (!username || !password) return -1;

    extern char *amUsername, *amPassword;
    snprintf(g_username_copy, sizeof(g_username_copy), "%s", username);
    amUsername = g_username_copy;
    strncpy(g_pw_buf, password, sizeof(g_pw_buf) - 1);
    g_pw_buf[sizeof(g_pw_buf) - 1] = '\0';
    amPassword = g_pw_buf;
    amPasswordLen = strlen(g_pw_buf);

    int rc = authenticate_account(reqCtx);
    if (rc != DRM_INIT_OK) return rc;

    return fetch_account_tokens(args_info.base_dir_arg, 0);
}

int drm_lib_login(const char *username, const char *password)
{
    int rc = drm_lib_login_impl(username, password);
    forget_credentials();
    return rc;
}

/* Why the last sign-in failed, in words fit for the sign-in form ("" when there is nothing to say). */
const char *drm_lib_last_error(void)
{
    return g_last_auth_error;
}

/* A C++ exception unwinding out of drm_lib_init (or a SVError recovered by longjmp) skips the unlock calls, which would
 * hang the next init and drm_lib_shutdown on g_init_mutex. The exception barrier calls this when init did not return
 * normally, on the thread that ran it; the trylock keeps it a no-op if the mutex is somehow free. Adapted from PR #1. */
void drm_lib_abort_init(void)
{
    g_init_result = -1;
    forget_credentials();
    pthread_mutex_trylock(&g_init_mutex); /* held by the aborted init, or free: either way it ends unlocked */
    pthread_mutex_unlock(&g_init_mutex);
    if (g_drm_state_cb) g_drm_state_cb("FAILED", g_drm_state_ud);
}

/* ── drm_lib_shutdown ───────────────────────────────────────────────────────*/

void drm_lib_shutdown(void)
{
    /* No clean shutdown API in the underlying library — just reset callbacks
     * so no further callbacks fire after the Go engine destroys its context. */
    pthread_mutex_lock(&g_init_mutex);
    g_drm_auth_cb  = NULL;
    g_drm_state_cb = NULL;
    pthread_mutex_unlock(&g_init_mutex);
}

/* ── drm_lib_get_m3u8 ───────────────────────────────────────────────────────*/

char *drm_lib_get_m3u8(unsigned long adam_id)
{
    const char *url;
    if (offlineFlag)
        url = get_m3u8_method_download(reqCtx, adam_id, NULL);
    else
        url = get_m3u8_method_play(leaseMgr, adam_id, NULL);

    if (!url)
        return NULL;
    char *ret = strdup(url);
    free((void *)url);
    return ret;
}

/* ── drm_lib_get_account ────────────────────────────────────────────────────*/

char *drm_lib_get_account(void)
{
    if (args_info.base_dir_arg && read_session_marker(args_info.base_dir_arg) != SESSION_MARKER_READY)
        return NULL;
    if (!g_storefront_id || !g_dev_token || !g_music_token)
        return NULL;

    /* Build JSON: {"storefront_id":"…","dev_token":"…","music_token":"…"} */
    size_t len = strlen(g_storefront_id) + strlen(g_dev_token) +
                 strlen(g_music_token) + 80;
    char *buf = malloc(len);
    if (!buf)
        return NULL;
    snprintf(buf, len,
        "{\"storefront_id\":\"%s\",\"dev_token\":\"%s\",\"music_token\":\"%s\"}",
        g_storefront_id, g_dev_token, g_music_token);
    return buf;
}

/* ── drm_lib_get_mv ─────────────────────────────────────────────────────────*/

int drm_lib_get_mv(unsigned long adam_id, char **out_url, char **out_dk,
                   int *out_has_itun)
{
    char *dk = NULL;
    const char *url = get_progressive_method_play(leaseMgr, adam_id, &dk);
    if (!url) {
        url = get_m3u8_method_play(leaseMgr, adam_id, &dk);
    }
    if (!url)
        return -1;

    *out_url = strdup(url);
    free((void *)url);
    *out_dk = dk ? strdup(dk) : NULL;
    if (dk) free(dk);

    pthread_mutex_lock(&g_itun_mutex);
    *out_has_itun = (g_itun_decryptor.obj != NULL && g_itun_adam_id == adam_id) ? 1 : 0;
    pthread_mutex_unlock(&g_itun_mutex);

    return 0;
}

/* ── drm_lib_open_kd_ctx ────────────────────────────────────────────────────*/

void *drm_lib_open_kd_ctx(const char *adam_id, const char *uri)
{
    return getKdContext(adam_id, uri);
}

/* ── drm_lib_decrypt ────────────────────────────────────────────────────────*/

int drm_lib_decrypt(void *kd_ctx, uint8_t *sample, uint32_t size)
{
    if (!kd_ctx || !sample)
        return -1;
    /* getKdContext() returns the key-context slot, not the context itself:
     * handle() in main.c (the proven TCP path) calls the decryptor with
     * *kdContext. Passing kd_ctx directly decrypts with the wrong context and
     * yields garbage samples. */
    void *ctx = *(void **)kd_ctx;
    if (!ctx)
        return -1;
    NfcRKVnxuKZy04KWbdFu71Ou(ctx, (uint32_t)5, sample, sample, (size_t)size);
    return 0;
}

/* ── drm_lib_decrypt_itun ───────────────────────────────────────────────────*/

int drm_lib_decrypt_itun(unsigned long adam_id, uint8_t *sample,
                          uint32_t in_size, uint32_t *out_size)
{
    pthread_mutex_lock(&g_itun_mutex);
    void *dec_obj   = g_itun_decryptor.obj;
    unsigned long dec_adam = g_itun_adam_id;
    pthread_mutex_unlock(&g_itun_mutex);

    if (!dec_obj) {
        fprintf(stderr, "[drm_lib] itun: no decryptor (call drm_lib_get_mv first)\n");
        return -1;
    }
    if (dec_adam != adam_id) {
        fprintf(stderr, "[drm_lib] itun: adamId mismatch: have %lu, got %lu\n",
                dec_adam, adam_id);
        return -1;
    }

    uint32_t out_len = 0;
    _ZN17SVPastisDecryptor13decryptSampleEPKhRKjPj(dec_obj, sample, &in_size, &out_len);
    *out_size = out_len;
    return 0;
}

/* ── drm_lib_is_recovery_active ─────────────────────────────────────────────*/

int drm_lib_is_recovery_active(void)
{
    extern int is_recovery_active(void);
    return is_recovery_active();
}

/* ── drm_lib_debug_enabled ──────────────────────────────────────────────────*/

int drm_lib_debug_enabled(void)
{
    static int cached = -1;
    if (cached < 0) cached = (getenv("KAPPLE_DRM_DEBUG") != NULL || getenv("ADAM_DRM_DEBUG") != NULL);
    return cached;
}
