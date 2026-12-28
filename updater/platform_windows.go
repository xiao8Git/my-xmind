package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var manualWindows = errors.New("无法识别安装目录，请从发布页下载适合当前安装方式的版本。")

// An updater copy runs outside the install folder so neither Inno nor the
// portable replacement has to replace a locked executable. Get the directory
// from the parent process, never from the web page or an update feed.
func detect() (installation, error) {
	i := installation{kind: "windows", file: setupEXE, parent: os.Getppid()}
	h, err := syscall.OpenProcess(0x1000, false, uint32(i.parent)) // PROCESS_QUERY_LIMITED_INFORMATION
	if err != nil {
		return i, manualWindows
	}
	defer syscall.CloseHandle(h)
	name := make([]uint16, 32768)
	n := uint32(len(name))
	query := syscall.NewLazyDLL("kernel32.dll").NewProc("QueryFullProcessImageNameW")
	ok, _, _ := query.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&name[0])), uintptr(unsafe.Pointer(&n)))
	if ok == 0 {
		return i, manualWindows
	}
	exe := syscall.UTF16ToString(name[:n])
	if filepath.Base(exe) != "Zhitu.exe" || versionOf(exe) != buildVersion {
		return i, manualWindows
	}
	i.root = filepath.Dir(exe)
	if !regular(filepath.Join(i.root, "resources", "app.asar")) || !regular(filepath.Join(i.root, "resources", "zhitu-update.exe")) {
		return i, manualWindows
	}
	return windowsKind(i)
}

func versionOf(file string) string {
	// Check the version embedded by Electron Packager / Inno Setup, not the filename.
	dll := syscall.NewLazyDLL(filepath.Join(os.Getenv("SystemRoot"), "System32", "version.dll"))
	p, err := syscall.UTF16PtrFromString(file)
	if err != nil {
		return ""
	}
	size, _, _ := dll.NewProc("GetFileVersionInfoSizeW").Call(uintptr(unsafe.Pointer(p)), 0)
	if size == 0 || size > 4<<20 {
		return ""
	}
	data := make([]byte, size)
	ok, _, _ := dll.NewProc("GetFileVersionInfoW").Call(uintptr(unsafe.Pointer(p)), 0, size, uintptr(unsafe.Pointer(&data[0])))
	if ok == 0 {
		return ""
	}
	root, _ := syscall.UTF16PtrFromString("\\")
	var v *[4]uint32
	var n uint32
	ok, _, _ = dll.NewProc("VerQueryValueW").Call(uintptr(unsafe.Pointer(&data[0])), uintptr(unsafe.Pointer(root)), uintptr(unsafe.Pointer(&v)), uintptr(unsafe.Pointer(&n)))
	if ok == 0 || n < 16 || v == nil || v[0] != 0xfeef04bd {
		return ""
	}
	return fmt.Sprintf("%d.%d.%d", v[2]>>16, v[2]&65535, v[3]>>16)
}

func (i *installation) prepare(ctx context.Context, work, version string) error {
	file := filepath.Join(work, i.file)
	if i.kind == "portable" {
		i.portable = make(portableManifest)
		if err := i.portable.unpack(ctx, file, work); err != nil {
			return err
		}
		file = filepath.Join(work, "Zhitu", "Zhitu.exe")
	}
	if versionOf(file) != version {
		return badRelease
	}
	return nil
}

func (i installation) waitForExit() bool {
	h, err := syscall.OpenProcess(syscall.SYNCHRONIZE, false, uint32(i.parent))
	if err != nil {
		return err == syscall.Errno(87)
	} // already exited
	defer syscall.CloseHandle(h)
	state, err := syscall.WaitForSingleObject(h, 45000)
	return err == nil && state == syscall.WAIT_OBJECT_0
}

func (i installation) apply(work, version string) error {
	launch := func() error { return i.launch("--zhitu-updated=" + version) }
	if versionOf(filepath.Join(i.root, "Zhitu.exe")) != buildVersion {
		return badRelease
	}
	if i.kind == "portable" {
		return i.portable.replace(work, i.root, launch)
	}
	// Inno handles in-place upgrades, registration and rollback. Never terminate
	// other processes, request elevation, change the install path or reboot.
	setup := exec.Command(filepath.Join(work, setupEXE), "/SILENT", "/SP-", "/NORESTART", "/NOCLOSEAPPLICATIONS", "/NORESTARTAPPLICATIONS", "/DIR="+i.root)
	setup.Dir = work
	if err := setup.Run(); err != nil {
		return err
	}
	if versionOf(filepath.Join(i.root, "Zhitu.exe")) != version {
		return badRelease
	}
	return launch()
}

func (i installation) launch(flag string) error {
	app := exec.Command(filepath.Join(i.root, "Zhitu.exe"), flag)
	app.Dir = i.root
	return app.Start()
}
