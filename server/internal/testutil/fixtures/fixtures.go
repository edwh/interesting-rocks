// Package fixtures finds and reads the golden fixtures under core/fixtures that the Go and TypeScript tests share.
package fixtures

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// Root finds the repository's core/fixtures folder by walking up from the test's working folder.
func Root(t testing.TB) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10; i++ {
		p := filepath.Join(dir, "core", "fixtures")
		if fi, err := os.Stat(p); err == nil && fi.IsDir() {
			return p
		}
		dir = filepath.Dir(dir)
	}
	t.Fatal("core/fixtures not found above the test folder")
	return ""
}

// Exists reports whether a fixture file is there.
func Exists(t testing.TB, rel string) bool {
	t.Helper()
	_, err := os.Stat(filepath.Join(Root(t), rel))
	return err == nil
}

// Read returns the bytes of a fixture file.
func Read(t testing.TB, rel string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(Root(t), rel))
	if err != nil {
		t.Fatalf("fixture %s: %v", rel, err)
	}
	return b
}

// JSON decodes a fixture file into v.
func JSON(t testing.TB, rel string, v any) {
	t.Helper()
	if err := json.Unmarshal(Read(t, rel), v); err != nil {
		t.Fatalf("fixture %s: %v", rel, err)
	}
}
