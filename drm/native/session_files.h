/* Same-directory staging for the account files read by the engine. */
#pragma once

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#ifdef _WIN32
#include <io.h>
#include <windows.h>
#endif

#define DRM_SESSION_MARKER "session-ready"
#define DRM_SESSION_PENDING "pending"
#define DRM_SESSION_INVALID "invalid"

enum session_marker {
    SESSION_MARKER_ERROR = -1,
    SESSION_MARKER_ABSENT,
    SESSION_MARKER_READY,
    SESSION_MARKER_PENDING,
    SESSION_MARKER_INVALID,
};

enum { SESSION_FILE_PATH_SIZE = 2048 };

struct staged_session_file {
    char path[SESSION_FILE_PATH_SIZE];
    char temp[SESSION_FILE_PATH_SIZE + sizeof(".XXXXXX")];
};

static inline int session_file_path(char *path, size_t size, const char *dir, const char *name)
{
    if (snprintf(path, size, "%s/%s", dir, name) >= (int)size) {
        errno = ENAMETOOLONG;
        return -1;
    }
    return 0;
}

static inline void discard_session_file(struct staged_session_file *file)
{
    if (file->temp[0]) remove(file->temp);
}

static inline int stage_session_file(struct staged_session_file *file, const char *dir,
                                     const char *name, const char *value)
{
    if (session_file_path(file->path, sizeof(file->path), dir, name) != 0)
        return -1;
#ifdef _WIN32
    if (!GetTempFileNameA(dir, "drm", 0, file->temp)) {
        file->temp[0] = '\0';
        errno = EIO;
        return -1;
    }
    FILE *fp = fopen(file->temp, "wb");
#else
    snprintf(file->temp, sizeof(file->temp), "%s.XXXXXX", file->path);
    int fd = mkstemp(file->temp);
    if (fd < 0) {
        file->temp[0] = '\0';
        return -1;
    }
    FILE *fp = fdopen(fd, "wb");
    if (!fp) {
        int saved_errno = errno;
        close(fd);
        errno = saved_errno;
    }
#endif
    if (!fp) return -1;
    int written = fputs(value, fp) != EOF && fflush(fp) == 0;
#ifdef _WIN32
    if (written) written = _commit(_fileno(fp)) == 0;
#else
    if (written) written = fsync(fileno(fp)) == 0;
#endif
    int write_errno = errno;
    if (fclose(fp) != 0) return -1;
    if (!written) {
        errno = write_errno;
        return -1;
    }
    return 0;
}

static inline int commit_session_file(struct staged_session_file *file)
{
#ifdef _WIN32
    if (!MoveFileExA(file->temp, file->path, MOVEFILE_REPLACE_EXISTING)) {
        errno = EIO;
        return -1;
    }
#else
    if (rename(file->temp, file->path) != 0) return -1;
#endif
    file->temp[0] = '\0';
    return 0;
}

static inline int set_session_marker(const char *dir, const char *state)
{
    struct staged_session_file marker = {0};
    if (stage_session_file(&marker, dir, DRM_SESSION_MARKER, state) == 0 &&
        commit_session_file(&marker) == 0)
        return 0;
    int saved_errno = errno;
    discard_session_file(&marker);
    errno = saved_errno;
    return -1;
}

static inline enum session_marker read_session_marker(const char *dir)
{
    char path[SESSION_FILE_PATH_SIZE], value[32];
    if (session_file_path(path, sizeof(path), dir, DRM_SESSION_MARKER) != 0)
        return SESSION_MARKER_ERROR;
    FILE *fp = fopen(path, "rb");
    if (!fp) return errno == ENOENT ? SESSION_MARKER_ABSENT : SESSION_MARKER_ERROR;
    char *line = fgets(value, sizeof(value), fp);
    int error = ferror(fp);
    fclose(fp);
    if (error) return SESSION_MARKER_ERROR;
    if (!line) return SESSION_MARKER_INVALID;
    value[strcspn(value, "\r\n")] = '\0';
    if (strcmp(value, "1") == 0) return SESSION_MARKER_READY;
    if (strcmp(value, DRM_SESSION_PENDING) == 0) return SESSION_MARKER_PENDING;
    return SESSION_MARKER_INVALID;
}
