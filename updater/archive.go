package main

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

var badArchive = errors.New("更新压缩包结构异常，已停止安装。")

// The native builds ship ordinary files and directories. Reject traversal,
// symlinks, devices, ambiguous Windows names and oversized archives before
// extracting. ditto must preserve the Mac ticket in the AppleDouble entries.
func checkArchive(z *zip.Reader, mac bool) error {
	if len(z.File) == 0 || len(z.File) > 12000 {
		return badArchive
	}
	var total uint64
	seen := make(map[string]bool)
	for _, f := range z.File {
		name := strings.TrimSuffix(f.Name, "/")
		key := strings.ToLower(name)
		if !fs.ValidPath(name) || name == "." || seen[key] || strings.ContainsAny(name, "\\:\x00") || (!f.Mode().IsRegular() && !f.Mode().IsDir()) {
			return badArchive
		}
		seen[key] = true
		for _, p := range strings.Split(name, "/") {
			if strings.TrimRight(p, ". ") != p || !filepath.IsLocal(p) {
				return badArchive
			}
		}
		if mac {
			if name != "枝图.app" && !strings.HasPrefix(name, "枝图.app/") && name != "__MACOSX" && !strings.HasPrefix(name, "__MACOSX/") {
				return badArchive
			}
		} else if name != "Zhitu" && !strings.HasPrefix(name, "Zhitu/") {
			return badArchive
		}
		if f.UncompressedSize64 > 1<<30 {
			return badArchive
		}
		total += f.UncompressedSize64
		if total > 2<<30 {
			return badArchive
		}
	}
	return nil
}

// Keep the hashes in the helper, outside the staged tree. A file that is
// changed, removed or added while waiting for the editor must never be run.
type portableManifest map[string]string

func (files portableManifest) unpack(ctx context.Context, file, work string) error {
	z, err := zip.OpenReader(file)
	if err != nil {
		return badArchive
	}
	defer z.Close()
	if err = checkArchive(&z.Reader, false); err != nil {
		return err
	}
	for _, f := range z.File {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if f.FileInfo().IsDir() {
			continue
		}
		dst := filepath.Join(work, filepath.FromSlash(f.Name))
		if err = os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
			return err
		}
		if err = files.unpackFile(f, dst); err != nil {
			return err
		}
	}
	for _, name := range []string{"Zhitu.exe", "resources/app.asar", "resources/zhitu-update.exe", "resources/index.html"} {
		info, err := os.Lstat(filepath.Join(work, "Zhitu", name))
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return badArchive
		}
	}
	return nil
}

func (files portableManifest) unpackFile(f *zip.File, path string) error {
	src, err := f.Open()
	if err != nil {
		return badArchive
	}
	defer src.Close()
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(out, h), io.LimitReader(src, int64(f.UncompressedSize64)+1))
	closeErr := out.Close()
	if err != nil || n != int64(f.UncompressedSize64) {
		return badArchive
	}
	if closeErr == nil {
		files[path] = "sha256:" + hex.EncodeToString(h.Sum(nil))
	}
	return closeErr
}

// Overlay just the files shipped by the portable ZIP. Never wipe the parent
// directory: users can have unrelated maps and other programs next to Zhitu.exe.
func (files portableManifest) replace(work, target string, launch func() error) error {
	stage := filepath.Join(work, "Zhitu")
	backup := filepath.Join(work, "previous")
	type change struct{ file, old string }
	var changes []change
	verified := 0
	err := filepath.WalkDir(stage, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path == stage {
			if !d.IsDir() || len(files) == 0 {
				return badArchive
			}
			return nil
		}
		rel, err := filepath.Rel(stage, path)
		if err != nil || !filepath.IsLocal(rel) {
			return badArchive
		}
		dest := filepath.Join(target, rel)
		info, err := os.Lstat(dest)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if d.IsDir() {
			if info == nil {
				return os.Mkdir(dest, 0700)
			}
			if !info.IsDir() || info.Mode()&fs.ModeSymlink != 0 {
				return badArchive
			}
			return nil
		}
		if !d.Type().IsRegular() || files[path] == "" || !matchesFile(path, files[path]) {
			return badArchive
		}
		verified++
		item := change{file: dest}
		if info != nil {
			if !info.Mode().IsRegular() {
				return badArchive
			}
			// The shipped examples are editable documents.
			if strings.EqualFold(filepath.Ext(rel), ".xmind") {
				return nil
			}
			item.old = filepath.Join(backup, rel)
			if err = os.MkdirAll(filepath.Dir(item.old), 0700); err != nil {
				return err
			}
			if err = os.Rename(dest, item.old); err != nil {
				return err
			}
		}
		changes = append(changes, item)
		return os.Rename(path, dest)
	})
	if err == nil && verified != len(files) {
		err = badArchive
	}
	if err == nil {
		err = launch()
	}
	if err == nil {
		return nil
	}
	failed := false
	for k := len(changes) - 1; k >= 0; k-- {
		item := changes[k]
		if removeErr := os.Remove(item.file); removeErr != nil && !errors.Is(removeErr, fs.ErrNotExist) {
			failed = true
		}
		if item.old != "" && os.Rename(item.old, item.file) != nil {
			failed = true
		}
	}
	if failed {
		return errRestore
	}
	return err
}
