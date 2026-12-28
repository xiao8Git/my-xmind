// The editor can request a version and digest, never a URL or a program to run.
// Resolve both again here, from the single release channel, before writing a byte.
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	repository        = "https://github.com/xiao8Git/my-xmind"
	latestAPI         = "https://api.github.com/repos/xiao8Git/my-xmind/releases/latest"
	macZIP            = "Zhitu-macOS-universal.zip"
	setupEXE          = "Zhitu-Windows-x64-Setup.exe"
	portableZIP       = "Zhitu-Windows-x64-Portable.zip"
	checksums         = "SHA256SUMS.txt"
	maxPackage  int64 = 768 << 20
)

var (
	buildVersion string // set by the native build
	versionRE    = regexp.MustCompile("^(0|[1-9][0-9]{0,4})[.](0|[1-9][0-9]{0,4})[.](0|[1-9][0-9]{0,4})$")
	digestRE     = regexp.MustCompile("^sha256:[a-f0-9]{64}$")
	badRelease   = errors.New("发布信息不完整或已更改，请重新检查更新。")
	badDownload  = errors.New("更新包未通过完整性校验，已停止更新。")
	badNetwork   = errors.New("无法连接 GitHub，请检查网络后重试。")
)

type asset struct {
	Name   string `json:"name"`
	URL    string `json:"browser_download_url"`
	Digest string `json:"digest"`
	Size   int64  `json:"size"`
	State  string `json:"state"`
}

type release struct {
	Tag        string  `json:"tag_name"`
	Draft      *bool   `json:"draft"`
	Prerelease *bool   `json:"prerelease"`
	Body       string  `json:"body"`
	Published  string  `json:"published_at"`
	Assets     []asset `json:"assets"`
}

func newer(next, current string) bool {
	a, b := versionRE.FindStringSubmatch(next), versionRE.FindStringSubmatch(current)
	if a == nil || b == nil {
		return false
	}
	for i := 1; i <= 3; i++ {
		left, _ := strconv.Atoi(a[i])
		right, _ := strconv.Atoi(b[i])
		if left != right {
			return left > right
		}
	}
	return false
}

func followAsset(req *http.Request, via []*http.Request) error {
	u := req.URL
	if len(via) == 0 || len(via) > 3 || via[0].URL.Host != "github.com" || u.Scheme != "https" || u.User != nil || u.Opaque != "" {
		return badNetwork
	}
	switch u.Host {
	case "release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com":
		return nil
	}
	return badNetwork
}

func client() *http.Client {
	// Always authenticate the system TLS connection. No cookies, request credentials,
	// user filenames, or document contents are passed to GitHub.
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.ResponseHeaderTimeout = 25 * time.Second
	tr.DisableCompression = true
	return &http.Client{Transport: tr, CheckRedirect: followAsset}
}

func get(ctx context.Context, c *http.Client, url string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, badRelease
	}
	req.Header.Set("User-Agent", "Zhitu-Update")
	req.Header.Set("Cache-Control", "no-cache")
	if url == latestAPI {
		req.Header.Set("Accept", "application/vnd.github+json")
	}
	r, err := c.Do(req)
	if err != nil {
		return nil, badNetwork
	}
	if r.StatusCode == http.StatusOK {
		return r, nil
	}
	r.Body.Close()
	switch r.StatusCode {
	case 403, 429:
		return nil, errors.New("GitHub 暂时限制了请求，请稍后再试。")
	case 404:
		return nil, errors.New("未找到正式版或安装包，请稍后重新检查。")
	}
	return nil, badNetwork
}

func latest(ctx context.Context, c *http.Client) (release, error) {
	ctx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	var v release
	r, err := get(ctx, c, latestAPI)
	if err != nil {
		return v, err
	}
	defer r.Body.Close()
	const max = 512 << 10
	raw, err := io.ReadAll(io.LimitReader(r.Body, max+1))
	if err != nil {
		return v, badNetwork
	}
	if len(raw) > max || json.Unmarshal(raw, &v) != nil || v.Draft == nil || *v.Draft || v.Prerelease == nil || *v.Prerelease || !strings.HasPrefix(v.Tag, "v") || !versionRE.MatchString(v.Tag[1:]) {
		return v, badRelease
	}
	return v, nil
}

func (v release) file(name string) (asset, error) {
	var match asset
	for _, a := range v.Assets {
		if a.Name != name {
			continue
		}
		if match.Name != "" || a.URL != repository+"/releases/download/"+v.Tag+"/"+name || a.Size <= 0 || a.Size > maxPackage || a.State != "uploaded" || !digestRE.MatchString(a.Digest) {
			return asset{}, badRelease
		}
		match = a
	}
	if match.Name == "" {
		return asset{}, badRelease
	}
	return match, nil
}

// Report only complete percentages. Abort stalled transfers, short files, extra
// bytes and mismatched digests. Never buffer an installer in memory.
func download(ctx context.Context, c *http.Client, a asset, dst io.Writer, progress func(int)) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	r, err := get(ctx, c, a.URL)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.ContentLength >= 0 && r.ContentLength != a.Size {
		return badDownload
	}
	timer := time.AfterFunc(75*time.Second, stop)
	defer timer.Stop()
	h := sha256.New()
	buf := make([]byte, 128<<10)
	var n int64
	last := -1
	for {
		length, err := r.Body.Read(buf)
		if length > 0 {
			timer.Reset(75 * time.Second)
			n += int64(length)
			if n > a.Size {
				return badDownload
			}
			if wrote, writeErr := dst.Write(buf[:length]); writeErr != nil || wrote != length {
				return errors.New("更新包写入失败，请检查磁盘空间和目录权限。")
			}
			h.Write(buf[:length])
			percent := int(n * 100 / a.Size)
			if progress != nil && percent > last {
				progress(percent)
				last = percent
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return badNetwork
		}
	}
	if n != a.Size || "sha256:"+hex.EncodeToString(h.Sum(nil)) != a.Digest {
		return badDownload
	}
	return ctx.Err()
}

func fetchPackage(ctx context.Context, c *http.Client, version, expected, name, path string, progress func(int)) error {
	if !newer(version, buildVersion) || !digestRE.MatchString(expected) {
		return badRelease
	}
	v, err := latest(ctx, c)
	if err != nil {
		return err
	}
	if v.Tag != "v"+version {
		return badRelease
	}
	a, err := v.file(name)
	if err != nil || a.Digest != expected {
		return badRelease
	}
	manifest, err := v.file(checksums)
	if err != nil || manifest.Size > 16<<10 {
		return badRelease
	}
	var contents strings.Builder
	if err := download(ctx, c, manifest, &contents, nil); err != nil {
		return err
	}
	matched := false
	for _, line := range strings.Split(contents.String(), "\n") {
		fields := strings.Fields(line)
		if len(fields) == 2 && fields[1] == name {
			if matched || "sha256:"+fields[0] != a.Digest {
				return badDownload
			}
			matched = true
		}
	}
	if !matched {
		return badDownload
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return errors.New("无法创建更新文件，请检查目录权限。")
	}
	err = download(ctx, c, a, file, progress)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(path)
		return fmt.Errorf("下载未完成。%w", err)
	}
	return nil
}
