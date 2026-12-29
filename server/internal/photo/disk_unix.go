//go:build unix

package photo

import "syscall"

// Disk is how full a file system is, counted as df does: what an unprivileged process can use. ID tells one from another.
type Disk struct {
	ID                                 uint64
	Used, Total, FilesUsed, FilesTotal int64
}

// DiskOf measures the file system holding dir.
func DiskOf(dir string) (d Disk, ok bool) {
	var fs syscall.Statfs_t
	var st syscall.Stat_t
	if syscall.Statfs(dir, &fs) != nil || syscall.Stat(dir, &st) != nil {
		return d, false
	}
	size := int64(fs.Bsize)
	d.ID = uint64(st.Dev)
	d.Used = int64(fs.Blocks-fs.Bfree) * size
	d.Total = d.Used + int64(fs.Bavail)*size
	d.FilesTotal, d.FilesUsed = int64(fs.Files), int64(fs.Files)-int64(fs.Ffree)
	return d, true
}
