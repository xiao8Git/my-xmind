package main

import (
	"io"
	"net"
	"strings"
	"testing"
	"testing/iotest"
	"time"
)

func TestRelay(t *testing.T) {
	// Simulate split CRLF, multibyte UTF-8, an empty startup line, a long
	// response and EOF before the last newline. Preserve nonempty replies.
	long := "{\"text\":\"" + strings.Repeat("文 ", 25000) + "\"}"
	input := "\r\n\n{\"id\":1}\r\n \r\n" + long + "\n{\"id\":3}"
	var out, diagnostic strings.Builder
	if err := relay(iotest.OneByteReader(strings.NewReader("\x02诊断\n"+input)), &out, &diagnostic); err != nil {
		t.Fatal(err)
	}
	if diagnostic.String() != "诊断\n" || out.String() != "{\"id\":1}\n"+long+"\n{\"id\":3}\n" {
		t.Fatal("unexpected protocol output")
	}
}

func TestPrivateConnection(t *testing.T) {
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	addr := listener.Addr().String()
	done := make(chan error, 1)
	go func() {
		conn, err := acceptChild(listener, strings.Repeat("a", 64))
		if err == nil {
			_, err = conn.Write([]byte("ok"))
			conn.Close()
		}
		done <- err
	}()
	for _, key := range []string{"b", "a"} {
		conn, err := net.DialTimeout("tcp4", addr, 2*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		conn.SetDeadline(time.Now().Add(3 * time.Second))
		if _, err = conn.Write([]byte(strings.Repeat(key, 64))); err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(conn)
		conn.Close()
		if err != nil || key == "b" && len(data) != 0 || key == "a" && string(data) != "ok" {
			t.Fatal("unexpected response", string(data), err)
		}
	}
	if err = <-done; err != nil {
		t.Fatal(err)
	}
	if conn, err := net.DialTimeout("tcp4", addr, time.Second); err == nil {
		conn.Close()
		t.Fatal("listener still open")
	}
}
