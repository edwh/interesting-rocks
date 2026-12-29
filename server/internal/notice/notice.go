// Package notice is the review notice (design server.md 8.6, decision I-40): an email to every reviewer when
// something new waits for review, no more than once in REVIEW_NOTICE_MINUTES (60 or more), and none while nothing
// new has come in. What counts is the review queue's own rule (package review) and the suggestions list's own rule
// (package suggestions); this package only decides when to tell, and keeps the state in the meta table so that a
// restart neither repeats a notice nor loses one. It has no net/http in it.
package notice

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strconv"
	"time"

	"interestingrocks/internal/auth"
	"interestingrocks/internal/comments"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/places"
	"interestingrocks/internal/review"
	"interestingrocks/internal/store"
	"interestingrocks/internal/suggestions"
)

// Times of the notice.
const (
	// CheckEvery is how often the running server looks for something new: the first new thing after a quiet
	// hour is told within this time.
	CheckEvery = time.Minute
	// RetryAfter is the least time between a send that failed (or that the mail ceiling held back) and the next try.
	RetryAfter = 5 * time.Minute
)

// The state, in the meta table: unix seconds, and server numbers.
const (
	metaSent          = "review_notice_sent"           // when the last notice went
	metaFailed        = "review_notice_failed"         // when the last try failed or was held back; gone after a send
	metaReportSeq     = "review_notice_report_seq"     // the reports counted up to (the newest report number at the last notice)
	metaSuggestionSeq = "review_notice_suggestion_seq" // the same for suggestions
	metaPhotoSeq      = "review_notice_photo_seq"      // the same for photos (written only while photos are on)
	metaFlagSeq       = "review_notice_flag_seq"       // the same for reports of photos (likewise)
	metaPlaceSeq      = "review_notice_place_seq"      // the same for new places (written only while places are on)
	// The same for comments and for reports of comments (written only while comments are on).
	metaCommentSeq     = "review_notice_comment_seq"
	metaCommentFlagSeq = "review_notice_comment_flag_seq"
)

const (
	stateSQL = `SELECT key, value FROM meta WHERE key IN ('review_notice_sent', 'review_notice_failed', 'review_notice_report_seq',
		'review_notice_suggestion_seq', 'review_notice_photo_seq', 'review_notice_flag_seq', 'review_notice_place_seq',
		'review_notice_comment_seq', 'review_notice_comment_flag_seq')`
	// newestSQL reads the newest server number ever given to a report and to a suggestion (AUTOINCREMENT never reuses
	// one, so a deleted row cannot make a later one look old).
	newestSQL = `SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'reports'), 0), COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'suggestions'), 0)`
	// newestPhotoSQL is the same for photos and for reports of photos.
	newestPhotoSQL = `SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'photos'), 0), COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'photo_flags'), 0)`
	// newestPlaceSQL is the same for new places.
	newestPlaceSQL = `SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'proposals'), 0)`
	// newestCommentSQL is the same for comments and for reports of comments.
	newestCommentSQL = `SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'comments'), 0), COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'comment_flags'), 0)`
)

func init() {
	store.RegisterQuery("notice.state", stateSQL)
	store.RegisterQuery("notice.newest", newestSQL)
	store.RegisterQuery("notice.newest_photo", newestPhotoSQL)
	store.RegisterQuery("notice.newest_place", newestPlaceSQL)
	store.RegisterQuery("notice.newest_comment", newestCommentSQL)
}

// State is what the last notice left behind. A zero State is the first run: nothing was ever told, so everything
// that waits counts as new, and nothing is sent while nothing waits.
type State struct {
	Sent, Failed               int64 // unix seconds; 0 for never
	ReportSeq, SuggestionSeq   int64 // counted up to
	PhotoSeq, FlagSeq          int64
	PlaceSeq                   int64
	CommentSeq, CommentFlagSeq int64
}

