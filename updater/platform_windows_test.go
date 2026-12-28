package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// In CI inspect the actual per-user installer and unpack the actual portable
// asset, without running either one or touching the user's application.
func TestWindowsPackages(t *testing.T) {
	version := os.Getenv("ZHITU_WINDOWS_FIXTURE_VERSION")
	if version == "" {
		t.Skip("run after packaging")
	}
	root, err := filepath.Abs("../release/windows")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{setupEXE, portableZIP} {
		work := t.TempDir()
		if err = os.Link(filepath.Join(root, name), filepath.Join(work, name)); err != nil {
			b, err := os.ReadFile(filepath.Join(root, name))
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(filepath.Join(work, name), b, 0600); err != nil {
				t.Fatal(err)
			}
		}
		v := installation{kind: "windows", file: name}
		if name == portableZIP {
			v.kind = "portable"
		}
		if err = v.prepare(context.Background(), work, version); err != nil {
			t.Fatal(name, err)
		}
		if v.kind == "portable" {
			dest := t.TempDir()
			put(t, filepath.Join(dest, "个人导图.xmind"), "user")
			if err := v.portable.replace(work, dest, func() error {
				if versionOf(filepath.Join(dest, "Zhitu.exe")) != version {
					return badRelease
				}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			expectFile(t, filepath.Join(dest, "个人导图.xmind"), "user")
			// Exercise the real GUI-subsystem helper with the same anonymous
			// pipes used by Electron. Same-version installs fail before network IO.
			cmd := exec.Command(filepath.Join(dest, "resources", "zhitu-update.exe"), "--install", version, hash(nil))
			output, err := cmd.Output()
			var exit *exec.ExitError
			if !errors.As(err, &exit) || exit.ExitCode() != 1 || string(output) != "{\"stage\":\"error\",\"message\":\""+badRelease.Error()+"\"}\n" {
				t.Fatalf("unexpected helper response: %s %v", output, err)
			}
		}
	}
}
