//go:build !unix

package photo

// FreeBytes is unknown here: the server runs on Linux, where statfs_unix.go answers.
func FreeBytes(dir string) (uint64, bool) { return 0, false }
