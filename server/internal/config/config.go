// Package config reads the server's settings from the environment (design section 12).
//
// Load parses and checks the environment and returns every refusal at once. Prepare then checks the folders
// and secret file on disk. Optional features that are not set are reported by Warnings and never stop the
// server.
package config

import (
	"crypto/rand"
	"errors"
	"fmt"
	"net"
	"net/mail"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Environments.
const (
	EnvProduction  = "production"
	EnvDevelopment = "development"
	EnvTest        = "test"
)

// ReviewDomain is the only domain the store-reviewer address may use; it can never receive mail.
const ReviewDomain = "@review.invalid"

// Config is the resolved configuration. Build it with Load.
type Config struct {
	Env                 string
	Listen              string
	AllowPublicListen   bool
	PublicURL           string // no trailing slash
	StateDir            string
	DBPath              string
	DataDir             string
	ExportDir           string
	SecretFile          string
	OwnerName           string
	OwnerContactEmail   string
	MailProvider        string   // the mail provider's name for the privacy notice ({mailer})
	ReviewerEmails      []string // lower-case
	AlertEmails         []string // lower-case; who is told that storage fills up, "" for the reviewers (ALERT_EMAILS)
	ReviewEmail         string   // lower-case; the store-reviewer address
	SMTPAddr            string
	SMTPTLS             string // starttls, tls or none
	SMTPUser            string
	SMTPPasswordFile    string
	MailFrom            string
	MailOutboxDir       string
	TrustedProxies      []netip.Prefix
	CORSOrigins         []string
	MinAppVersion       string
	AppID               string
	AssetlinksPrints    []string
	AssetlinksDebug     string
	AppleTeamID         string // the Apple team's id; with AppID it names the iPhone app in apple-app-site-association
	MaxInflight         int
	MinFreeMB           int  // free space below which nothing more is stored for anyone (MIN_FREE_MB)
	StatusAtOnce        bool // STATUS_PUBLISH=now: a place's public status follows each report at once, not once a night
	MaxDownloads        int
	RateMailPerHour     int
	RateMailSignInShare int // percentage of RateMailPerHour sign-in mail may use (decisions.md I-19)
	RateDevicesPerHour  int
	// ReviewNoticeMinutes is the least time between two review notices (REVIEW_NOTICE_MINUTES, decisions.md I-40):
	// 0 is off, otherwise 60 or more, because the owner's rule is no more than one notice an hour.
	ReviewNoticeMinutes int
	LogLevel            string
	PruneHour           int
	BackupKeep          int
	TestClockFile       string
	// TestUnlimited switches every rate limit off (ROCKS_TEST_UNLIMITED=1, only with ROCKS_ENV=test): the browser tests
	// start a fresh install from one address for every test, far past the per-address limit on new devices.
	TestUnlimited bool
	// Photos from people (docs/app/design/photos.md 6.7). PhotosEnabled empty: the photo routes do not exist (404),
	// E03 names no feature, and PHOTO_DIR is not looked at.
	PhotosEnabled  bool
	PhotoDir       string // files/ holds the copies, tmp/ the uploads while their request runs
	PhotoBudgetMB  int    // all copies together, plus 3 MB of room, must stay under this
	PhotoMinFreeMB int    // the file system must keep this much free
	PhotoAgreement int    // the version of the photo agreement in force
	// The oldest photo agreement still taken (PHOTO_AGREEMENT_MIN): what a phone on an older app promised its sender is
	// kept (hiding.PhotoPostReviewFrom, decision I-92).
	PhotoAgreementMin int
	MaxPhotoUploads   int // uploads being made into copies and stored at once (receiving is apart: photo.MaxReceiving)
	// New places proposed by people (docs/app/design/new-places.md 4.6). PlacesEnabled empty: the routes of
	// proposals and their review do not exist (404) and E03 does not name the feature.
	PlacesEnabled  bool
	PlaceAgreement int // the version of the place agreement in force
	// The oldest place agreement still taken (PLACE_AGREEMENT_MIN): a phone on an older app can only show the rules
	// it was built with, and what it was promised is kept (places.NotePublicFrom).
	PlaceAgreementMin int
	// Comments on a place (docs/app/design/comments.md 4.7). CommentsEnabled empty: the routes of comments and their
	// review do not exist (404) and E03 does not name the feature.
	CommentsEnabled  bool
	CommentAgreement int // the version of the comment agreement in force
	// The oldest comment agreement still taken (COMMENT_AGREEMENT_MIN), as PhotoAgreementMin.
	CommentAgreementMin int
	// ShowOldUnchecked (SHOW_OLD_UNCHECKED=1) shows photos and comments sent under the old words ("checked before it's
	// shown") before they are checked too, ending the one exception to post-review (decision I-92). Off by default.
	ShowOldUnchecked bool
	// PlacePagesDB is the app's places database, unpacked, for the pages of places on the website (server.md section 17).
	// Empty: /place/... does not exist (404). It is only read.
	PlacePagesDB string
	// GeographKey is what the pages send as their key to Geograph's photo API: the website's domain name, as Geograph asks
	// of a public web page (never the key itself). Empty: nothing is looked up, and a page only links to the photo.
	GeographKey string
}

var domainRE = regexp.MustCompile(`^([a-z0-9-]+\.)+[a-z]{2,}$`)

// Production is true when ROCKS_ENV is production.
func (c *Config) Production() bool { return c.Env == EnvProduction }

// Test is true when ROCKS_ENV is test.
func (c *Config) Test() bool { return c.Env == EnvTest }

// PublicHost is the host (without port) of PUBLIC_URL.
func (c *Config) PublicHost() string {
	u, err := url.Parse(c.PublicURL)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// IsReviewer reports whether an address is on the REVIEWER_EMAILS allow-list. It reads the list on every call.
func (c *Config) IsReviewer(email string) bool {
	for _, r := range c.ReviewerEmails {
		if r == email {
			return true
		}
	}
	return false
}

type loader struct {
	get  func(string) string
	errs []string
}

func (l *loader) fail(name, format string, a ...any) {
	l.errs = append(l.errs, name+": "+fmt.Sprintf(format, a...))
}

func (l *loader) str(name, def string) string {
	if v := strings.TrimSpace(l.get(name)); v != "" {
		return v
	}
	return def
}

func (l *loader) integer(name string, def int) int {
	v := strings.TrimSpace(l.get(name))
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		l.fail(name, "%q is not a whole number of 0 or more", v)
		return def
	}
	return n
}

func (l *loader) flag(name string) bool { return strings.TrimSpace(l.get(name)) == "1" }

func (l *loader) list(name, def string) []string {
	v := l.str(name, def)
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// isAppleTeamID says whether s has the shape of an Apple developer team id: ten capital letters and digits.
func isAppleTeamID(s string) bool {
	if len(s) != 10 {
		return false
	}
	for _, r := range s {
		if !(r >= 'A' && r <= 'Z') && !(r >= '0' && r <= '9') {
			return false
		}
	}
	return true
}

func isLoopbackHost(host string) bool {
	if host == "localhost" {
		return true
	}
	ip, err := netip.ParseAddr(host)
	return err == nil && ip.IsLoopback()
}

func hostOf(addr string) string {
	h, _, err := net.SplitHostPort(addr)
	if err != nil {
		return addr
	}
	return h
}

// Load reads the environment through get (os.Getenv in the program) and checks it. On any refusal it returns
// an error listing all of them, one per line, each naming its variable.
func Load(get func(string) string) (*Config, error) {
	l := &loader{get: get}
	c := &Config{}

	c.Env = l.str("ROCKS_ENV", EnvProduction)
	switch c.Env {
	case EnvProduction, EnvDevelopment, EnvTest:
	default:
		l.fail("ROCKS_ENV", "%q is not production, development or test", c.Env)
		c.Env = EnvProduction
	}

	defListen := "127.0.0.1:8480"
	if c.Env != EnvProduction {
		defListen = "127.0.0.1:7411" // this project's own range on a shared machine
	}
	c.Listen = l.str("LISTEN", defListen)
	c.AllowPublicListen = l.flag("ALLOW_PUBLIC_LISTEN")
	if !isLoopbackHost(hostOf(c.Listen)) && !c.AllowPublicListen {
		l.fail("LISTEN", "%q is not a loopback address; set ALLOW_PUBLIC_LISTEN=1 to listen on it (ALLOW_PUBLIC_LISTEN)", c.Listen)
	}

	c.PublicURL = strings.TrimRight(l.str("PUBLIC_URL", ""), "/")
	switch {
	case c.PublicURL == "" && c.Env == EnvProduction:
		l.fail("PUBLIC_URL", "required in production")
	case c.PublicURL == "":
		c.PublicURL = "http://" + c.Listen
	default:
		u, err := url.Parse(c.PublicURL)
		switch {
		case err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.Path != "" || u.User != nil || u.RawQuery != "":
			l.fail("PUBLIC_URL", "%q is not a base address like https://host", c.PublicURL)
		case u.Scheme != "https" && c.Env == EnvProduction:
			l.fail("PUBLIC_URL", "must be https in production")
		}
	}

	c.StateDir = l.str("STATE_DIR", "/var/lib/interesting-rocks")
	c.DBPath = l.str("DB_PATH", filepath.Join(c.StateDir, "rocks.db"))
	c.DataDir = l.str("DATA_DIR", filepath.Join(c.StateDir, "data"))
	c.ExportDir = l.str("EXPORT_DIR", filepath.Join(c.StateDir, "exports"))
	c.SecretFile = l.str("SECRET_FILE", filepath.Join(c.StateDir, "secret.key"))

	c.OwnerName = l.str("OWNER_NAME", "")
	c.OwnerContactEmail = l.str("OWNER_CONTACT_EMAIL", "")
	c.MailProvider = l.str("MAIL_PROVIDER", "")
	if c.Env == EnvProduction {
		if c.OwnerName == "" {
			l.fail("OWNER_NAME", "required in production")
		}
		if c.OwnerContactEmail == "" {
			l.fail("OWNER_CONTACT_EMAIL", "required in production")
		}
	}

	for _, e := range l.list("REVIEWER_EMAILS", "") {
		c.ReviewerEmails = append(c.ReviewerEmails, strings.ToLower(e))
	}
	for _, e := range l.list("ALERT_EMAILS", "") {
		if _, addr, ok := strings.Cut(e, "@"); !ok || addr == "" || strings.ContainsAny(e, " <>\r\n") {
			l.fail("ALERT_EMAILS", "every entry must be a plain email address")
		}
		c.AlertEmails = append(c.AlertEmails, strings.ToLower(e))
	}
	c.ReviewEmail = strings.ToLower(l.str("REVIEW_EMAIL", ""))
	if c.ReviewEmail != "" {
		local, _, _ := strings.Cut(c.ReviewEmail, "@")
		switch {
		case !strings.HasSuffix(c.ReviewEmail, ReviewDomain):
			l.fail("REVIEW_EMAIL", "must end %s", ReviewDomain)
		case len(local) < 20:
			l.fail("REVIEW_EMAIL", "the part before the @ must be at least 20 characters")
		case c.IsReviewer(c.ReviewEmail):
			l.fail("REVIEW_EMAIL", "must not also be in REVIEWER_EMAILS")
		}
	}

	c.SMTPAddr = l.str("SMTP_ADDR", "")
	c.MailOutboxDir = l.str("MAIL_OUTBOX_DIR", "")
	c.SMTPUser = l.str("SMTP_USER", "")
	c.SMTPPasswordFile = l.str("SMTP_PASSWORD_FILE", "")
	c.MailFrom = l.str("MAIL_FROM", "")
	defTLS := "starttls"
	if c.SMTPAddr != "" && isLoopbackHost(hostOf(c.SMTPAddr)) {
		defTLS = "none"
	}
	c.SMTPTLS = l.str("SMTP_TLS", defTLS)
	switch c.SMTPTLS {
	case "starttls", "tls", "none":
	default:
		l.fail("SMTP_TLS", "%q is not starttls, tls or none", c.SMTPTLS)
	}
	if c.SMTPAddr != "" {
		if c.SMTPTLS == "none" && !isLoopbackHost(hostOf(c.SMTPAddr)) {
			l.fail("SMTP_TLS", "none is accepted only for a loopback SMTP_ADDR")
		}
		if c.SMTPTLS == "none" && c.SMTPUser != "" {
			l.fail("SMTP_USER", "authentication is only attempted over TLS, but SMTP_TLS is none")
		}
		if c.MailFrom == "" {
			l.fail("MAIL_FROM", "required when SMTP_ADDR is set")
		}
	}
	if c.MailFrom != "" {
		if err := checkFrom(c.MailFrom); err != nil {
			l.fail("MAIL_FROM", "%v", err)
		}
	}
	if c.MailOutboxDir != "" && c.Env == EnvProduction {
		l.fail("MAIL_OUTBOX_DIR", "the file mailer is refused in production")
	}

	for _, p := range l.list("TRUSTED_PROXIES", "127.0.0.1,::1") {
		if pre, err := netip.ParsePrefix(p); err == nil {
			c.TrustedProxies = append(c.TrustedProxies, pre.Masked())
		} else if a, err := netip.ParseAddr(p); err == nil {
			c.TrustedProxies = append(c.TrustedProxies, netip.PrefixFrom(a, a.BitLen()))
		} else {
			l.fail("TRUSTED_PROXIES", "%q is not an address or a CIDR", p)
		}
	}
	c.CORSOrigins = l.list("CORS_ORIGINS", "https://localhost,capacitor://localhost,http://localhost")
	c.MinAppVersion = l.str("MIN_APP_VERSION", "")
	c.AppID = l.str("APP_ID", "io.github.edwh.interestingrocks")
	c.AssetlinksPrints = l.list("ASSETLINKS_FINGERPRINTS", "")
	c.AssetlinksDebug = l.str("ASSETLINKS_DEBUG_FINGERPRINT", "")
	c.AppleTeamID = strings.TrimSpace(l.str("APPLE_TEAM_ID", ""))
	if c.AppleTeamID != "" && !isAppleTeamID(c.AppleTeamID) {
		l.fail("APPLE_TEAM_ID", "%q is not an Apple team id (ten capital letters and digits)", c.AppleTeamID)
	}
	c.MaxInflight = l.integer("MAX_INFLIGHT", 32)
	c.MaxDownloads = l.integer("MAX_DOWNLOADS", 16)
	minFree, publish := 1024, "nightly"
	if c.Env == "test" { // a test looks at the status right after its report, on whatever disk it runs
		minFree, publish = 0, "now"
	}
	c.MinFreeMB = l.integer("MIN_FREE_MB", minFree)
	switch v := l.str("STATUS_PUBLISH", publish); v {
	case "nightly":
	case "now":
		c.StatusAtOnce = true
	default:
		l.fail("STATUS_PUBLISH", "%q is neither nightly nor now", v)
	}
	c.RateMailPerHour = l.integer("RATE_MAIL_PER_HOUR", 300)
	c.RateMailSignInShare = l.integer("RATE_MAIL_SIGNIN_SHARE", 80)
	if c.RateMailSignInShare < 1 || c.RateMailSignInShare > 100 {
		l.fail("RATE_MAIL_SIGNIN_SHARE", "must be a percentage from 1 to 100")
	}
	c.RateDevicesPerHour = l.integer("RATE_DEVICES_PER_HOUR", 1000)
	c.ReviewNoticeMinutes = l.integer("REVIEW_NOTICE_MINUTES", 60)
	if c.ReviewNoticeMinutes > 0 && c.ReviewNoticeMinutes < 60 {
		l.fail("REVIEW_NOTICE_MINUTES", "%d is too short: 0 (off) or 60 or more, because review notices go no more than once an hour", c.ReviewNoticeMinutes)
	}
	c.LogLevel = l.str("LOG_LEVEL", "info")
	c.PruneHour = l.integer("PRUNE_HOUR", 3)
	if c.PruneHour > 23 {
		l.fail("PRUNE_HOUR", "must be 0 to 23")
	}
	c.BackupKeep = l.integer("BACKUP_KEEP", 14)
	c.TestClockFile = l.str("ROCKS_TEST_CLOCK_FILE", "")
	if c.TestClockFile != "" && c.Env != EnvTest {
		l.fail("ROCKS_TEST_CLOCK_FILE", "is read only when ROCKS_ENV=test")
	}
	c.TestUnlimited = l.flag("ROCKS_TEST_UNLIMITED")
	if c.TestUnlimited && c.Env != EnvTest {
		l.fail("ROCKS_TEST_UNLIMITED", "is read only when ROCKS_ENV=test")
	}

	c.PhotosEnabled = l.flag("PHOTOS_ENABLED")
	c.PhotoDir = l.str("PHOTO_DIR", filepath.Join(c.StateDir, "photos"))
	c.PhotoBudgetMB = l.integer("PHOTO_BUDGET_MB", 2000)
	c.PhotoMinFreeMB = l.integer("PHOTO_MIN_FREE_MB", 2048)
	c.PhotoAgreement = l.integer("PHOTO_AGREEMENT", 2)
	if c.PhotoAgreement < 1 {
		l.fail("PHOTO_AGREEMENT", "must be 1 or more: the version of the photo agreement in force")
	}
	c.PhotoAgreementMin = l.integer("PHOTO_AGREEMENT_MIN", 1)
	if c.PhotoAgreementMin < 1 || (c.PhotoAgreement >= 1 && c.PhotoAgreementMin > c.PhotoAgreement) {
		l.fail("PHOTO_AGREEMENT_MIN", "must be from 1 to PHOTO_AGREEMENT: the oldest photo agreement still taken")
	}
	c.MaxPhotoUploads = l.integer("MAX_PHOTO_UPLOADS", 2)
	if c.MaxPhotoUploads < 1 {
		l.fail("MAX_PHOTO_UPLOADS", "must be 1 or more")
	}

	c.PlacesEnabled = l.flag("PLACES_ENABLED")
	c.PlaceAgreement = l.integer("PLACE_AGREEMENT", 3)
	if c.PlaceAgreement < 1 {
		l.fail("PLACE_AGREEMENT", "must be 1 or more: the version of the place agreement in force")
	}
	c.PlaceAgreementMin = l.integer("PLACE_AGREEMENT_MIN", 1)
	if c.PlaceAgreementMin < 1 || (c.PlaceAgreement >= 1 && c.PlaceAgreementMin > c.PlaceAgreement) {
		l.fail("PLACE_AGREEMENT_MIN", "must be from 1 to PLACE_AGREEMENT: the oldest place agreement still taken")
	}

	c.CommentsEnabled = l.flag("COMMENTS_ENABLED")
	c.CommentAgreement = l.integer("COMMENT_AGREEMENT", 2)
	if c.CommentAgreement < 1 {
		l.fail("COMMENT_AGREEMENT", "must be 1 or more: the version of the comment agreement in force")
	}
	c.ShowOldUnchecked = l.flag("SHOW_OLD_UNCHECKED")
	c.CommentAgreementMin = l.integer("COMMENT_AGREEMENT_MIN", 1)
	if c.CommentAgreementMin < 1 || (c.CommentAgreement >= 1 && c.CommentAgreementMin > c.CommentAgreement) {
		l.fail("COMMENT_AGREEMENT_MIN", "must be from 1 to COMMENT_AGREEMENT: the oldest comment agreement still taken")
	}

	c.GeographKey = l.str("GEOGRAPH_KEY", "")
	if c.GeographKey != "" && !domainRE.MatchString(c.GeographKey) {
		l.fail("GEOGRAPH_KEY", "%q is not a domain name: a public web page sends its own, never the key Geograph gave", c.GeographKey)
	}
	c.PlacePagesDB = l.str("PLACE_PAGES_DB", "")
	if c.PlacePagesDB != "" && !filepath.IsAbs(c.PlacePagesDB) {
		l.fail("PLACE_PAGES_DB", "%q is not a full path", c.PlacePagesDB)
	}

	if len(l.errs) > 0 {
		return nil, errors.New(strings.Join(l.errs, "\n"))
	}
	return c, nil
}

// checkFrom checks MAIL_FROM: an address, optionally with a display name, with nothing that could add a header.
func checkFrom(v string) error {
	if strings.ContainsAny(v, "\r\n\x00") {
		return errors.New("must not contain a line break")
	}
	if _, err := mail.ParseAddress(v); err != nil {
		return fmt.Errorf("is not like Name <address>: %v", err)
	}
	return nil
}

// Warnings lists optional features that are switched off or misconfigured, one line each.
func (c *Config) Warnings() []string {
	var w []string
	if c.SMTPAddr == "" && c.MailOutboxDir == "" {
		if c.Production() {
			w = append(w, "SMTP_ADDR is not set: sign-in mail cannot be sent and sign-in answers mail_failed")
		} else {
			w = append(w, "SMTP_ADDR and MAIL_OUTBOX_DIR are not set: mail is dropped (logged by kind only)")
		}
	}
	if len(c.AssetlinksPrints) == 0 {
		w = append(w, "ASSETLINKS_FINGERPRINTS is not set: /.well-known/assetlinks.json answers 404 and App Links do not verify")
	}
	if c.AppleTeamID == "" {
		w = append(w, "APPLE_TEAM_ID is not set: /.well-known/apple-app-site-association answers 404 and the sign-in link does not open the iPhone app")
	}
	if len(c.ReviewerEmails) == 0 {
		w = append(w, "REVIEWER_EMAILS is empty: nobody can review")
	}
	if c.MailProvider == "" {
		w = append(w, "MAIL_PROVIDER is not set: the privacy notice shows [MAIL_PROVIDER] where the mail provider's name belongs")
	}
	if c.PhotosEnabled && len(c.ReviewerEmails) == 0 {
		w = append(w, "PHOTOS_ENABLED is on but REVIEWER_EMAILS is empty: photos are taken in and never shown")
	}
	if c.PlacesEnabled && len(c.ReviewerEmails) == 0 {
		w = append(w, "PLACES_ENABLED is on but REVIEWER_EMAILS is empty: new places are taken in and never checked")
	}
	if c.CommentsEnabled && len(c.ReviewerEmails) == 0 {
		w = append(w, "COMMENTS_ENABLED is on but REVIEWER_EMAILS is empty: comments are taken in and never shown")
	}
	if c.PlacePagesDB != "" {
		if f, err := os.Open(c.PlacePagesDB); err != nil {
			w = append(w, "PLACE_PAGES_DB cannot be opened: the pages of places answer 503 until it can")
		} else {
			f.Close()
		}
	}
	if c.ReviewNoticeMinutes > 0 {
		if len(c.ReviewerEmails) == 0 {
			w = append(w, "REVIEW_NOTICE_MINUTES is on but REVIEWER_EMAILS is empty: no review notice is sent")
		}
		if c.SMTPAddr == "" && c.MailOutboxDir == "" {
			w = append(w, "REVIEW_NOTICE_MINUTES is on but SMTP_ADDR is not set: review notices cannot be sent")
		}
	}
	return w
}

// Redacted prints the resolved settings for check-config. Anything that is a secret, an address of a person
// or a path to a credential is replaced by <set> (or <unset>).
func (c *Config) Redacted() string {
	set := func(v string) string {
		if v == "" {
			return "<unset>"
		}
		return "<set>"
	}
	m := map[string]string{
		"ROCKS_ENV":                    c.Env,
		"LISTEN":                       c.Listen,
		"ALLOW_PUBLIC_LISTEN":          strconv.FormatBool(c.AllowPublicListen),
		"PUBLIC_URL":                   c.PublicURL,
		"STATE_DIR":                    c.StateDir,
		"DB_PATH":                      c.DBPath,
		"DATA_DIR":                     c.DataDir,
		"EXPORT_DIR":                   c.ExportDir,
		"SECRET_FILE":                  set(c.SecretFile),
		"OWNER_NAME":                   set(c.OwnerName),
		"OWNER_CONTACT_EMAIL":          set(c.OwnerContactEmail),
		"MAIL_PROVIDER":                c.MailProvider,
		"REVIEWER_EMAILS":              set(strings.Join(c.ReviewerEmails, ",")),
		"ALERT_EMAILS":                 set(strings.Join(c.AlertEmails, ",")),
		"REVIEW_EMAIL":                 set(c.ReviewEmail),
		"SMTP_ADDR":                    c.SMTPAddr,
		"SMTP_TLS":                     c.SMTPTLS,
		"SMTP_USER":                    set(c.SMTPUser),
		"SMTP_PASSWORD_FILE":           set(c.SMTPPasswordFile),
		"MAIL_FROM":                    set(c.MailFrom),
		"MAIL_OUTBOX_DIR":              c.MailOutboxDir,
		"TRUSTED_PROXIES":              fmt.Sprint(c.TrustedProxies),
		"CORS_ORIGINS":                 strings.Join(c.CORSOrigins, ","),
		"MIN_APP_VERSION":              c.MinAppVersion,
		"APP_ID":                       c.AppID,
		"ASSETLINKS_FINGERPRINTS":      fmt.Sprintf("%d set", len(c.AssetlinksPrints)),
		"ASSETLINKS_DEBUG_FINGERPRINT": set(c.AssetlinksDebug),
		"APPLE_TEAM_ID":                set(c.AppleTeamID),
		"MAX_INFLIGHT":                 strconv.Itoa(c.MaxInflight),
		"MAX_DOWNLOADS":                strconv.Itoa(c.MaxDownloads),
		"MIN_FREE_MB":                  strconv.Itoa(c.MinFreeMB),
		"STATUS_PUBLISH":               map[bool]string{true: "now", false: "nightly"}[c.StatusAtOnce],
		"RATE_MAIL_PER_HOUR":           strconv.Itoa(c.RateMailPerHour),
		"RATE_MAIL_SIGNIN_SHARE":       strconv.Itoa(c.RateMailSignInShare),
		"RATE_DEVICES_PER_HOUR":        strconv.Itoa(c.RateDevicesPerHour),
		"REVIEW_NOTICE_MINUTES":        strconv.Itoa(c.ReviewNoticeMinutes),
		"LOG_LEVEL":                    c.LogLevel,
		"PRUNE_HOUR":                   strconv.Itoa(c.PruneHour),
		"BACKUP_KEEP":                  strconv.Itoa(c.BackupKeep),
		"ROCKS_TEST_CLOCK_FILE":        set(c.TestClockFile),
		"ROCKS_TEST_UNLIMITED":         strconv.FormatBool(c.TestUnlimited),
		"PHOTOS_ENABLED":               strconv.FormatBool(c.PhotosEnabled),
		"PHOTO_DIR":                    c.PhotoDir,
		"PHOTO_BUDGET_MB":              strconv.Itoa(c.PhotoBudgetMB),
		"PHOTO_MIN_FREE_MB":            strconv.Itoa(c.PhotoMinFreeMB),
		"PHOTO_AGREEMENT":              strconv.Itoa(c.PhotoAgreement),
		"PHOTO_AGREEMENT_MIN":          strconv.Itoa(c.PhotoAgreementMin),
		"MAX_PHOTO_UPLOADS":            strconv.Itoa(c.MaxPhotoUploads),
		"PLACES_ENABLED":               strconv.FormatBool(c.PlacesEnabled),
		"PLACE_AGREEMENT":              strconv.Itoa(c.PlaceAgreement),
		"PLACE_AGREEMENT_MIN":          strconv.Itoa(c.PlaceAgreementMin),
		"COMMENTS_ENABLED":             strconv.FormatBool(c.CommentsEnabled),
		"COMMENT_AGREEMENT":            strconv.Itoa(c.CommentAgreement),
		"COMMENT_AGREEMENT_MIN":        strconv.Itoa(c.CommentAgreementMin),
		"SHOW_OLD_UNCHECKED":           strconv.FormatBool(c.ShowOldUnchecked),
		"PLACE_PAGES_DB":               c.PlacePagesDB,
		"GEOGRAPH_KEY":                 c.GeographKey,
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	for _, k := range keys {
		b.WriteString(k + "=" + m[k] + "\n")
	}
	return b.String()
}

// Prepare makes sure the state folder is writable, creates the data and export folders, and reads the secret
// (creating it with mode 0600 if it is missing). It returns the secret.
func (c *Config) Prepare() ([]byte, error) {
	if err := os.MkdirAll(c.StateDir, 0o700); err != nil {
		return nil, fmt.Errorf("STATE_DIR: cannot use %s: %w", c.StateDir, err)
	}
	probe, err := os.CreateTemp(c.StateDir, ".writable-*")
	if err != nil {
		return nil, fmt.Errorf("STATE_DIR: %s is not writable: %w", c.StateDir, err)
	}
	probe.Close()
	os.Remove(probe.Name())
	for _, d := range []string{c.DataDir, c.ExportDir} {
		if d == "" {
			continue
		}
		if err := os.MkdirAll(d, 0o755); err != nil {
			return nil, fmt.Errorf("STATE_DIR: cannot make %s: %w", d, err)
		}
	}
	if c.PhotosEnabled {
		for _, d := range []string{filepath.Join(c.PhotoDir, "files"), filepath.Join(c.PhotoDir, "tmp")} {
			if err := os.MkdirAll(d, 0o700); err != nil {
				return nil, fmt.Errorf("PHOTO_DIR: cannot make %s: %w", d, err)
			}
			probe, err := os.CreateTemp(d, ".writable-*")
			if err != nil {
				return nil, fmt.Errorf("PHOTO_DIR: %s is not writable: %w", d, err)
			}
			probe.Close()
			os.Remove(probe.Name())
		}
	}
	b, err := os.ReadFile(c.SecretFile)
	switch {
	case err == nil:
		if len(b) < 32 {
			return nil, fmt.Errorf("SECRET_FILE: %s holds %d bytes; it needs at least 32 (delete it to make a new one)", c.SecretFile, len(b))
		}
		return b, nil
	case errors.Is(err, os.ErrNotExist):
		secret := make([]byte, 32)
		if _, err := rand.Read(secret); err != nil {
			return nil, err
		}
		f, err := os.OpenFile(c.SecretFile, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return nil, fmt.Errorf("SECRET_FILE: cannot create %s: %w", c.SecretFile, err)
		}
		if _, err := f.Write(secret); err != nil {
			f.Close()
			return nil, err
		}
		return secret, f.Close()
	default:
		return nil, fmt.Errorf("SECRET_FILE: cannot read %s: %w", c.SecretFile, err)
	}
}
