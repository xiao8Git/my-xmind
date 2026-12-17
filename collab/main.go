package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

func address() string {
	interfaces, _ := net.Interfaces()
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 || strings.HasPrefix(iface.Name, "utun") || strings.HasPrefix(iface.Name, "docker") || strings.HasPrefix(iface.Name, "bridge") {
			continue
		}
		addrs, _ := iface.Addrs()
		for _, a := range addrs {
			ip, _, err := net.ParseCIDR(a.String())
			if err == nil && ip.To4() != nil && ip.IsPrivate() {
				return ip.String()
			}
		}
	}
	return ""
}
func main() {
	web := flag.String("web", "release/枝图.html", "单文件版页面路径")
	port := flag.Int("port", 0, "端口，0 表示自动分配")
	lan := flag.Bool("lan", false, "允许局域网中的设备连接")
	child := flag.Bool("parent", false, "桌面应用子进程模式，父进程关闭管道时退出")
	public := flag.String("public-url", "", "可选的 HTTPS 反向代理根地址")
	flag.Parse()
	page, err := os.ReadFile(*web)
	if err != nil {
		log.Fatal("请先执行 npm run build。", err)
	}
	host := "127.0.0.1"
	if *lan {
		host = "0.0.0.0"
	}
	listener, err := net.Listen("tcp4", net.JoinHostPort(host, strconv.Itoa(*port)))
	if err != nil {
		log.Fatal(err)
	}
	defer listener.Close()
	suffix := ":" + strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
	local := "http://127.0.0.1" + suffix
	shared := local
	if *lan {
		ip := address()
		if ip == "" && *public == "" {
			log.Fatal("没有检测到可用的局域网 IPv4 地址。")
		}
		shared = "http://" + ip + suffix
	}
	if *public != "" {
		u, err := url.Parse(*public)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
			log.Fatal("请指定 HTTPS 根地址。")
		}
		shared = "https://" + u.Host
	}
	room := newRoom(page)
	if *child {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"local": local, "public": shared, "secret": room.master})
		go func() { _, _ = io.Copy(io.Discard, os.Stdin); os.Exit(0) }()
	} else {
		// The host link remains local and is never served by HTTP.
		fmt.Println("用本机浏览器打开下面的管理链接，再选择要分享的导图。请勿转发这条链接。")
		fmt.Println(local + "/#host=" + room.master)
		if shared != local {
			fmt.Println("成员访问地址", shared)
		}
		fmt.Println("按 Ctrl+C 关闭协作服务，内存中的会话将随之清空。")
	}
	room.public = shared
	server := &http.Server{Handler: room, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 70 * time.Second, WriteTimeout: 120 * time.Second, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 8192}
	if err := server.Serve(listener); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
