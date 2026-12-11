package api

import "time"

// SetPhotoUploadHook makes every photo upload call f once it holds its upload slot, before it reads the file, until
// restore is called: a test holds uploads there to see the slots refuse the next ones.
func SetPhotoUploadHook(f func()) (restore func()) {
	photoUploadHook.Store(&f)
	return func() { photoUploadHook.Store(nil) }
}

// SetUploadStallTime shortens how long an upload's body may go without a byte, until restore is called.
func SetUploadStallTime(d time.Duration) (restore func()) {
	old := uploadStallTest.Swap(int64(d))
	return func() { uploadStallTest.Store(old) }
}
