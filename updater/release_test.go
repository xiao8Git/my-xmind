package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestVersion(t *testing.T) {
	for _, v := range []string{"1.7.0", "1.6.99", "1.8.0-rc1", "1.7.01", "2.0", "v2.0.0", "9999999.0.0", "1.8.0\n", "", "3.4.5/arg"} {
		if newer(v, "1.7.0") {
			t.Fatal(v)
		}
	}
	for _, v := range []string{"1.7.1", "1.10.0", "2.0.0"} {
		if !newer(v, "1.7.0") {
			t.Fatal(v)
		}
	}
}

func TestRedirects(t *testing.T) {
	parse := func(s string) *http.Request { u, _ := url.Parse(s); return &http.Request{URL: u} }
	via := []*http.Request{parse(repository + "/releases/download/v1.8.0/" + macZIP)}
	if followAsset(parse("https://release-assets.githubusercontent.com/github-production-release-asset/x?sig=foo"), via) != nil {
		t.Fatal("GitHub asset redirect refused")
	}
	for _, link := range []string{"http://release-assets.githubusercontent.com/x", "https://github.com/x", "https://evil.example", "https://objects.githubusercontent.com.evil.example", "https://a@objects.githubusercontent.com/x", "https://objects.githubusercontent.com:8443/x"} {
		if followAsset(parse(link), via) == nil {
			t.Error(link)
		}
	}
	if followAsset(parse("https://objects.githubusercontent.com/x"), []*http.Request{parse(latestAPI)}) == nil {
		t.Fatal("metadata redirect")
	}
}

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func hash(b []byte) string                                            { return fmt.Sprintf("sha256:%x", sha256.Sum256(b)) }
func releaseFixture(name string, data []byte) (release, map[string][]byte) {
	f := false
	v := release{Tag: "v1.10.0", Draft: &f, Prerelease: &f}
	pages := map[string][]byte{}
	for _, file := range []string{name, checksums} {
		content := data
		if file == checksums {
			content = []byte(fmt.Sprintf("%x  %s\r\n", sha256.Sum256(data), name))
		}
		path := repository + "/releases/download/" + v.Tag + "/" + file
		v.Assets = append(v.Assets, asset{Name: file, URL: path, State: "uploaded", Digest: hash(content), Size: int64(len(content))})
		pages[path] = content
	}
	return v, pages
}

func offline(t *testing.T, v release, pages map[string][]byte) *http.Client {
	t.Helper()
	pages[latestAPI], _ = json.Marshal(v)
	return &http.Client{CheckRedirect: followAsset, Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.Header.Get("User-Agent") != "Zhitu-Update" || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Body != nil {
			t.Fatal("unexpected request")
		}
		data, ok := pages[r.URL.String()]
		if !ok {
			t.Fatalf("unknown path %s", r.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: -1}, nil
	})}
}

func TestFetchVerifiedPackage(t *testing.T) {
	orig := buildVersion
	buildVersion = "1.7.0"
	defer func() { buildVersion = orig }()
	for _, name := range []string{macZIP, portableZIP, setupEXE} {
		t.Run(name, func(t *testing.T) {
			data := bytes.Repeat([]byte("测试内容"), 47000)
			v, pages := releaseFixture(name, data)
			target := filepath.Join(t.TempDir(), name)
			prev := -1
			err := fetchPackage(context.Background(), offline(t, v, pages), "1.10.0", hash(data), name, target, func(n int) {
				if n <= prev || n > 100 {
					t.Fatal("invalid progress")
				}
				prev = n
			})
			if err != nil || prev != 100 || !matchesFile(target, hash(data)) {
				t.Fatal(err, prev)
			}
			if err := os.WriteFile(target, []byte("changed"), 0600); err != nil {
				t.Fatal(err)
			}
			if matchesFile(target, hash(data)) {
				t.Fatal("did not detect a changed staged file")
			}
		})
	}
}

