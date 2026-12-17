// Console launcher. The GUI subsystem has no console of its own on Windows.
// Use real pipes, even if the caller is an interactive terminal, and never
// parse CLI JSON or file names as Chromium command-line options.
package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// The Windows GUI runtime can emit a blank line during startup. Keep the
// public stream newline-delimited and allow responses longer than 64 KiB.
func relay(in io.Reader, out io.Writer) error {
	reader := bufio.NewReader(in)
	for {
		line, err := reader.ReadBytes('\n')
		if data := bytes.TrimSpace(line); len(data) > 0 {
			if _, writeErr := out.Write(append(data, '\n')); writeErr != nil {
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

func main() {
	exe, err := os.Executable()
	if err != nil {
		os.Exit(1)
	}
	desktop := filepath.Join(filepath.Dir(filepath.Dir(exe)), "Zhitu.exe")
	cmd := exec.Command(desktop, "--zhitu-stdio")
	args, _ := json.Marshal(os.Args[1:])
	for _, item := range os.Environ() {
		name, _, _ := strings.Cut(item, "=")
		if !strings.EqualFold(name, "ZHITU_CLI_ARGS") && !strings.EqualFold(name, "ELECTRON_NO_ATTACH_CONSOLE") {
			cmd.Env = append(cmd.Env, item)
		}
	}
	cmd.Env = append(cmd.Env, "ELECTRON_NO_ATTACH_CONSOLE=1", "ZHITU_CLI_ARGS="+base64.StdEncoding.EncodeToString(args))
	input, err := cmd.StdinPipe()
	if err != nil {
		os.Exit(1)
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		os.Exit(1)
	}
	cmd.Stderr = struct{ io.Writer }{os.Stderr}
	if err = cmd.Start(); err != nil {
		os.Stderr.WriteString("无法启动枝图工具，请确认安装完整。\n")
		os.Exit(1)
	}
	go func() { _, _ = io.Copy(input, os.Stdin); _ = input.Close() }()
	if err := relay(output, os.Stdout); err != nil {
		_ = output.Close()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		os.Exit(1)
	}
	if cmd.Wait() != nil {
		os.Exit(1)
	}
}
