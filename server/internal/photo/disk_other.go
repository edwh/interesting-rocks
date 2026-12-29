//go:build !unix

package photo

// Disk is how full a file system is.
type Disk struct {
	ID                                 uint64
	Used, Total, FilesUsed, FilesTotal int64
}

// DiskOf is unknown here: the server runs on Linux, where disk_unix.go answers.
func DiskOf(dir string) (Disk, bool) { return Disk{}, false }
