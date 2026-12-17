// Console launcher. The GUI subsystem has no console of its own on Windows.
// Use real pipes, even if the caller is an interactive terminal, and never
// parse CLI JSON or file names as Chromium command-line options.
package main

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func main() {
	exe, err := os.Executable()
	if err != nil {
		os.Exit(1)
	}
	desktop := filepath.Join(filepath.Dir(filepath.Dir(exe)), "Zhitu.exe")
	cmd := exec.Command(desktop, "--zhitu-stdio")
	args, _ := json.Marshal(os.Args[1:])
	for _, item := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(item), "ZHITU_CLI_ARGS=") {
			cmd.Env = append(cmd.Env, item)
		}
	}
	cmd.Env = append(cmd.Env, "ZHITU_CLI_ARGS="+base64.StdEncoding.EncodeToString(args))
	input, err := cmd.StdinPipe()
	if err != nil {
		os.Exit(1)
	}
	cmd.Stdout = struct{ io.Writer }{os.Stdout}
	cmd.Stderr = struct{ io.Writer }{os.Stderr}
	if err = cmd.Start(); err != nil {
		os.Stderr.WriteString("无法启动枝图工具，请确认安装完整。\n")
		os.Exit(1)
	}
	go func() { _, _ = io.Copy(input, os.Stdin); _ = input.Close() }()
	if cmd.Wait() != nil {
		os.Exit(1)
	}
}
