// Package deploy holds the deployment files of the server (the systemd units, the example settings, the proxy
// examples and deploy.sh). These tests check them without a machine: nothing here deploys, connects anywhere or
// sends mail.
package deploy

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"

	"interestingrocks/internal/config"
)

// skipUnless skips with a stated reason when a condition does not hold (testing.md 2.2: the one way to skip).
func skipUnless(t *testing.T, cond bool, reason string) {
	t.Helper()
	if !cond {
		t.Skipf("SKIPPED: %s", reason)
	}
}

func haveTool(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}

// stubPath makes a folder of commands that must never run in a dry run. Each one records its name in the log
// file and fails. It returns the PATH to use (stubs first) and the log file.
func stubPath(t *testing.T) (string, string) {
	t.Helper()
	dir := t.TempDir()
	log := filepath.Join(t.TempDir(), "called.log")
	for _, name := range []string{"ssh", "scp", "rsync", "go", "systemctl", "sudo", "curl", "systemd-run"} {
		script := "#!/bin/sh\necho " + name + " \"$@\" >> '" + log + "'\nexit 97\n"
		if err := os.WriteFile(filepath.Join(dir, name), []byte(script), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return dir + string(os.PathListSeparator) + os.Getenv("PATH"), log
}

type run struct {
	code   int
	out    string
	called string
}

func deploy(t *testing.T, args ...string) run {
	t.Helper()
	path, log := stubPath(t)
	cmd := exec.Command("bash", append([]string{"deploy.sh"}, args...)...)
	cmd.Env = append(os.Environ(), "PATH="+path)
	out, err := cmd.CombinedOutput()
	code := 0
	if ee, ok := err.(*exec.ExitError); ok {
		code = ee.ExitCode()
	} else if err != nil {
		t.Fatal(err)
	}
	called, _ := os.ReadFile(log)
	return run{code: code, out: string(out), called: string(called)}
}

// dataSet writes a data folder like the build's: a manifest naming two gzip files with their sizes and hashes.
func dataSet(t *testing.T, corrupt bool) string {
	t.Helper()
	dir := t.TempDir()
	files := map[string][]byte{
		"places-2026-11-30.0.6c13c002.db.gz":  []byte("\x1f\x8b fake database"),
		"places-2026-11-30.0.6c13c002.pts.gz": []byte("\x1f\x8b fake points"),
	}
	entry := func(name string) map[string]any {
		sum := sha256.Sum256(files[name])
		return map[string]any{"file": name, "gzipBytes": len(files[name]), "gzipSha256": hex.EncodeToString(sum[:])}
	}
	db := entry("places-2026-11-30.0.6c13c002.db.gz")
	db["sha256"] = strings.Repeat("ab", 32) // of the database unpacked
	m := map[string]any{"format": 1, "dataVersion": "2026-11-30.0.6c13c002", "db": db, "points": entry("places-2026-11-30.0.6c13c002.pts.gz")}
	b, _ := json.MarshalIndent(m, "", "  ")
	os.WriteFile(filepath.Join(dir, "manifest.json"), b, 0o644)
	for n, c := range files {
		if corrupt && strings.HasSuffix(n, ".pts.gz") {
			c = append(c, 'x')
		}
		os.WriteFile(filepath.Join(dir, n), c, 0o644)
	}
	return dir
}

func fakeBinary(t *testing.T) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "rocks-server")
	os.WriteFile(p, []byte("#!/bin/sh\necho stub\n"), 0o755)
	return p
}

