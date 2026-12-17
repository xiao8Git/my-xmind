// The console launcher owns stdio. A GUI process on Windows does not
// reliably inherit redirected console handles, so a single authenticated
// loopback connection carries data between the launcher and its child.
package main

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

func relay(in io.Reader, out, diagnostic io.Writer) error {
	reader := bufio.NewReader(in)
	for {
		line, err := reader.ReadBytes('\n')
		if data := bytes.TrimSpace(line); len(data) > 0 {
			dest := out
			// A raw STX byte cannot start a serialized JSON response.
			if data[0] == 2 {
				dest, data = diagnostic, data[1:]
			}
			if _, writeErr := dest.Write(append(data, '\n')); writeErr != nil {
				return writeErr
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
	}
}

// No user data is sent until the child presents the per-process secret.
// Close the listener as soon as that one connection has been accepted.
func acceptChild(listener *net.TCPListener, secret string) (*net.TCPConn, error) {
	defer listener.Close()
	until := time.Now().Add(15 * time.Second)
	if err := listener.SetDeadline(until); err != nil {
		return nil, err
	}
	for {
		conn, err := listener.AcceptTCP()
		if err != nil {
			return nil, err
		}
		conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		key := make([]byte, len(secret))
		if _, err := io.ReadFull(conn, key); err == nil && subtle.ConstantTimeCompare(key, []byte(secret)) == 1 {
			conn.SetReadDeadline(time.Time{})
			return conn, nil
		}
		conn.Close()
	}
}

func launch() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		return fmt.Errorf("无法建立本机通信通道")
	}
	defer listener.Close()
	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		return err
	}
	secret := hex.EncodeToString(key[:])
	desktop := filepath.Join(filepath.Dir(filepath.Dir(exe)), "Zhitu.exe")
	cmd := exec.Command(desktop, "--zhitu-stdio")
	for _, item := range os.Environ() {
		name, _, _ := strings.Cut(item, "=")
		if !strings.HasPrefix(strings.ToUpper(name), "ZHITU_CLI_") && !strings.EqualFold(name, "ELECTRON_NO_ATTACH_CONSOLE") {
			cmd.Env = append(cmd.Env, item)
		}
	}
	cmd.Env = append(cmd.Env, "ELECTRON_NO_ATTACH_CONSOLE=1", "ZHITU_CLI_SECRET="+secret,
		fmt.Sprintf("ZHITU_CLI_PORT=%d", listener.Addr().(*net.TCPAddr).Port))
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("无法启动枝图工具，请确认安装完整")
	}
	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
		listener.Close()
	}()
	conn, err := acceptChild(listener, secret)
	if err != nil {
		_ = cmd.Process.Kill()
		<-done
		return fmt.Errorf("枝图未能建立本机连接，请检查安装和本机访问权限")
	}
	defer conn.Close()
	// The first JSON line supplies the arguments without exposing them as
	// Chromium flags or environment variables. EOF ends only the write half.
	if err := json.NewEncoder(conn).Encode(os.Args[1:]); err != nil {
		_ = cmd.Process.Kill()
		<-done
		return err
	}
	go func() {
		_, _ = io.Copy(conn, os.Stdin)
		_ = conn.CloseWrite()
	}()
	if err := relay(conn, os.Stdout, os.Stderr); err != nil {
		_ = cmd.Process.Kill()
		<-done
		return err
	}
	return <-done
}

func main() {
	if err := launch(); err != nil {
		if _, reported := err.(*exec.ExitError); !reported {
			fmt.Fprintln(os.Stderr, err)
		}
		os.Exit(1)
	}
}
