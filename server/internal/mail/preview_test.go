package mail_test

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"interestingrocks/internal/mail"
)

// TestMailPreview writes each mail with sample values into $MAIL_PREVIEW_DIR (HTML and text), for
// scripts/app/mail-preview.mjs to photograph. It does nothing when the variable is not set.
func TestMailPreview(t *testing.T) {
	dir := os.Getenv("MAIL_PREVIEW_DIR")
	if dir == "" {
		t.Skip("MAIL_PREVIEW_DIR is not set")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	logo, err := os.ReadFile("templates/logo.png")
	if err != nil {
		t.Fatal(err)
	}
	mail.SetOperator("Hibbert IT Services")
	defer mail.SetOperator("")
	const token = "Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"
	for name, m := range map[string]mail.Message{
		"signin": mail.SignIn("a@example.org", "https://rocks.example.org/signin?t="+token),
		"review": mail.Review("a@example.org", "https://rocks.example.org/review/session?t="+token),
		"delete": mail.Deletion("a@example.org", "https://rocks.example.org/account/delete/confirm?t="+token, "483920"),
	} {
		// a browser has no mail to take the logo from
		page := strings.Replace(m.HTML, "cid:"+mail.LogoID, "data:image/png;base64,"+base64.StdEncoding.EncodeToString(logo), 1)
		for ext, body := range map[string]string{".html": page, ".txt": m.Text} {
			if err := os.WriteFile(filepath.Join(dir, name+ext), []byte(body), 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}
