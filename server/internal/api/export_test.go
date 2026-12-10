package api

// SetPhotoUploadHook makes every photo upload call f once it holds its upload slot, before it reads the file, until
// restore is called: a test holds uploads there to see the slots refuse the next ones.
func SetPhotoUploadHook(f func()) (restore func()) {
	photoUploadHook.Store(&f)
	return func() { photoUploadHook.Store(nil) }
}
