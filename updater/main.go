// zhitu-update runs only on a user request. The host supplies neither an
// executable path nor install arguments. An explicit commit on the private
// input pipe AND a normal host exit are required before replacing files.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"
)

type installation struct {
	kind, file, root, staging, team string
	parent                          int
	portable                        portableManifest
}
type report struct {
	Stage   string `json:"stage"`
	Percent int    `json:"percent,omitempty"`
	Message string `json:"message,omitempty"`
}

func authorize(ctx context.Context, from io.Reader, to io.Writer, stage func(context.Context, *json.Encoder) error) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	var ready atomic.Bool
	// EOF, an explicit cancel, and termination during download all fail closed.
	commit := make(chan bool, 1)
	go func() {
		line, err := bufio.NewReader(io.LimitReader(from, 16)).ReadString('\n')
		ok := err == nil && line == "install\n" && ready.Load()
		if !ok {
			stop()
		}
		commit <- ok
	}()
	out := json.NewEncoder(to)
	if err := stage(ctx, out); err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	ready.Store(true)
	if err := out.Encode(report{Stage: "ready"}); err != nil {
		return err
	}
	select {
	case allowed := <-commit:
		if !allowed {
			return context.Canceled
		}
		return ctx.Err()
	case <-ctx.Done():
		return ctx.Err()
	}
}

func matchesFile(path, expected string) bool {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxPackage {
		return false
	}
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(file, maxPackage+1))
	return err == nil && n == info.Size() && "sha256:"+hex.EncodeToString(h.Sum(nil)) == expected
}

func (i installation) run(ctx context.Context, version, digest string, from io.Reader, to io.Writer) error {
	ctx, stop := context.WithTimeout(ctx, 45*time.Minute)
	defer stop()
	work, err := os.MkdirTemp(i.staging, ".zhitu-update-")
	if err != nil {
		return errors.New("无法写入安装目录，请从发布页下载并手动安装。")
	}
	keep := false
	defer func() {
		if !keep {
			os.RemoveAll(work)
		}
	}()
	source := filepath.Join(work, i.file)
	err = authorize(ctx, from, to, func(ctx context.Context, out *json.Encoder) error {
		if err := fetchPackage(ctx, client(), version, digest, i.file, source, func(n int) {
			if out.Encode(report{Stage: "download", Percent: n}) != nil {
				stop()
			}
		}); err != nil {
			return err
		}
		if err := out.Encode(report{Stage: "verify"}); err != nil {
			return err
		}
		return i.prepare(ctx, work, version)
	})
	if err != nil {
		return err
	}
	// Do not start installation after a failed draft flush, or if a user
	// cancels shutdown. No more output to the host after it closes the pipe.
	if ctx.Err() != nil || !i.waitForExit() {
		return nil
	}
	var result error
	if !matchesFile(source, digest) {
		result = badDownload
	} else {
		result = i.apply(work, version)
	}
	if result != nil {
		// If rollback itself failed, the old files are still in this directory.
		keep = errors.Is(result, errRestore)
		_ = i.launch("--zhitu-update-failed")
	}
	return nil
}

var errRestore = errors.New("未能恢复旧版本，已保留原始文件。")

func run(args []string) error {
	if !versionRE.MatchString(buildVersion) {
		return badRelease
	}
	if len(args) == 1 && args[0] == "--check" {
		v, err := latest(context.Background(), client())
		if err != nil {
			return err
		}
		i, err := detect()
		reason := ""
		if err != nil {
			reason = err.Error()
		}
		return json.NewEncoder(os.Stdout).Encode(map[string]any{
			"release": v, "kind": i.kind, "manual": reason, "current": buildVersion,
		})
	}
	if len(args) != 3 || args[0] != "--install" || !newer(args[1], buildVersion) || !digestRE.MatchString(args[2]) {
		return badRelease
	}
	i, err := detect()
	if err != nil {
		return err
	}
	return i.run(context.Background(), args[1], args[2], os.Stdin, os.Stdout)
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		message := err.Error()
		if errors.Is(err, context.Canceled) {
			message = "更新已取消。"
		}
		if errors.Is(err, context.DeadlineExceeded) {
			message = "更新超时，请稍后重试。"
		}
		var pathError *os.PathError
		if errors.As(err, &pathError) {
			message = "无法写入更新，请检查磁盘空间和目录权限。"
		}
		_ = json.NewEncoder(os.Stdout).Encode(report{Stage: "error", Message: message})
		os.Exit(1)
	}
}
