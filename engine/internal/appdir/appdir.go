// Package appdir resolves Kapple Music's per-user config and cache directories.
package appdir

import (
	"os"
	"path/filepath"
	"sync"
)

// Name is the directory name under the OS config and cache roots.
const Name = "kapple-music"

// Config returns the per-user config directory (for example ~/.config/kapple-music).
func Config() string { return resolve(false) }

// Cache returns the per-user cache directory (for example ~/.cache/kapple-music).
func Cache() string { return resolve(true) }

var (
	mu       sync.Mutex
	resolved = map[bool]string{} // key: cache?
)

func root(cache bool) string {
	var b string
	var err error
	if cache {
		b, err = os.UserCacheDir()
	} else {
		b, err = os.UserConfigDir()
	}
	if err == nil && b != "" {
		return b
	}
	home, herr := os.UserHomeDir()
	if herr != nil || home == "" {
		return os.TempDir()
	}
	if cache {
		return filepath.Join(home, ".cache")
	}
	return filepath.Join(home, ".config")
}

func resolve(cache bool) string {
	mu.Lock()
	defer mu.Unlock()
	if d, ok := resolved[cache]; ok {
		return d
	}
	dir := filepath.Join(root(cache), Name)
	resolved[cache] = dir
	return dir
}

// MoveInto renames oldPath to newPath when only the old one exists.
func MoveInto(oldPath, newPath string) {
	if _, err := os.Lstat(newPath); err == nil {
		return
	}
	if _, err := os.Lstat(oldPath); err != nil {
		return
	}
	if os.MkdirAll(filepath.Dir(newPath), 0o700) == nil {
		_ = os.Rename(oldPath, newPath)
	}
}
