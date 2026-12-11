package photo

// Reports of photos (photos.md 6.2 E34 and 9): anybody's device may report an accepted photo once; the reports wait
// for the reviewer on /review/flags. Storing a report, and which reports hide a photo from everyone until the reviewer
// keeps it or takes it down, are the one rule of package hiding for photos and comments alike (decision I-58: devices
// signed in to three different accounts, and never again once kept).

// MaxFlagNote is the most characters of the words that may go with a report.
const MaxFlagNote = 300