func TestDeployScript(t *testing.T) {
	t.Run("SV-DEPLOY-01 TestDeploy_DryRunTouchesNothing: a dry run with every option calls no ssh, scp, rsync, systemctl, sudo, curl or go [REQ-17]", func(t *testing.T) {
		r := deploy(t, "--dry-run", "--host", "deploy@rocks.example.invalid", "--binary", fakeBinary(t), "--data", dataSet(t, false), "--place-pages")
		if r.code != 0 {
			t.Fatalf("exit %d\n%s", r.code, r.out)
		}
		if r.called != "" {
			t.Fatalf("a dry run ran: %s", r.called)
		}
		r = deploy(t, "--dry-run", "--host", "deploy@rocks.example.invalid")
		if r.code != 0 || r.called != "" {
			t.Fatalf("dry run that would build: exit %d, called %q\n%s", r.code, r.called, r.out)
		}
	})

	t.Run("SV-PLPAGE-40 with --place-pages the places database is unpacked on the host, checked against the manifest and moved into place after the data; without it nothing is said of it [REQ-17][REQ-03]", func(t *testing.T) {
		r := deploy(t, "--dry-run", "--host", "deploy@rocks.example.invalid", "--binary", fakeBinary(t), "--data", dataSet(t, false), "--place-pages")
		at := strings.Index(r.out, "DRY RUN: step 7")
		if r.code != 0 || at < strings.Index(r.out, "manifest.json.new") {
			t.Fatalf("exit %d\n%s", r.code, r.out)
		}
		last := -1
		for _, want := range []string{"gunzip -c /var/lib/interesting-rocks/data/places-2026-11-30.0.6c13c002.db.gz > /var/lib/interesting-rocks/place-pages/places.db.new",
			strings.Repeat("ab", 32) + "  /var/lib/interesting-rocks/place-pages/places.db.new", "sha256sum --check", "mv -f /var/lib/interesting-rocks/place-pages/places.db.new /var/lib/interesting-rocks/place-pages/places.db"} {
			i := strings.Index(r.out[at:], want)
			if i <= last {
				t.Errorf("%q missing or out of order", want)
			}
			last = i
		}
		if r := deploy(t, "--dry-run", "--host", "deploy@rocks.example.invalid", "--binary", fakeBinary(t), "--data", dataSet(t, false)); strings.Contains(r.out, "step 7") {
			t.Error("step 7 without --place-pages")
		}
	})

	t.Run("SV-DEPLOY-02 TestDeploy_DryRunPrintsEveryStep: each of the six steps and each remote command is printed prefixed DRY RUN [REQ-17]", func(t *testing.T) {
		r := deploy(t, "--dry-run", "--host", "deploy@rocks.example.invalid", "--binary", fakeBinary(t), "--data", dataSet(t, false))
		for _, want := range []string{
			"DRY RUN: step 1", "DRY RUN: step 2", "DRY RUN: step 3", "DRY RUN: step 4", "DRY RUN: step 5", "DRY RUN: step 6",
			"rocks-server.prev", "daemon-reload", "check-config", "systemctl restart interesting-rocks", "/v1/health",
			"places-2026-11-30.0.6c13c002.db.gz", "manifest.json",
		} {
			if !strings.Contains(r.out, want) {
				t.Errorf("dry run output lacks %q", want)
			}
		}
		// The manifest is copied after every other file.
		last := strings.LastIndex(r.out, "manifest.json")
		if last < strings.LastIndex(r.out, ".pts.gz") || last < strings.LastIndex(r.out, ".db.gz") {
			t.Error("the manifest is not copied last")
		}
		sc := bufio.NewScanner(strings.NewReader(r.out))
		for sc.Scan() {
			line := sc.Text()
			if line != "" && !strings.HasPrefix(line, "DRY RUN: ") && !strings.HasPrefix(line, "deploy.sh: ") {
				t.Errorf("a line that is neither a step nor a note: %q", line)
			}
		}
		r = deploy(t, "--dry-run", "--host", "deploy@rocks.example.invalid")
		if !strings.Contains(r.out, "CGO_ENABLED=0") || !strings.Contains(r.out, "go build -trimpath") || strings.Contains(r.out, "DRY RUN: step 6") {
			t.Errorf("without --binary the build is printed, and without --data there is no step 6:\n%s", r.out)
		}
	})

	t.Run("SV-DEPLOY-03 TestDeploy_MissingArgumentsRefused: no host, an unsafe host, an unknown option, a missing binary, a data folder without a manifest or with a file that does not match it [REQ-17]", func(t *testing.T) {
		bin := fakeBinary(t)
		cases := []struct {
			name string
			args []string
		}{
			{"no host", []string{"--dry-run"}},
			{"host that is an option", []string{"--dry-run", "--host", "-oProxyCommand=touch /tmp/x"}},
			{"host with a space", []string{"--dry-run", "--host", "a b@c"}},
			{"unknown option", []string{"--dry-run", "--host", "u@h", "--force"}},
			{"option without value", []string{"--dry-run", "--host"}},
			{"missing binary", []string{"--dry-run", "--host", "u@h", "--binary", "/nonexistent/rocks-server"}},
			{"no manifest", []string{"--dry-run", "--host", "u@h", "--binary", bin, "--data", t.TempDir()}},
			{"file not as the manifest says", []string{"--dry-run", "--host", "u@h", "--binary", bin, "--data", dataSet(t, true)}},
			{"bad arch", []string{"--dry-run", "--host", "u@h", "--arch", "mips"}},
			{"place pages without data", []string{"--dry-run", "--host", "u@h", "--binary", bin, "--place-pages"}},
		}
		for _, c := range cases {
			r := deploy(t, c.args...)
			if r.code == 0 {
				t.Errorf("%s: accepted\n%s", c.name, r.out)
			}
			if r.called != "" {
				t.Errorf("%s: ran %s", c.name, r.called)
			}
		}
		if r := deploy(t, "--help"); r.code != 0 || !strings.Contains(r.out, "--dry-run") {
			t.Errorf("--help: %d %s", r.code, r.out)
		}
	})

	t.Run("SV-DEPLOY-04 TestDeploy_ScriptPassesBashN: deploy.sh parses, and passes shellcheck [REQ-17]", func(t *testing.T) {
		if out, err := exec.Command("bash", "-n", "deploy.sh").CombinedOutput(); err != nil {
			t.Fatalf("bash -n: %v\n%s", err, out)
		}
		skipUnless(t, haveTool("shellcheck"), "shellcheck is not installed")
		if out, err := exec.Command("shellcheck", "-s", "bash", "deploy.sh").CombinedOutput(); err != nil {
			t.Fatalf("shellcheck: %v\n%s", err, out)
		}
	})
}

