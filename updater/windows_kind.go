package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

func regular(name string) bool {
	info, err := os.Lstat(name)
	return err == nil && info.Mode().IsRegular()
}
func windowsKind(i installation) (installation, error) {
	// An incomplete Inno installation must not silently turn into a portable copy.
	uninstall := filepath.Join(i.root, "unins000")
	_, exeErr := os.Lstat(uninstall + ".exe")
	_, datErr := os.Lstat(uninstall + ".dat")
	if errors.Is(exeErr, fs.ErrNotExist) && errors.Is(datErr, fs.ErrNotExist) {
		i.kind = "portable"
		i.file = portableZIP
		i.staging = i.root
	} else if !regular(uninstall+".exe") || !regular(uninstall+".dat") {
		return i, errors.New("安装信息不完整，请使用安装版手动修复。")
	}
	return i, nil
}
