package main

import (
	"strings"
	"testing"
	"testing/iotest"
)

func TestRelay(t *testing.T) {
	// Simulate split CRLF, multibyte UTF-8, an empty startup line, a long
	// response and EOF before the last newline. Preserve nonempty replies.
	long := "{\"text\":\"" + strings.Repeat("文 ", 25000) + "\"}"
	input := "\r\n\n{\"id\":1}\r\n \r\n" + long + "\n{\"id\":3}"
	var out strings.Builder
	if err := relay(iotest.OneByteReader(strings.NewReader(input)), &out); err != nil {
		t.Fatal(err)
	}
	if out.String() != "{\"id\":1}\n"+long+"\n{\"id\":3}\n" {
		t.Fatal("unexpected protocol output")
	}
}
