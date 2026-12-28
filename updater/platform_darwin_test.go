//go:build cgo

package main

import (
	"archive/zip"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestMacSwapAndRecovery(t *testing.T) {
	root := t.TempDir()
	old := filepath.Join(root, "枝图.app")
	next := filepath.Join(root, "staged", "枝图.app")
	a, b := filepath.Join(old, "binary"), filepath.Join(next, "binary")
	put(t, a, "old")
	put(t, b, "new")
	if err := replaceMac(old, next, func() error {
		expectFile(t, a, "new")
		expectFile(t, b, "old")
		return errors.New("launch failed")
	}); err == nil {
		t.Fatal("failed launch accepted")
	}
	expectFile(t, a, "old")
	expectFile(t, b, "new")
	if err := replaceMac(old, next, func() error { return nil }); err != nil {
		t.Fatal(err)
	}
	expectFile(t, a, "new")
	expectFile(t, b, "old")
	if err := verifyBundle(context.Background(), old, "ABCDE12345", "1.7.0"); err == nil {
		t.Fatal("unsigned bundle accepted")
	}
}

// Optional read-only local check with a known notarized app. Never installs
// or runs the fixture and requires neither signing credentials nor a service.
func TestNotarizedMacFixture(t *testing.T) {
	app := os.Getenv("ZHITU_NOTARIZED_FIXTURE")
	if app == "" {
		t.Skip("optional signed application fixture")
	}
	work := t.TempDir()
	zipPath := filepath.Join(work, "app.zip")
	if err := exec.Command("/usr/bin/ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", app, zipPath).Run(); err != nil {
		t.Fatal(err)
	}
	z, err := zip.OpenReader(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	if err = checkArchive(&z.Reader, true); err != nil {
		t.Fatal(err)
	}
	if err = exec.Command("/usr/bin/ditto", "-x", "-k", zipPath, work).Run(); err != nil {
		t.Fatal(err)
	}
	extracted := filepath.Join(work, "枝图.app")
	data, err := exec.Command("/usr/bin/codesign", "-dv", "--verbose=4", extracted).CombinedOutput()
	match := teamID.FindSubmatch(data)
	if err != nil || match == nil {
		t.Fatal("missing team")
	}
	ver, err := exec.Command("/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", filepath.Join(extracted, "Contents/Info.plist")).Output()
	if err != nil {
		t.Fatal(err)
	}
	version := strings.TrimSpace(string(ver))
	team := string(match[1])
	ctx := context.Background()
	if err = verifyBundle(ctx, extracted, team, version); err != nil {
		t.Fatal(err)
	}
	if verifyBundle(ctx, extracted, "AAAAA00000", version) == nil || verifyBundle(ctx, extracted, team, "0.0.0") == nil {
		t.Fatal("accepted different team or version")
	}
	// Optionally exercise the exact signed distribution against a disposable
	// copy of the previous build. Never open either app or modify the originals.
	if update := os.Getenv("ZHITU_MAC_UPDATE_ZIP"); update != "" {
		stage := filepath.Join(work, "update")
		if err := os.Mkdir(stage, 0700); err != nil {
			t.Fatal(err)
		}
		if err := exec.Command("/usr/bin/ditto", update, filepath.Join(stage, macZIP)).Run(); err != nil {
			t.Fatal(err)
		}
		ver, err := exec.Command("/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", "../mac/Info.plist").Output()
		next := strings.TrimSpace(string(ver))
		if err != nil || !newer(next, version) {
			t.Fatal("expected an older fixture and the new release archive")
		}
		prev := buildVersion
		defer func() { buildVersion = prev }()
		buildVersion = version
		i := installation{kind: "mac", root: extracted, file: macZIP, team: team}
		if err := i.prepare(ctx, stage, next); err != nil {
			t.Fatal(err)
		}
		testFailure := errors.New("simulate relaunch failure")
		err = replaceMac(extracted, filepath.Join(stage, "枝图.app"), func() error {
			if err := verifyBundle(ctx, extracted, team, next); err != nil {
				return err
			}
			return testFailure
		})
		if !errors.Is(err, testFailure) || verifyBundle(ctx, extracted, team, version) != nil {
			t.Fatal("replacement or rollback failed", err)
		}
		t.Logf("validated signed replacement %s -> %s and rollback", version, next)
	}
	put(t, filepath.Join(extracted, "Contents/Resources/index.html"), "tampered")
	if verifyBundle(ctx, extracted, team, version) == nil {
		t.Fatal("accepted modified copy")
	}
}
