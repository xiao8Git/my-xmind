package main

/*
#include <stdio.h>
#include <stdlib.h>
static int exchange(char *a, char *b) { return renamex_np(a,b,RENAME_SWAP); }
*/
import "C"
import (
	"archive/zip"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unsafe"
)

var (
	teamID       = regexp.MustCompile("(?m)^TeamIdentifier=([A-Z0-9]{10})$")
	manualMac    = errors.New("此副本无法直接更新，请下载公证版并拖入“应用程序”后再试。")
	badSignature = errors.New("新版未通过开发者签名、应用标识或 Apple 公证验证。已保留当前版本。")
)

func detect() (installation, error) {
	i := installation{kind: "mac", file: macZIP, parent: os.Getppid()}
	exe, err := os.Executable()
	if err != nil {
		return i, manualMac
	}
	i.root = filepath.Clean(filepath.Join(filepath.Dir(exe), "../.."))
	i.staging = filepath.Dir(i.root)
	if !strings.HasSuffix(i.root, ".app") || exe != filepath.Join(i.root, "Contents/Helpers/zhitu-update") || strings.Contains(i.root, "/AppTranslocation/") || strings.HasPrefix(i.root, "/Volumes/") {
		return i, manualMac
	}
	details, err := exec.Command("/usr/bin/codesign", "--display", "--verbose=4", exe).CombinedOutput()
	team := teamID.FindSubmatch(details)
	if err != nil || team == nil {
		return i, manualMac
	}
	i.team = string(team[1])
	return i, nil
}

// A valid Apple signature alone would allow updates from unrelated teams.
// Check the complete sealed bundle, the designated developer, and the exact
// target version with system tools available without Xcode.
func verifyBundle(ctx context.Context, app, team, version string) error {
	if !teamID.MatchString("TeamIdentifier="+team) || strings.ContainsAny(team, "\r\n") {
		return badSignature
	}
	info, err := os.Lstat(app)
	if err != nil || !info.IsDir() {
		return badSignature
	}
	requirement := "anchor apple generic and identifier \"app.zhitu.mindmap\" and certificate leaf[subject.OU] = \"" + team + "\" and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and notarized"
	if exec.CommandContext(ctx, "/usr/bin/codesign", "--verify", "--deep", "--strict", "--all-architectures", app).Run() != nil ||
		exec.CommandContext(ctx, "/usr/bin/codesign", "--verify", "--strict", "--all-architectures", "-R="+requirement, app).Run() != nil {
		return badSignature
	}
	plist := filepath.Join(app, "Contents/Info.plist")
	for key, want := range map[string]string{"CFBundleIdentifier": "app.zhitu.mindmap", "CFBundleShortVersionString": version, "CFBundleExecutable": "Zhitu"} {
		got, err := exec.CommandContext(ctx, "/usr/bin/plutil", "-extract", key, "raw", plist).Output()
		if err != nil || strings.TrimSpace(string(got)) != want {
			return badSignature
		}
	}
	return nil
}

func (i installation) prepare(ctx context.Context, work, version string) error {
	path := filepath.Join(work, i.file)
	z, err := zip.OpenReader(path)
	if err != nil {
		return badArchive
	}
	err = checkArchive(&z.Reader, true)
	z.Close()
	if err != nil {
		return err
	}
	if exec.CommandContext(ctx, "/usr/bin/ditto", "-x", "-k", path, work).Run() != nil {
		return badArchive
	}
	app := filepath.Join(work, "枝图.app")
	if err = verifyBundle(ctx, app, i.team, version); err != nil {
		return err
	}
	if exec.CommandContext(ctx, "/usr/sbin/spctl", "--assess", "--type", "execute", app).Run() != nil {
		return badSignature
	}
	return verifyBundle(ctx, i.root, i.team, buildVersion)
}

func (i installation) waitForExit() bool {
	until := time.Now().Add(45 * time.Second)
	for time.Now().Before(until) {
		if os.Getppid() != i.parent {
			return true
		}
		time.Sleep(100 * time.Millisecond)
	}
	return false
}

func exchange(a, b string) error {
	before, after := C.CString(a), C.CString(b)
	defer C.free(unsafe.Pointer(before))
	defer C.free(unsafe.Pointer(after))
	if result, err := C.exchange(before, after); result != 0 {
		return err
	}
	return nil
}

func replaceMac(current, next string, launch func() error) error {
	// Both directories are on the same volume. There is never an interval
	// with no installed app, even if the helper is interrupted mid-swap.
	if err := exchange(current, next); err != nil {
		return err
	}
	if err := launch(); err != nil {
		if exchange(current, next) != nil {
			return errRestore
		}
		return err
	}
	return nil
}

func (i installation) apply(work, version string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	app := filepath.Join(work, "枝图.app")
	if err := verifyBundle(ctx, app, i.team, version); err != nil {
		return err
	}
	if err := verifyBundle(ctx, i.root, i.team, buildVersion); err != nil {
		return err
	}
	return replaceMac(i.root, app, func() error { return i.launch("--zhitu-updated=" + version) })
}
func (i installation) launch(flag string) error {
	return exec.Command("/usr/bin/open", "-n", i.root, "--args", flag).Run()
}