// Due says whether a notice may go at now: every has passed since the last one, and RetryAfter since the last
// failed try. every is REVIEW_NOTICE_MINUTES; 0 or less is off.
func Due(st State, now time.Time, every time.Duration) bool {
	if every <= 0 {
		return false
	}
	if st.Sent != 0 && now.Before(time.Unix(st.Sent, 0).Add(every)) {
		return false
	}
	return st.Failed == 0 || !now.Before(time.Unix(st.Failed, 0).Add(RetryAfter))
}

// Counts are what a notice tells, and the server numbers it counted up to.
type Counts struct {
	mail.NoticeCounts
	ReportSeq, SuggestionSeq   int64
	PhotoSeq, FlagSeq          int64
	PlaceSeq                   int64
	CommentSeq, CommentFlagSeq int64
}

// Kinds are the optional kinds a notice counts: photos and reported photos (PHOTOS_ENABLED), new places
// (PLACES_ENABLED), comments and reported comments (COMMENTS_ENABLED). Their watermarks are written only while they
// are counted.
type Kinds struct{ Photos, Places, Comments bool }

// New is the number of new things: report items, suggestions, photos, reported photos, new places, comments and
// reported comments together.
func (c Counts) New() int {
	return c.NewItems + c.NewSuggestions + c.NewPhotos + c.NewFlags + c.NewPlaces + c.NewComments + c.NewCommentFlags
}

// LoadState reads the state from the meta table.
func LoadState(ctx context.Context, r *sql.DB) (State, error) {
	rows, err := r.QueryContext(ctx, stateSQL)
	if err != nil {
		return State{}, fmt.Errorf("review notice state: %w", err)
	}
	defer rows.Close()
	var st State
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return State{}, fmt.Errorf("review notice state: %w", err)
		}
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return State{}, fmt.Errorf("review notice state %s: %w", k, err)
		}
		switch k {
		case metaSent:
			st.Sent = n
		case metaFailed:
			st.Failed = n
		case metaReportSeq:
			st.ReportSeq = n
		case metaSuggestionSeq:
			st.SuggestionSeq = n
		case metaPhotoSeq:
			st.PhotoSeq = n
		case metaFlagSeq:
			st.FlagSeq = n
		case metaPlaceSeq:
			st.PlaceSeq = n
		case metaCommentSeq:
			st.CommentSeq = n
		case metaCommentFlagSeq:
			st.CommentFlagSeq = n
		}
	}
	if err := rows.Err(); err != nil {
		return State{}, fmt.Errorf("review notice state: %w", err)
	}
	return st, nil
}

