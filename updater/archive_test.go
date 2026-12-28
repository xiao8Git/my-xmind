package main

import (
	"archive/zip"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func put(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func expectFile(t *testing.T, path, want string) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil || string(b) != want {
		t.Errorf("file %s got %q (%v), want %q", path, b, err, want)
	}
}

func TestSelectWindowsFlavor(t *testing.T) {
	dir := t.TempDir()
	i := installation{kind: "windows", file: setupEXE, root: dir}
	if v, err := windowsKind(i); err != nil || v.file != portableZIP || v.kind != "portable" {
		t.Fatal(v, err)
	}
	put(t, filepath.Join(dir, "unins000.dat"), "data")
	if _, err := windowsKind(i); err == nil {
		t.Fatal("partial installation")
	}
	put(t, filepath.Join(dir, "unins000.exe"), "exe")
	if v, err := windowsKind(i); err != nil || v.file != setupEXE || v.kind != "windows" {
		t.Fatal(v, err)
	}
}

func TestArchiveBoundaries(t *testing.T) {
	entry := func(path string) *zip.File { return &zip.File{FileHeader: zip.FileHeader{Name: path}} }
	for _, bad := range []string{"", "../x", "Zhitu/../user", "Zhitu//a", "Zhitu/C:/x", "Zhitu/stream:ads", "Zhitu\\file", "Zhitu/a .", "Zhitu/.", "not-app/x", "/absolute", "Zhitu/\x00a"} {
		if checkArchive(&zip.Reader{File: []*zip.File{entry(bad)}}, false) == nil {
			t.Error("accepted", bad)
		}
	}
	for _, mac := range []bool{false, true} {
		root := "Zhitu/"
		if mac {
			root = "枝图.app/"
		}
		a := entry(root + "Resources/one")
		z := &zip.Reader{File: []*zip.File{a}}
		if err := checkArchive(z, mac); err != nil {
			t.Fatal(err)
		}
		link := entry(root + "escape")
		link.SetMode(os.ModeSymlink | 0777)
		large := entry(root + "huge")
		large.UncompressedSize64 = 1 << 35
		for _, other := range []*zip.File{entry(root + "resOURCes/one"), link, large} {
			if checkArchive(&zip.Reader{File: []*zip.File{a, other}}, mac) == nil {
				t.Fatal(other.Name)
			}
		}
	}
}

func fixturePortable(t *testing.T, work string) portableManifest {
	t.Helper()
	file, err := os.Create(filepath.Join(work, portableZIP))
	if err != nil {
		t.Fatal(err)
	}
	w := zip.NewWriter(file)
	for _, name := range []string{"Zhitu.exe", "resources/app.asar", "resources/zhitu-update.exe", "resources/index.html", "使用说明.html", "示例导图/读书会示例.xmind"} {
		target, err := w.Create("Zhitu/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(target, "new"); err != nil {
			t.Fatal(err)
		}
	}
	if w.Close() != nil || file.Close() != nil {
		t.Fatal("fixture write")
	}
	files := make(portableManifest)
	if err := files.unpack(context.Background(), file.Name(), work); err != nil {
		t.Fatal(err)
	}
	return files
}

func TestPortableInstallAndRollback(t *testing.T) {
	for _, scenario := range []string{"success", "file conflict", "launch failed"} {
		t.Run(scenario, func(t *testing.T) {
			root, work := t.TempDir(), t.TempDir()
			files := fixturePortable(t, work)
			exe, personal := filepath.Join(root, "Zhitu.exe"), filepath.Join(root, "工作 导图.xmind")
			put(t, exe, "old")
			put(t, personal, "keep")
			edited := filepath.Join(root, "示例导图", "读书会示例.xmind")
			put(t, edited, "edited sample")
			if scenario == "file conflict" {
				put(t, filepath.Join(root, "resources"), "personal")
			}
			launched := false
			err := files.replace(work, root, func() error {
				launched = true
				expectFile(t, exe, "new")
				if scenario == "launch failed" {
					return errors.New("failed")
				}
				return nil
			})
			if launched != (scenario != "file conflict") {
				t.Fatalf("launched=%v", launched)
			}
			if (err == nil) != (scenario == "success") {
				t.Fatal(err)
			}
			expectFile(t, personal, "keep")
			expectFile(t, edited, "edited sample")
			if scenario == "success" {
				expectFile(t, exe, "new")
				expectFile(t, filepath.Join(root, "使用说明.html"), "new")
			} else {
				expectFile(t, exe, "old")
				if scenario == "file conflict" {
					expectFile(t, filepath.Join(root, "resources"), "personal")
				}
				if _, err := os.Stat(filepath.Join(root, "使用说明.html")); !os.IsNotExist(err) {
					t.Fatal("new file left behind")
				}
			}
		})
	}
}

func TestPortableRejectModifiedStaging(t *testing.T) {
	for _, scenario := range []string{"changed", "extra", "missing"} {
		t.Run(scenario, func(t *testing.T) {
			root, work := t.TempDir(), t.TempDir()
			files := fixturePortable(t, work)
			put(t, filepath.Join(root, "Zhitu.exe"), "old")
			path := filepath.Join(work, "Zhitu", "resources", "app.asar")
			switch scenario {
			case "changed":
				put(t, path, "xyz")
			case "extra":
				put(t, path+".extra", "unexpected")
			case "missing":
				if err := os.Remove(path); err != nil {
					t.Fatal(err)
				}
			}
			if err := files.replace(work, root, func() error { t.Fatal("launch"); return nil }); !errors.Is(err, badArchive) {
				t.Fatal("modified stage", err)
			}
			expectFile(t, filepath.Join(root, "Zhitu.exe"), "old")
		})
	}
}

func TestPortableDoesNotFollowExistingLinks(t *testing.T) {
	root, work, outside := t.TempDir(), t.TempDir(), t.TempDir()
	manifest := fixturePortable(t, work)
	put(t, filepath.Join(root, "Zhitu.exe"), "old")
	if err := os.Symlink(outside, filepath.Join(root, "resources")); err != nil {
		t.Skip("symlinks unavailable")
	}
	if err := manifest.replace(work, root, func() error { t.Fatal("launch"); return nil }); err == nil {
		t.Fatal("accepted existing link")
	}
	expectFile(t, filepath.Join(root, "Zhitu.exe"), "old")
	files, _ := os.ReadDir(outside)
	if len(files) != 0 {
		t.Fatal("wrote outside the app directory")
	}
}

func TestInvalidZipIsRejected(t *testing.T) {
	path := filepath.Join(t.TempDir(), "damaged.zip")
	put(t, path, strings.Repeat("x", 300))
	if err := make(portableManifest).unpack(context.Background(), path, t.TempDir()); !errors.Is(err, badArchive) {
		t.Fatal(err)
	}
}