// unitLines reads a unit file's assignments as "Key=Value" lines.
func unitLines(t *testing.T, name string) map[string]bool {
	t.Helper()
	b, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]bool{}
	for _, l := range strings.Split(string(b), "\n") {
		l = strings.TrimSpace(l)
		if l != "" && !strings.HasPrefix(l, "#") && !strings.HasPrefix(l, "[") {
			out[l] = true
		}
	}
	return out
}

func TestUnits(t *testing.T) {
	hardening := []string{
		"NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "PrivateDevices=yes",
		"ProtectKernelTunables=yes", "ProtectKernelModules=yes", "ProtectKernelLogs=yes", "ProtectControlGroups=yes",
		"ProtectClock=yes", "ProtectHostname=yes", "ProtectProc=invisible", "ProcSubset=pid", "RestrictNamespaces=yes",
		"RestrictRealtime=yes", "RestrictSUIDSGID=yes", "LockPersonality=yes", "MemoryDenyWriteExecute=yes",
		"SystemCallArchitectures=native", "SystemCallFilter=@system-service", "SystemCallFilter=~@privileged @resources",
		"CapabilityBoundingSet=", "AmbientCapabilities=", "ReadWritePaths=/var/lib/interesting-rocks", "User=rocks", "Group=rocks",
		"UMask=0027", "StateDirectory=interesting-rocks", "EnvironmentFile=/etc/interesting-rocks/server.env",
	}

	t.Run("SV-DEPLOY-10 TestUnit_HardeningLinesPresent: the server unit carries every hardening and sizing line of design section 15 [REQ-17]", func(t *testing.T) {
		have := unitLines(t, "interesting-rocks.service")
		want := append(append([]string{}, hardening...),
			"ExecStart=/usr/local/bin/rocks-server serve", "Restart=on-failure", "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX",
			"Environment=GOMEMLIMIT=256MiB GOMAXPROCS=1", "MemoryHigh=300M", "MemoryMax=400M", "TasksMax=64", "LimitNOFILE=2048",
			"LoadCredential=smtp-password:/etc/interesting-rocks/smtp-password", "TimeoutStopSec=25")
		for _, l := range want {
			if !have[l] {
				t.Errorf("missing %q", l)
			}
		}
	})

	t.Run("SV-DEPLOY-11 the backup unit is as hardened, has no network, runs rocks-server backup, and its timer fires daily at 02:30 [REQ-17]", func(t *testing.T) {
		have := unitLines(t, "rocks-backup.service")
		for _, l := range hardening {
			if l == "UMask=0027" {
				l = "UMask=0077"
			}
			if !have[l] {
				t.Errorf("missing %q", l)
			}
		}
		for _, l := range []string{"Type=oneshot", "ExecStart=/usr/local/bin/rocks-server backup", "PrivateNetwork=yes", "RestrictAddressFamilies=AF_UNIX"} {
			if !have[l] {
				t.Errorf("missing %q", l)
			}
		}
		if timer := unitLines(t, "rocks-backup.timer"); !timer["OnCalendar=*-*-* 02:30:00"] || !timer["Persistent=true"] {
			t.Error("timer")
		}
	})

	t.Run("SV-DEPLOY-12 systemd-analyze verify accepts the units (with the program path pointed at an existing file) [REQ-17]", func(t *testing.T) {
		skipUnless(t, haveTool("systemd-analyze"), "systemd-analyze is not installed")
		dir := t.TempDir()
		for _, name := range []string{"interesting-rocks.service", "rocks-backup.service", "rocks-backup.timer"} {
			b, _ := os.ReadFile(name)
			s := strings.ReplaceAll(string(b), "/usr/local/bin/rocks-server", "/bin/true")
			os.WriteFile(filepath.Join(dir, name), []byte(s), 0o644)
		}
		cmd := exec.Command("systemd-analyze", "verify", "--man=no",
			filepath.Join(dir, "interesting-rocks.service"), filepath.Join(dir, "rocks-backup.service"), filepath.Join(dir, "rocks-backup.timer"))
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("systemd-analyze verify: %v\n%s", err, out)
		}
		// Lines about other units of this machine (unreadable system files) are not ours; any line naming one of
		// ours is a problem (an unknown key, a bad value).
		for _, l := range strings.Split(string(out), "\n") {
			if strings.Contains(l, "interesting-rocks.") || strings.Contains(l, "rocks-backup.") || strings.Contains(l, dir) {
				t.Errorf("systemd-analyze: %s", l)
			}
		}
	})

	t.Run("SV-DEPLOY-13 the systemd-analyze check catches a broken unit (so the check above means something) [REQ-17]", func(t *testing.T) {
		skipUnless(t, haveTool("systemd-analyze"), "systemd-analyze is not installed")
		dir := t.TempDir()
		b, _ := os.ReadFile("interesting-rocks.service")
		s := strings.ReplaceAll(string(b), "/usr/local/bin/rocks-server", "/bin/true")
		s = strings.Replace(s, "NoNewPrivileges=yes", "NoNewPrivileges=yes\nProtectEverything=yes", 1)
		os.WriteFile(filepath.Join(dir, "interesting-rocks.service"), []byte(s), 0o644)
		out, _ := exec.Command("systemd-analyze", "verify", "--man=no", filepath.Join(dir, "interesting-rocks.service")).CombinedOutput()
		if !strings.Contains(string(out), "ProtectEverything") {
			t.Fatalf("an unknown key was not reported: %s", out)
		}
	})
}