func TestRejectBadUpdate(t *testing.T) {
	orig := buildVersion
	buildVersion = "1.7.0"
	defer func() { buildVersion = orig }()
	for _, scenario := range []string{"preview", "draft", "missing", "duplicate", "wrongUrl", "wrongTag", "downgrade", "differentDigest", "badSums", "badManifestDigest", "damaged", "short", "oversized", "tooLarge", "notReady", "noDigest", "cancelled"} {
		t.Run(scenario, func(t *testing.T) {
			data := []byte("complete program")
			v, pages := releaseFixture(macZIP, data)
			file, sums := v.Assets[0].URL, v.Assets[1].URL
			next := "1.10.0"
			digest := hash(data)
			ctx, stop := context.WithCancel(context.Background())
			defer stop()
			switch scenario {
			case "preview":
				*v.Prerelease = true
			case "draft":
				*v.Draft = true
			case "missing":
				v.Assets = v.Assets[:1]
			case "duplicate":
				v.Assets = append(v.Assets, v.Assets[0])
			case "wrongUrl":
				v.Assets[0].URL = "https://example.org/other"
			case "wrongTag":
				next = "2.0.0"
			case "downgrade":
				next = "1.6.0"
			case "differentDigest":
				digest = hash([]byte("new"))
			case "badSums":
				pages[sums][0] ^= 1
				v.Assets[1].Digest = hash(pages[sums])
			case "badManifestDigest":
				pages[sums][0] ^= 1
			case "damaged":
				pages[file][0] ^= 1
			case "short":
				pages[file] = data[:len(data)-1]
			case "oversized":
				pages[file] = append(data, 0)
			case "tooLarge":
				v.Assets[0].Size = maxPackage + 1
			case "notReady":
				v.Assets[0].State = "new"
			case "noDigest":
				v.Assets[0].Digest = ""
			case "cancelled":
				stop()
			}
			path := filepath.Join(t.TempDir(), "update.zip")
			err := fetchPackage(ctx, offline(t, v, pages), next, digest, macZIP, path, nil)
			if err == nil {
				t.Fatal("expected refusal")
			}
			if _, err := os.Stat(path); !os.IsNotExist(err) {
				t.Fatal("partial update was retained")
			}
		})
	}
}

func TestCommitRequiresReadyAndLivePipe(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	stage := func(context.Context, *json.Encoder) error { return nil }
	for _, line := range []string{"", "cancel\n", "install", "other\n", "install\n"} {
		input, send := io.Pipe()
		output, emit := io.Pipe()
		done := make(chan error, 1)
		go func() { done <- authorize(ctx, input, emit, stage) }()
		text, _ := bufio.NewReader(output).ReadString('\n')
		if !strings.Contains(text, "ready") {
			t.Fatal(text)
		}
		if line != "" {
			io.WriteString(send, line)
		}
		send.Close()
		err := <-done
		if (line == "install\n") != (err == nil) {
			t.Fatalf("line %q, %v", line, err)
		}
		output.Close()
		emit.Close()
		input.Close()
	}
	err := authorize(ctx, strings.NewReader("install\n"), io.Discard, func(inner context.Context, _ *json.Encoder) error {
		<-inner.Done()
		return inner.Err()
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatal("accepted early commit", err)
	}
	var written bytes.Buffer
	if err = authorize(ctx, strings.NewReader(""), &written, func(context.Context, *json.Encoder) error { return badDownload }); !errors.Is(err, badDownload) || written.Len() > 0 {
		t.Fatal("signalled ready on error")
	}
}

// Opt in to verify the real GitHub metadata, redirect and published checksums
// using the small offline archive only. Never extract or launch it.
func TestPublicReleaseDownload(t *testing.T) {
	if os.Getenv("ZHITU_TEST_RELEASE") != "1" {
		t.Skip("manual live check")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	c := client()
	v, err := latest(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	a, err := v.file("Zhitu-offline.zip")
	if err != nil || a.Size > 20<<20 {
		t.Fatal("invalid offline zip asset")
	}
	old := buildVersion
	buildVersion = "0.0.0"
	defer func() { buildVersion = old }()
	path := filepath.Join(t.TempDir(), a.Name)
	if err = fetchPackage(ctx, c, v.Tag[1:], a.Digest, a.Name, path, nil); err != nil {
		t.Fatal(err)
	}
	if !matchesFile(path, a.Digest) {
		t.Fatal("incorrect file on disk")
	}
	t.Log(v.Tag, a.Name, a.Size, "bytes verified")
}
