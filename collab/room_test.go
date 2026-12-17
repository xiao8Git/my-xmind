package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func call(s *room, action, token, data string) *httptest.ResponseRecorder {
	method := "POST"
	if strings.HasPrefix(action, "sync") {
		method = "GET"
	}
	req := httptest.NewRequest(method, "http://127.0.0.1/api/"+action, strings.NewReader(data))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res := httptest.NewRecorder()
	s.ServeHTTP(res, req)
	return res
}
func want(t *testing.T, res *httptest.ResponseRecorder, code int) {
	t.Helper()
	if res.Code != code {
		t.Fatalf("unexpected status %d for %d. %s", res.Code, code, res.Body.String())
	}
}
func TestRoomLifecycle(t *testing.T) {
	s := newRoom(nil)
	want(t, call(s, "sync?rev=0", "", ""), 401)
	want(t, call(s, "start", "wrong", "abc"), 403)
	want(t, call(s, "start", s.master, "abc"), 200)
	want(t, call(s, "start", s.master, "abc"), 409)
	editor, reader := s.edit, s.read
	if editor == reader || len(editor) != 43 {
		t.Fatal("invalid room capabilities")
	}
	want(t, call(s, "sync?rev=-1", editor, ""), 400)
	want(t, call(s, "push", reader, "def"), 403)
	want(t, call(s, "end", editor, ""), 403)
	want(t, call(s, "push", editor, "def"), 204)
	want(t, call(s, "peer", reader, `{"id":"01234567890123456789012345","name":"同行","color":"#ff2345"}`), 204)
	reply := call(s, "sync?rev=1", reader, "")
	want(t, reply, 200)
	var result state
	if err := json.Unmarshal(reply.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Rev != 2 || result.Role != "read" || len(result.Updates) != 1 || string(result.Updates[0]) != "def" || len(result.Peers) != 1 || !result.Peers[0].Viewer {
		t.Fatal(result)
	}
	if strings.Contains(reply.Body.String(), editor) || strings.Contains(reply.Body.String(), s.master) {
		t.Fatal("capability leaked")
	}
	want(t, call(s, "leave", reader, `{"id":"01234567890123456789012345"}`), 204)
	if len(s.peers) != 0 {
		t.Fatal("peer not removed")
	}
	want(t, call(s, "end", s.master, ""), 204)
	want(t, call(s, "sync?rev=0", reader, ""), 403)
	want(t, call(s, "start", s.master, "abc"), 200)
	want(t, call(s, "push", editor, "xy"), 403)
	if len(s.updates) != 1 || s.total != 3 {
		t.Fatal("old room retained")
	}
}
func TestLongPoll(t *testing.T) {
	s := newRoom(nil)
	want(t, call(s, "start", s.master, "xyz"), 200)
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- call(s, "sync?rev=1&epoch=1", s.read, "") }()
	select {
	case <-done:
		t.Fatal("poll completed before change")
	case <-time.After(25 * time.Millisecond):
	}
	want(t, call(s, "push", s.edit, "next"), 204)
	select {
	case r := <-done:
		want(t, r, 200)
	case <-time.After(time.Second):
		t.Fatal("not notified")
	}
}
func TestServesOnlyEditor(t *testing.T) {
	s := newRoom([]byte("<html>test</html>"))
	for path, code := range map[string]int{"/": 200, "/room.go": 404, "/web.html": 404, "/api/sync?rev=0": 401} {
		res := httptest.NewRecorder()
		s.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "http://localhost"+path, nil))
		want(t, res, code)
		if strings.Contains(res.Body.String(), s.master) {
			t.Fatal("master exposed")
		}
	}
	req := httptest.NewRequest(http.MethodOptions, "http://localhost/api/start", nil)
	req.Header.Set("Origin", "https://unrelated.example")
	res := httptest.NewRecorder()
	s.ServeHTTP(res, req)
	want(t, res, 403)
}
