// A stand-in for Valve's library, for scripts/steam.mjs. It writes every call to $FAKE_STEAM_LOG,
// remembers achievements in that file's lifetime only, and opens the overlay when $FAKE_STEAM_LOG.overlay exists.
// cc -shared -fPIC -o libsteam_api.so fake_steam.c
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static void note(const char *f, ...) {
	const char *path = getenv("FAKE_STEAM_LOG");
	FILE *o = path ? fopen(path, "a") : NULL;
	if (!o) return;
	va_list a;
	va_start(a, f);
	vfprintf(o, f, a);
	va_end(a);
	fputc('\n', o);
	fclose(o);
}
static int iface;
static char earned[64][64];
static int count;

bool SteamAPI_RestartAppIfNecessary(uint32_t id) { note("restart? %u", id); return getenv("FAKE_STEAM_RESTART") != NULL; }
bool SteamAPI_InitSafe(void) { note("init %s", getenv("SteamAppId")); return getenv("FAKE_STEAM_OFF") == NULL; }
void SteamAPI_Shutdown(void) { note("shutdown"); }
bool SteamAPI_IsSteamRunning(void) { return true; }
void *SteamAPI_SteamUserStats_v013(void) { return &iface; }
void *SteamAPI_SteamUser_v023(void) { return &iface; }
void *SteamAPI_SteamUtils_v010(void) { return &iface; }
void *SteamAPI_SteamApps_v008(void) { return &iface; }
void *SteamAPI_SteamFriends_v018(void) { return &iface; }
void *SteamAPI_SteamRemoteStorage_v016(void) { return &iface; }
void *SteamAPI_SteamUGC_v021(void) { return &iface; }
void *SteamAPI_SteamMatchmaking_v009(void) { return &iface; }
void *SteamAPI_SteamInput_v006(void) { return &iface; }
bool SteamAPI_ISteamInput_Shutdown(void *s) { (void)s; return true; }
uint64_t SteamAPI_ISteamUser_GetSteamID(void *s) { (void)s; return 1; }
bool SteamAPI_ISteamUserStats_RequestCurrentStats(void *s) { (void)s; return true; }
uint64_t SteamAPI_ISteamUserStats_RequestUserStats(void *s, uint64_t u) { (void)s; (void)u; return 1; }
bool SteamAPI_ISteamUtils_IsSteamInBigPictureMode(void *s) { (void)s; return false; }

bool SteamAPI_ISteamUserStats_GetAchievement(void *s, const char *n, bool *out) {
	(void)s;
	*out = false;
	for (int i = 0; i < count; i++) if (!strcmp(earned[i], n)) *out = true;
	return true;
}
bool SteamAPI_ISteamUserStats_GetAchievementAndUnlockTime(void *s, const char *n, bool *out, uint32_t *when) {
	*when = 0;
	return SteamAPI_ISteamUserStats_GetAchievement(s, n, out);
}
bool SteamAPI_ISteamUserStats_SetAchievement(void *s, const char *n) {
	(void)s;
	note("achievement %s", n);
	if (count < 64) snprintf(earned[count++], 64, "%s", n);
	return true;
}
bool SteamAPI_ISteamUserStats_SetStatInt32(void *s, const char *n, int32_t v) { (void)s; note("stat %s %d", n, v); return true; }
bool SteamAPI_ISteamUserStats_StoreStats(void *s) { (void)s; note("store"); return true; }
bool SteamAPI_ISteamFriends_SetRichPresence(void *s, const char *k, const char *v) { (void)s; note("presence %s=%s", k, v); return true; }

// CCallbackBase: a table of three functions, then a flags byte and the callback number.
typedef struct { void (**table)(void *, void *); uint8_t flags; int id; } Callback;
static Callback *overlay;
static bool shown;
void SteamAPI_RegisterCallback(Callback *c, int id) { note("callback %d", id); if (id == 331) overlay = c; }
void SteamAPI_UnregisterCallback(Callback *c) { if (c == overlay) overlay = NULL; }
void SteamAPI_RunCallbacks(void) {
	const char *path = getenv("FAKE_STEAM_LOG");
	if (!path || !overlay) return;
	char flag[1024];
	snprintf(flag, sizeof flag, "%s.overlay", path);
	bool want = access(flag, F_OK) == 0;
	if (want == shown) return;
	shown = want;
	uint8_t data[16] = {want};
	note("overlay %d", want);
	overlay->table[0](overlay, data);
}
