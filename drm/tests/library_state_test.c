#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define IMPORT_H_NO_DATA_DEFS
#include "import.h"
#include "drm_lib.h"

extern drm_auth_cb_t g_drm_auth_cb;
extern void *g_drm_auth_ud;
extern void write_drm_state(const char *state);

uint8_t endLeaseCallback[32];
uint8_t pbErrCallback[32];

static char state_path[1024];
static const char *last_state;
static int cancel;
static int prompts;

void __wrap_drm_init_internal(void) {}
void hybris_init_callbacks(void) {}
void __wrap_start_recovery_thread(void) {}
int hybris_init_libs(const char *path) { (void)path; return 0; }
int __wrap_offline_available(void) { return 0; }
struct shared_ptr __wrap_drm_init_ctx(void)
{
    return (struct shared_ptr){.obj = &prompts};
}

void _ZN22SVPlaybackLeaseManagerC2ERKNSt6__ndk18functionIFvRKiEEERKNS1_IFvRKNS0_10shared_ptrIN17storeservicescore19StoreErrorConditionEEEEEE(
    void *mgr, void *end, void *error) { (void)mgr; (void)end; (void)error; }
void _ZN22SVPlaybackLeaseManager25refreshLeaseAutomaticallyERKb(void *mgr, uint8_t *enable)
{ (void)mgr; (void)enable; }
void _ZN22SVPlaybackLeaseManager12requestLeaseERKb(void *mgr, uint8_t *enable)
{ (void)mgr; (void)enable; }
void *_ZN21SVFootHillSessionCtrl8instanceEv(void) { return NULL; }

static int response_type;
static struct shared_ptr response = {.obj = &response_type};

void _ZNSt6__ndk110shared_ptrIN17storeservicescore16AuthenticateFlowEE11make_sharedIJRNS0_INS1_14RequestContextEEEEEES3_DpOT_(
    struct shared_ptr *flow, struct shared_ptr *ctx) { *flow = *ctx; }

void _ZN17storeservicescore16AuthenticateFlow3runEv(void *flow)
{
    (void)flow;
    /* The guest issues a challenge before asking the host for a code. */
    write_drm_state("WAITING_2FA");
    char code[16] = {0};
    g_drm_auth_cb("2fa", code, sizeof(code), g_drm_auth_ud);
    response_type = strcmp(code, "123456") == 0 ? 6 : 0;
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

char *__wrap_get_account_storefront_id(struct shared_ptr ctx) { (void)ctx; return strdup("storefront"); }
char *__wrap_get_dev_token(struct shared_ptr ctx) { (void)ctx; return strdup("developer"); }
char *__wrap_get_guid(void) { return strdup("guid"); }
char *__wrap_get_music_user_token(char *guid, char *dev, struct shared_ptr ctx)
{ (void)guid; (void)dev; (void)ctx; return strdup("music"); }
void __wrap_write_storefront_id(void) {}
void __wrap_write_music_token(void) {}
int __wrap_save_account_tokens(const char *dir, const char *storefront, const char *token)
{ (void)dir; (void)storefront; (void)token; return 0; }

static void expect_state(const char *expected)
{
    char line[64];
    FILE *fp = fopen(state_path, "r");
    assert(fp && fgets(line, sizeof(line), fp) && fclose(fp) == 0);
    line[strcspn(line, "\n")] = '\0';
    if (strcmp(line, expected) != 0 || strcmp(last_state, expected) != 0) {
        fprintf(stderr, "expected %s, file=%s callback=%s\n", expected, line, last_state);
        exit(1);
    }
}

static void auth_cb(const char *type, char *out, int size, void *ud)
{
    (void)ud;
    assert(strcmp(type, "2fa") == 0);
    expect_state("WAITING_2FA");
    prompts++;
    if (!cancel)
        snprintf(out, size, "123456");
}

static void state_cb(const char *state, void *ud)
{
    (void)ud;
    last_state = state;
    expect_state(state);
}

int main(int argc, char **argv)
{
    assert(argc == 2);
    snprintf(state_path, sizeof(state_path), "%s/drm-state", argv[1]);
    drm_lib_config_t cfg = {
        .base_dir = argv[1], .username = "fixture", .password = "fixture",
        .auth_cb = auth_cb, .state_cb = state_cb,
    };

    assert(drm_lib_init(&cfg) == 0);
    expect_state("RUNNING");
    assert(drm_lib_login("fixture", "fixture") == 0);
    expect_state("RUNNING");

    cancel = 1;
    assert(drm_lib_login("fixture", "fixture") != 0);
    expect_state("FAILED");
    assert(drm_lib_init(&cfg) != 0);
    expect_state("FAILED");
    assert(prompts == 4);
    puts("library state test passed");
}
