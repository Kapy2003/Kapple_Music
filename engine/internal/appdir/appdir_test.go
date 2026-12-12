package appdir

import (
	"os"
	"path/filepath"
	"testing"
)

func setRoots(t *testing.T) (config, cache string) {
	t.Helper()
	config, cache = t.TempDir(), t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", config)
	t.Setenv("XDG_CACHE_HOME", cache)
	t.Setenv("APPDATA", config)
	t.Setenv("LOCALAPPDATA", cache)
	resolved = map[bool]string{}
	return
}

func write(t *testing.T, p, s string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(s), 0o600); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestFreshInstallJustReturnsTheNewDirectory(t *testing.T) {
	config, cache := setRoots(t)
	if got, want := Config(), filepath.Join(config, Name); got != want {
		t.Fatalf("Config() = %q, want %q", got, want)
	}
	if got, want := Cache(), filepath.Join(cache, Name); got != want {
		t.Fatalf("Cache() = %q, want %q", got, want)
	}
}

func TestResultIsCachedAndStable(t *testing.T) {
	setRoots(t)
	if a, b := Config(), Config(); a != b {
		t.Fatalf("Config() not stable: %q vs %q", a, b)
	}
}

func TestMoveInto(t *testing.T) {
	d := t.TempDir()
	write(t, filepath.Join(d, "old", "f"), "1")
	MoveInto(filepath.Join(d, "old"), filepath.Join(d, "new"))
	if read(t, filepath.Join(d, "new", "f")) != "1" {
		t.Fatal("not moved")
	}
	write(t, filepath.Join(d, "old2", "f"), "2")
	write(t, filepath.Join(d, "new2", "f"), "3")
	MoveInto(filepath.Join(d, "old2"), filepath.Join(d, "new2"))
	if read(t, filepath.Join(d, "new2", "f")) != "3" {
		t.Fatal("must not overwrite an existing destination")
	}
}