var envLine = regexp.MustCompile(`^([A-Z][A-Z0-9_]*)=(.*)$`)

func TestEnvExample(t *testing.T) {
	t.Run("SV-DEPLOY-20 TestEnvExample_ListsEveryVariable: the example names every variable config reads, no other, once each, with no value [REQ-17]", func(t *testing.T) {
		var mu sync.Mutex
		read := map[string]bool{}
		config.Load(func(k string) string {
			mu.Lock()
			read[k] = true
			mu.Unlock()
			return ""
		})
		b, err := os.ReadFile("server.env.example")
		if err != nil {
			t.Fatal(err)
		}
		listed := map[string]int{}
		for _, l := range strings.Split(string(b), "\n") {
			if strings.TrimSpace(l) == "" || strings.HasPrefix(l, "#") {
				continue
			}
			m := envLine.FindStringSubmatch(l)
			if m == nil {
				t.Errorf("not a NAME= line: %q", l)
				continue
			}
			if m[2] != "" {
				t.Errorf("%s has a value in the example", m[1])
			}
			listed[m[1]]++
		}
		var missing, extra []string
		for k := range read {
			if listed[k] == 0 {
				missing = append(missing, k)
			}
		}
		for k, n := range listed {
			if !read[k] {
				extra = append(extra, k)
			}
			if n > 1 {
				t.Errorf("%s listed %d times", k, n)
			}
		}
		sort.Strings(missing)
		sort.Strings(extra)
		if len(missing) > 0 || len(extra) > 0 {
			t.Fatalf("config reads but the example lacks %v; the example lists but config never reads %v", missing, extra)
		}
		if len(read) < 30 {
			t.Fatalf("only %d variables read: is config.Load reading through its argument?", len(read))
		}
	})
}

