//go:build (!darwin && !windows) || (darwin && !cgo)

package main

import (
	"context"
	"errors"
)

// Keep the platform-independent release and archive tests runnable on other
// hosts. Never provide an install path on a build missing a native backend.
var unsupported = errors.New("当前系统不支持自动安装，请前往发布页下载。")

func detect() (installation, error)                                { return installation{}, unsupported }
func (installation) prepare(context.Context, string, string) error { return unsupported }
func (installation) waitForExit() bool                             { return false }
func (installation) apply(string, string) error                    { return unsupported }
func (installation) launch(string) error                           { return unsupported }