// Count takes the counts in one read transaction, so the numbers and the newest server numbers agree: what came
// in after them is counted by the next notice. With photos, pending photos (by the photo queue's own rule) and
// photos with open reports are counted too, as two more kinds (photos.md 6.4); with places, pending proposals (by
// the place queue's own rule) as one more (new-places.md 4.5); with comments, pending comments (by the comment
// queue's own rule) and accepted comments with open reports as two more (comments.md 4.6); a kind not counted is 0.
func Count(ctx context.Context, r *sql.DB, st State, k Kinds) (Counts, error) {
	photos := k.Photos
	tx, err := r.BeginTx(ctx, nil)
	if err != nil {
		return Counts{}, fmt.Errorf("review notice count: %w", err)
	}
	defer tx.Rollback()
	var c Counts
	if err := tx.QueryRowContext(ctx, newestSQL).Scan(&c.ReportSeq, &c.SuggestionSeq); err != nil {
		return Counts{}, fmt.Errorf("review notice count: %w", err)
	}
	if c.Items, c.NewItems, err = review.CountQueue(ctx, tx, st.ReportSeq); err != nil {
		return Counts{}, err
	}
	if c.Suggestions, c.NewSuggestions, err = suggestions.CountWaiting(ctx, tx, st.SuggestionSeq); err != nil {
		return Counts{}, err
	}
	if photos {
		if err := tx.QueryRowContext(ctx, newestPhotoSQL).Scan(&c.PhotoSeq, &c.FlagSeq); err != nil {
			return Counts{}, fmt.Errorf("review notice count: %w", err)
		}
		if c.Photos, c.NewPhotos, err = photo.CountQueue(ctx, tx, st.PhotoSeq); err != nil {
			return Counts{}, err
		}
		if c.Flags, c.NewFlags, err = photo.CountFlagged(ctx, tx, st.FlagSeq); err != nil {
			return Counts{}, err
		}
	}
	if k.Places {
		if err := tx.QueryRowContext(ctx, newestPlaceSQL).Scan(&c.PlaceSeq); err != nil {
			return Counts{}, fmt.Errorf("review notice count: %w", err)
		}
		if c.Places, c.NewPlaces, err = places.CountQueue(ctx, tx, st.PlaceSeq); err != nil {
			return Counts{}, err
		}
	}
	if k.Comments {
		if err := tx.QueryRowContext(ctx, newestCommentSQL).Scan(&c.CommentSeq, &c.CommentFlagSeq); err != nil {
			return Counts{}, fmt.Errorf("review notice count: %w", err)
		}
		if c.Comments, c.NewComments, err = comments.CountQueue(ctx, tx, st.CommentSeq); err != nil {
			return Counts{}, err
		}
		if c.CommentFlags, c.NewCommentFlags, err = comments.CountFlagged(ctx, tx, st.CommentFlagSeq); err != nil {
			return Counts{}, err
		}
	}
	// A watermark never goes back (the numbers only grow; this is a guard).
	c.ReportSeq, c.SuggestionSeq = max(c.ReportSeq, st.ReportSeq), max(c.SuggestionSeq, st.SuggestionSeq)
	c.PhotoSeq, c.FlagSeq = max(c.PhotoSeq, st.PhotoSeq), max(c.FlagSeq, st.FlagSeq)
	c.PlaceSeq = max(c.PlaceSeq, st.PlaceSeq)
	c.CommentSeq, c.CommentFlagSeq = max(c.CommentSeq, st.CommentSeq), max(c.CommentFlagSeq, st.CommentFlagSeq)
	return c, nil
}

func writeMeta(ctx context.Context, tx *sql.Tx, key string, v int64) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, strconv.FormatInt(v, 10))
	return err
}

