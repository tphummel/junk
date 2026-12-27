// Package fake is an in-process stand-in for RetroArch's network command port, for tests.
// Its replies copy the formats seen from RetroArch 1.22.2 with the Snes9x core.
package fake

import (
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
)

// Server holds 128 KB of work RAM and a play status.
type Server struct {
	conn   *net.UDPConn
	mu     sync.Mutex
	ram    [0x20000]byte
	status string
	silent bool
}

// Start listens on a free localhost port.
func Start() (*Server, error) {
	conn, err := net.ListenUDP("udp", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		return nil, err
	}
	s := &Server{conn: conn, status: "PLAYING"}
	go s.serve()
	return s, nil
}

// Addr is the address to dial.
func (s *Server) Addr() string { return s.conn.LocalAddr().String() }

// Close stops the server.
func (s *Server) Close() error { return s.conn.Close() }

// Set writes bytes into work RAM.
func (s *Server) Set(offset int, b ...byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	copy(s.ram[offset:], b)
}

// Set16 writes a little-endian 16-bit value.
func (s *Server) Set16(offset, v int) { s.Set(offset, byte(v), byte(v>>8)) }

// SetStatus sets PLAYING, PAUSED or CONTENTLESS.
func (s *Server) SetStatus(state string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.status = state
}

// SetSilent makes the server ignore every command, as a closed emulator does.
func (s *Server) SetSilent(silent bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.silent = silent
}

func (s *Server) serve() {
	buf := make([]byte, 2048)
	for {
		n, from, err := s.conn.ReadFromUDP(buf)
		if err != nil {
			return
		}
		if reply := s.handle(strings.Fields(string(buf[:n]))); reply != "" {
			_, _ = s.conn.WriteToUDP([]byte(reply+"\n"), from)
		}
	}
}

func (s *Server) handle(f []string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.silent || len(f) == 0 {
		return ""
	}
	switch f[0] {
	case "GET_STATUS":
		if s.status == "CONTENTLESS" {
			return "GET_STATUS CONTENTLESS"
		}
		return "GET_STATUS " + s.status + " super_nes,fake,crc32=d63ed5f8"
	case "PAUSE_TOGGLE":
		if s.status == "PLAYING" {
			s.status = "PAUSED"
		} else if s.status == "PAUSED" {
			s.status = "PLAYING"
		}
	case "READ_CORE_RAM":
		if len(f) != 3 {
			return ""
		}
		at, err1 := strconv.ParseUint(f[1], 16, 32)
		n, err2 := strconv.Atoi(f[2])
		if err1 != nil || err2 != nil || n < 0 || int(at)+n > len(s.ram) {
			return ""
		}
		var b strings.Builder
		fmt.Fprintf(&b, "READ_CORE_RAM %x", at)
		for _, v := range s.ram[at : int(at)+n] {
			fmt.Fprintf(&b, " %02X", v)
		}
		return b.String()
	}
	return ""
}
