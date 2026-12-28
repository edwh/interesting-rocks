package mail_test

import (
	"html"
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/webtext"
)

// The review notice (design server.md 8.6, decision I-40): the same layout as the other mails, counts only.

const noticeLink = "https://rocks.example.org/review"

func TestReviewNoticeMail(t *testing.T) {
	t.Run("SV-MAIL-42 the review notice is made from the one layout: both parts, well formed, the subject as title, a hidden preview, the review link as button, as text and on a line of its own, the footer, no code box, nothing fetched [REQ-10]", func(t *testing.T) {
		mail.SetOperator("Hibbert IT Services")
		t.Cleanup(func() { mail.SetOperator("") })
		m := mail.ReviewNotice("Owner@Example.org", noticeLink, mail.NoticeCounts{NewItems: 2, NewSuggestions: 1, Items: 7, Suggestions: 1})
		if m.Kind != mail.KindNotice || mail.KindNotice != "review_notice" || m.To != "owner@example.org" {
			t.Fatalf("kind %q to %q", m.Kind, m.To)
		}
		if strings.Contains(m.Text, "<") || !strings.HasSuffix(m.Text, "\n") || strings.Contains(m.Text, "\r") {
			t.Errorf("plain part:\n%s", m.Text)
		}
		tags, css := scan(t, m.HTML)
		if err := wellFormed(tags); err != nil {
			t.Fatalf("HTML: %v", err)
		}
		var h1, anchors int
		for _, tg := range tags {
			if tg.closing {
				continue
			}
			switch {
			case tg.name == "img" && tg.attrs["src"] == "cid:"+mail.LogoID:
				continue // the logo, inside the mail
			case tg.name == "html" && tg.attrs["lang"] != "en-GB":
				t.Errorf("lang %q", tg.attrs["lang"])
			case tg.name == "h1":
				h1++
			case tg.name == "a" && tg.attrs["href"] == noticeLink:
				anchors++
			case tg.name == "a" && tg.attrs["href"] != "https://rocks.example.org/privacy":
				t.Errorf("a link that is not the review page or the privacy notice: %q", tg.attrs["href"])
			case tg.name == "img" || tg.name == "script" || tg.name == "link" || tg.name == "iframe":
				t.Errorf("a <%s>", tg.name)
			}
			if _, ok := tg.attrs["src"]; ok {
				t.Errorf("<%s src>", tg.name)
			}
		}
		if h1 != 1 || anchors != 2 {
			t.Errorf("%d h1, %d anchors to the review page (want the button and the link as text)", h1, anchors)
		}
		if regexp.MustCompile(`(?i)url\(|@import|@font-face`).MatchString(css) {
			t.Error("the style sheet reaches for something")
		}
		if !strings.Contains(m.HTML, "<title>"+html.EscapeString(m.Subject)+"</title>") {
			t.Error("the title is not the subject")
		}
		preview := webtext.Get("mail.notice.preview")
		i := strings.Index(m.HTML, html.EscapeString(preview))
		if i < 0 || !strings.Contains(m.HTML[strings.LastIndex(m.HTML[:i], "<div"):i], "display:none") {
			t.Errorf("no hidden preview line %q", preview)
		}
		if !strings.Contains(m.Text, "\n"+noticeLink+"\n") || !strings.Contains(visible(m.HTML), noticeLink) {
			t.Errorf("the link is not in both parts:\n%s", m.Text)
		}
		if strings.Contains(m.HTML, "letter-spacing:0.3em") {
			t.Error("a code box in a mail with no code")
		}
		for _, part := range []string{m.Text, visible(m.HTML)} {
			if !strings.Contains(part, "Interesting Rocks is run by Hibbert IT Services.") || !strings.Contains(part, webtext.Get("page.home.privacy")) {
				t.Errorf("no footer in:\n%s", part)
			}
		}
		if !strings.Contains(m.Text, "https://rocks.example.org/privacy") {
			t.Error("no privacy address in the plain part")
		}
		if _, _, err := mail.Build("Interesting Rocks <rocks@example.org>", m, t0, "rocks.example.org"); err != nil {
			t.Fatalf("Build: %v", err)
		}
	})

	t.Run("SV-MAIL-43 the subject carries the number of new things; the words say how many are new and how many wait in all, report items and suggestions apart only where there are both, in the catalogue's words and in the same order in both parts [REQ-10]", func(t *testing.T) {
		cases := []struct {
			c                 mail.NoticeCounts
			subject, new, all string
		}{
			{mail.NoticeCounts{NewItems: 1, Items: 1},
				webtext.Plural("mail.notice.subject", 1), webtext.Plural("mail.notice.items", 1), webtext.Plural("mail.notice.items", 1)},
			{mail.NoticeCounts{NewItems: 2, NewSuggestions: 1, Items: 7, Suggestions: 1},
				webtext.Plural("mail.notice.subject", 3),
				webtext.Format("mail.notice.and", "first", webtext.Plural("mail.notice.items", 2), "second", webtext.Plural("mail.notice.suggestions", 1)),
				webtext.Format("mail.notice.and", "first", webtext.Plural("mail.notice.items", 7), "second", webtext.Plural("mail.notice.suggestions", 1))},
			{mail.NoticeCounts{NewSuggestions: 2, Items: 4, Suggestions: 3},
				webtext.Plural("mail.notice.subject", 2), webtext.Plural("mail.notice.suggestions", 2),
				webtext.Format("mail.notice.and", "first", webtext.Plural("mail.notice.items", 4), "second", webtext.Plural("mail.notice.suggestions", 3))},
			{mail.NoticeCounts{NewItems: 1, Items: 5},
				webtext.Plural("mail.notice.subject", 1), webtext.Plural("mail.notice.items", 1), webtext.Plural("mail.notice.items", 5)},
		}
		for _, tc := range cases {
			m := mail.ReviewNotice("owner@example.org", noticeLink, tc.c)
			if m.Subject != tc.subject {
				t.Errorf("%+v: subject %q, want %q", tc.c, m.Subject, tc.subject)
			}
			intro := webtext.Format("mail.notice.new", "what", tc.new) + " " + webtext.Format("mail.notice.total", "what", tc.all)
			want := []string{webtext.Get("mail.name"), webtext.Get("mail.notice.heading"), intro, webtext.Get("mail.notice.lasts"), webtext.Get("mail.notice.unasked")}
			plain, vis := spaces.ReplaceAllString(m.Text, " "), visible(m.HTML)
			at, ht := 0, 0
			for _, s := range want {
				pi, hi := strings.Index(plain[at:], s), strings.Index(vis[ht:], s)
				if pi < 0 || hi < 0 {
					t.Errorf("%+v: %q missing from the plain part (%v) or the HTML (%v)\nplain: %s\nhtml: %s", tc.c, s, pi < 0, hi < 0, plain, vis)
					break
				}
				at, ht = at+pi+len(s), ht+hi+len(s)
			}
			if !strings.Contains(vis, webtext.Get("mail.notice.button")) {
				t.Errorf("no button text")
			}
			if tc.c.Suggestions == 0 && strings.Contains(m.Text, webtext.Plural("mail.notice.suggestions", 0)) {
				t.Errorf("%+v: suggestions named although there are none:\n%s", tc.c, m.Text)
			}
			for _, part := range []string{m.Subject, m.Text, vis} {
				if strings.Contains(part, "!") || strings.Contains(part, "{") {
					t.Errorf("an exclamation mark or an unfilled value in %q", part)
				}
			}
		}
	})
}