// recordSent writes, in one transaction, that a notice went at now and what it counted up to; the photo
// watermarks only when photos were counted, so with photos off the meta table holds what it held before photos; the
// place watermark likewise.
func recordSent(ctx context.Context, db *store.DB, now time.Time, c Counts, k Kinds) error {
	type kv struct {
		k string
		v int64
	}
	rows := []kv{{metaSent, now.Unix()}, {metaReportSeq, c.ReportSeq}, {metaSuggestionSeq, c.SuggestionSeq}}
	if k.Photos {
		rows = append(rows, kv{metaPhotoSeq, c.PhotoSeq}, kv{metaFlagSeq, c.FlagSeq})
	}
	if k.Places {
		rows = append(rows, kv{metaPlaceSeq, c.PlaceSeq})
	}
	if k.Comments {
		rows = append(rows, kv{metaCommentSeq, c.CommentSeq}, kv{metaCommentFlagSeq, c.CommentFlagSeq})
	}
	return db.Tx(ctx, func(tx *sql.Tx) error {
		for _, kv := range rows {
			if err := writeMeta(ctx, tx, kv.k, kv.v); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM meta WHERE key = ?`, metaFailed)
		return err
	})
}

// recordFailed writes when a try failed, so the next is not before RetryAfter (a restart included).
func recordFailed(ctx context.Context, db *store.DB, now time.Time) error {
	return db.Tx(ctx, func(tx *sql.Tx) error { return writeMeta(ctx, tx, metaFailed, now.Unix()) })
}

// Notifier sends the notice. Its fields are set once.
type Notifier struct {
	DB   *store.DB
	Mail mail.Mailer
	Log  *slog.Logger
	// Every is REVIEW_NOTICE_MINUTES as a duration; 0 is off.
	Every time.Duration
	// SessionURL is the address that opens a review link: PUBLIC_URL + /review/session. Each reviewer's notice
	// carries a link of their own on its button, which signs the browser in and opens the reviews for
	// review.MailLinkTTL (decision I-93).
	SessionURL string
	// Reviewers returns the addresses of REVIEWER_EMAILS, read at each check.
	Reviewers func() []string
	// Room is the mail ceiling's answer for n more messages (auth.Service.CheckMailRoom).
	Room func(ctx context.Context, n int) error
	// Photos is PHOTOS_ENABLED: count photos and reported photos as two more kinds.
	Photos bool
	// Places is PLACES_ENABLED: count new places as one more kind.
	Places bool
	// Comments is COMMENTS_ENABLED: count comments and reported comments as two more kinds.
	Comments bool
}

func (n *Notifier) kinds() Kinds {
	return Kinds{Photos: n.Photos, Places: n.Places, Comments: n.Comments}
}

// Check sends a notice to every reviewer if one is due at now and something new waits; otherwise it does nothing.
// Each send writes a mail_log row of kind review_notice first. The notice counts as sent when it reached at least
// one reviewer; when every send failed, or the ceiling held it back, nothing is recorded as sent and the next try
// is RetryAfter later. It returns an error only when the database fails.
func (n *Notifier) Check(ctx context.Context, now time.Time) error {
	log := n.Log
	if log == nil {
		log = slog.New(slog.NewJSONHandler(io.Discard, nil))
	}
	if n.Every <= 0 {
		return nil
	}
	reviewers := n.Reviewers()
	if len(reviewers) == 0 {
		return nil
	}
	st, err := LoadState(ctx, n.DB.R)
	if err != nil {
		return err
	}
	if !Due(st, now, n.Every) {
		return nil
	}
	c, err := Count(ctx, n.DB.R, st, n.kinds())
	if err != nil {
		return err
	}
	if c.New() == 0 {
		return nil
	}
	if err := n.Room(ctx, len(reviewers)); err != nil {
		var rl *auth.RateLimitError
		if !errors.As(err, &rl) {
			return err
		}
		log.Warn("review notice held back by the mail ceiling", "reviewers", len(reviewers))
		return recordFailed(ctx, n.DB, now)
	}
	// One mail_log row of kind review_notice for each mail, as before; the links are written with them but count
	// under no kind of their own, so they neither hold notices back nor take room from the sign-in form.
	links := make([]string, len(reviewers))
	if err := n.DB.Tx(ctx, func(tx *sql.Tx) error {
		for i, to := range reviewers {
			if err := auth.LogMailTx(tx, mail.KindNotice, now); err != nil {
				return err
			}
			link, err := review.IssueLinkTx(ctx, tx, now, to, review.MailLinkTTL)
			if err != nil {
				return err
			}
			links[i] = n.SessionURL + "?t=" + link
		}
		return nil
	}); err != nil {
		return fmt.Errorf("review notice: %w", err)
	}
	sent := 0
	for i, to := range reviewers {
		sctx, cancel := context.WithTimeout(ctx, mail.SendTimeout)
		err := n.Mail.Send(sctx, mail.ReviewNotice(to, links[i], c.NoticeCounts))
		cancel()
		if err != nil {
			// The kind only: a mailer's error never holds the address (SV-MAIL-13).
			log.Warn("review notice not sent", "kind", mail.KindNotice, "err", err.Error())
			continue
		}
		sent++
	}
	if sent == 0 {
		return recordFailed(ctx, n.DB, now)
	}
	attrs := []any{"reviewers", sent, "new", c.New(), "items", c.Items, "suggestions", c.Suggestions}
	if n.Photos {
		attrs = append(attrs, "photos", c.Photos, "flags", c.Flags)
	}
	if n.Places {
		attrs = append(attrs, "places", c.Places)
	}
	if n.Comments {
		attrs = append(attrs, "comments", c.Comments, "comment_flags", c.CommentFlags)
	}
	log.Info("review notice sent", attrs...)
	return recordSent(ctx, n.DB, now, c, n.kinds())
}
