// Package main serves one short-lived collaboration room. All updates are kept
// in memory. A separate capability is required to start/end, edit, or read it.
package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxUpdate  = 40 << 20
	maxLog     = 128 << 20
	maxMembers = 40
	maxChanges = 30000
	ttl        = 18 * time.Second
)

func token() string {
	p := make([]byte, 32)
	if _, err := rand.Read(p); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(p)
}

type peer struct {
	ID     string    `json:"id"`
	Name   string    `json:"name"`
	Color  string    `json:"color"`
	Sheet  string    `json:"sid"`
	Topic  string    `json:"tid"`
	X      *float64  `json:"x,omitempty"`
	Y      *float64  `json:"y,omitempty"`
	Viewer bool      `json:"viewer"`
	Seen   time.Time `json:"-"`
}
type room struct {
	mu                         sync.Mutex
	master, edit, read, public string
	notify                     chan struct{}
	updates                    [][]byte
	peers                      map[string]peer
	epoch, total               int
	web                        []byte
}
type state struct {
	Role    string   `json:"role"`
	Rev     int      `json:"rev"`
	Epoch   int      `json:"epoch"`
	Updates [][]byte `json:"updates"`
	Peers   []peer   `json:"peers"`
}

var validID = regexp.MustCompile(`^[0-9a-f]{26}$`)
var validColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func newRoom(web []byte) *room {
	return &room{master: token(), web: web, notify: make(chan struct{}), peers: make(map[string]peer)}
}
func (s *room) changed() {
	close(s.notify)
	s.notify = make(chan struct{})
	s.epoch++
}
func matches(a, b string) bool {
	return b != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
func (s *room) role(capability string) string {
	switch {
	case matches(capability, s.master):
		return "host"
	case matches(capability, s.edit):
		return "edit"
	case matches(capability, s.read):
		return "read"
	}
	return ""
}
func (s *room) clear() {
	s.updates = nil
	s.total = 0
	s.edit = ""
	s.read = ""
	s.peers = make(map[string]peer)
	s.changed()
}
func result(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, code int) {
	http.Error(w, http.StatusText(code), code)
}
func allowedOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" || origin == "null" || origin == "zhitu://app" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	return strings.EqualFold(u.Host, r.Host) || u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
}
func (s *room) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "no-referrer")
	if r.URL.Path == "/" && (r.Method == "GET" || r.Method == "HEAD") {
		h.Set("Content-Type", "text/html; charset=utf-8")
		if r.Method == "GET" {
			_, _ = w.Write(s.web)
		}
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		fail(w, 404)
		return
	}
	if !allowedOrigin(r) {
		fail(w, 403)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		h.Set("Access-Control-Allow-Origin", origin)
		h.Set("Vary", "Origin")
		h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		h.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		h.Set("Access-Control-Max-Age", "300")
	}
	if r.Method == "OPTIONS" {
		w.WriteHeader(204)
		return
	}
	cap, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		fail(w, 401)
		return
	}
	s.mu.Lock()
	role := s.role(cap)
	open := len(s.updates) > 0
	s.mu.Unlock()
	if role == "" {
		fail(w, 403)
		return
	}
	action := strings.TrimPrefix(r.URL.Path, "/api/")
	if action == "sync" && r.Method == "GET" {
		s.sync(w, r, cap)
		return
	}
	if r.Method != "POST" {
		fail(w, 405)
		return
	}
	if (action == "start" || action == "end") && role != "host" || action == "push" && role == "read" {
		fail(w, 403)
		return
	}
	if action != "start" && !open {
		fail(w, 410)
		return
	}
	var data []byte
	var p peer
	switch action {
	case "start", "push":
		var err error
		data, err = io.ReadAll(http.MaxBytesReader(w, r.Body, maxUpdate))
		if err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				fail(w, 413)
			} else {
				fail(w, 400)
			}
			return
		}
		if len(data) < 2 {
			fail(w, 400)
			return
		}
	case "peer", "leave":
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&p); err != nil || !validID.MatchString(p.ID) {
			fail(w, 400)
			return
		}
		if action == "peer" && (!validColor.MatchString(p.Color) || len(p.Name) > 128 || strings.TrimSpace(p.Name) == "" || len(p.Sheet) > 512 || len(p.Topic) > 512) {
			fail(w, 400)
			return
		}
		p.Viewer = role == "read"
		p.Seen = time.Now()
	case "end":
	default:
		fail(w, 404)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.role(cap) != role {
		fail(w, 403)
		return
	}
	if action != "start" && len(s.updates) == 0 {
		fail(w, 410)
		return
	}
	switch action {
	case "start":
		if len(s.updates) != 0 {
			fail(w, 409)
			return
		}
		s.edit = token()
		s.read = token()
		s.updates = [][]byte{data}
		s.total = len(data)
		s.changed()
		result(w, map[string]string{"edit": s.edit, "read": s.read, "public": s.public})
		return
	case "push":
		if s.total+len(data) > maxLog || len(s.updates) >= maxChanges {
			fail(w, 507)
			return
		}
		s.updates = append(s.updates, data)
		s.total += len(data)
		s.changed()
	case "peer":
		s.expire()
		if _, exists := s.peers[p.ID]; !exists && len(s.peers) >= maxMembers {
			fail(w, 429)
			return
		}
		s.peers[p.ID] = p
		s.changed()
	case "leave":
		delete(s.peers, p.ID)
		s.changed()
	case "end":
		s.clear()
	}
	w.WriteHeader(204)
}
func (s *room) expire() {
	for id, p := range s.peers {
		if time.Since(p.Seen) > ttl {
			delete(s.peers, id)
			s.changed()
		}
	}
}
func (s *room) sync(w http.ResponseWriter, r *http.Request, cap string) {
	rev, err := strconv.Atoi(r.URL.Query().Get("rev"))
	epoch, _ := strconv.Atoi(r.URL.Query().Get("epoch"))
	if err != nil || rev < 0 {
		fail(w, 400)
		return
	}
	s.mu.Lock()
	s.expire()
	if rev == len(s.updates) && epoch == s.epoch && rev > 0 {
		wait := s.notify
		s.mu.Unlock()
		select {
		case <-wait:
		case <-r.Context().Done():
			return
		case <-time.After(10 * time.Second):
		}
		s.mu.Lock()
		s.expire()
	}
	role := s.role(cap)
	if role == "" || len(s.updates) == 0 || rev > len(s.updates) {
		s.mu.Unlock()
		fail(w, 410)
		return
	}
	status := state{Role: role, Epoch: s.epoch, Rev: len(s.updates), Updates: s.updates[rev:], Peers: []peer{}}
	for _, p := range s.peers {
		status.Peers = append(status.Peers, p)
	}
	s.mu.Unlock()
	result(w, status)
}