func TestProxyExamples(t *testing.T) {
	t.Run("SV-DEPLOY-30 the proxy examples keep no client address and no query in their logs, overwrite X-Forwarded-For, and do not compress the data files [REQ-14][REQ-17]", func(t *testing.T) {
		ng, _ := os.ReadFile("nginx.conf.example")
		n := string(ng)
		format := regexp.MustCompile(`log_format rocks '([^']*)'`).FindStringSubmatch(n)
		if format == nil || strings.Contains(format[1], "remote_addr") || strings.Contains(format[1], "$request ") || strings.Contains(format[1], "$request_uri") || strings.Contains(format[1], "$args") {
			t.Errorf("nginx log format: %v", format)
		}
		if strings.Contains(n, "$proxy_add_x_forwarded_for") || strings.Count(n, "proxy_set_header X-Forwarded-For $remote_addr;") != strings.Count(n, "    location ") {
			t.Error("nginx must overwrite X-Forwarded-For in every location")
		}
		if strings.Contains(n, "application/gzip") && !strings.Contains(n, "not application/gzip") {
			t.Error("nginx compresses gzip files")
		}
		if !strings.Contains(n, "proxy_read_timeout 600s") || !strings.Contains(n, "proxy_buffering off") {
			t.Error("nginx data location")
		}
		cd, _ := os.ReadFile("Caddyfile.example")
		c := string(cd)
		for _, want := range []string{"request>remote_ip delete", "request>client_ip delete", "request>headers delete", "delete t", "roll_keep 14", "max_size 300KB"} {
			if !strings.Contains(c, want) {
				t.Errorf("Caddyfile lacks %q", want)
			}
		}
	})

	t.Run("SV-PHOTO-25 the proxy examples let a photo upload through: /v1/photos alone may send 9 MB over 120 s, every other path stays at 300 KB, and every path reaches the server [REQ-22][REQ-17]", func(t *testing.T) {
		cd, _ := os.ReadFile("Caddyfile.example")
		c := string(cd)
		// Two request_body handlers would both apply to an upload, the smaller cap winning: the 300 KB one must leave
		// /v1/photos out by its matcher.
		small := regexp.MustCompile(`(?m)^\s*@(\w+) not path /v1/photos\s*$`).FindStringSubmatch(c)
		if small == nil {
			t.Fatal("Caddyfile: no matcher that leaves out /v1/photos")
		}
		if !regexp.MustCompile(`request_body @` + small[1] + ` \{\s*max_size 300KB\s*\}`).MatchString(c) {
			t.Error("Caddyfile: the 300 KB cap is not under that matcher")
		}
		if !regexp.MustCompile(`request_body /v1/photos \{\s*max_size 9MB\s*\}`).MatchString(c) {
			t.Error("Caddyfile: no 9 MB cap for /v1/photos")
		}
		if n := len(regexp.MustCompile(`(?m)^\s*request_body `).FindAllString(c, -1)); n != 2 {
			t.Errorf("Caddyfile: %d request_body handlers, want the two", n)
		}
		if strings.Count(c, "reverse_proxy ") != 1 || strings.Contains(c, "handle_path") || strings.Contains(c, "\thandle ") {
			t.Error("Caddyfile: every path must go to the one reverse_proxy (/photos/*, /rules and the rest)")
		}

		ng, _ := os.ReadFile("nginx.conf.example")
		n := string(ng)
		up := regexp.MustCompile(`(?s)location = /v1/photos \{(.*?)\n    \}`).FindStringSubmatch(n)
		if up == nil {
			t.Fatal("nginx: no location = /v1/photos")
		}
		for _, want := range []string{"client_max_body_size 9m;", "client_body_timeout 120s;", "proxy_pass http://127.0.0.1:8480;", "proxy_set_header X-Forwarded-Proto $scheme;"} {
			if !strings.Contains(up[1], want) {
				t.Errorf("nginx upload location lacks %q", want)
			}
		}
		if !strings.Contains(n, "client_max_body_size 300k;") || !strings.Contains(n, "    location / {") {
			t.Error("nginx: the 300 KB cap or the catch-all location (which takes /photos/ and /rules) is gone")
		}
	})
}
