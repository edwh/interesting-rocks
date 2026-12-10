//go:build unix

package photo

import "syscall"

// FreeBytes is the space an unprivileged process may still use on the file system holding dir.
func FreeBytes(dir string) (uint64, bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(dir, &st); err != nil {
		return 0, false
	}
	return uint64(st.Bavail) * uint64(st.Bsize), true
}
