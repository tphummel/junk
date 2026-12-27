// Package retroarch is the UDP client for RetroArch's network commands:
// READ_CORE_RAM, GET_STATUS and PAUSE_TOGGLE, with timeouts and one retry.
package retroarch

import (
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"time"
)

// Status is the reply to GET_STATUS.
type Status struct {
	State   string `json:"status"` // PLAYING, PAUSED or CONTENTLESS
	Content string `json:"content,omitempty"`
	Core    string `json:"core,omitempty"` // RetroArch reports the system id, for example super_nes
	CRC     string `json:"crc,omitempty"`
}

// The states GET_STATUS reports.
const (
	Playing     = "PLAYING"
	Paused      = "PAUSED"
	Contentless = "CONTENTLESS"
)

// Client talks to one RetroArch instance. It is not safe for concurrent use.
type Client struct {
	conn    net.Conn
	timeout time.Duration
	buf     []byte
}

// Dial prepares a client. UDP has no handshake, so it succeeds even when RetroArch is not running.
func Dial(addr string, timeout time.Duration) (*Client, error) {
	conn, err := net.Dial("udp", addr)
	if err != nil {
		return nil, err
	}
	return &Client{conn: conn, timeout: timeout, buf: make([]byte, 65536)}, nil
}

// Close releases the socket.
func (c *Client) Close() error { return c.conn.Close() }

// ReadRAM reads n bytes of work RAM starting at offset (the $7Exxxx address minus $7E0000).
func (c *Client) ReadRAM(offset, n int) ([]byte, error) {
	var data []byte
	err := c.exchange(fmt.Sprintf("READ_CORE_RAM %x %d", offset, n), func(reply string) (bool, error) {
		f := strings.Fields(reply)
		if len(f) < 3 || f[0] != "READ_CORE_RAM" {
			return false, nil
		}
		// RetroArch echoes the address without leading zeros, so compare numbers.
		if at, err := strconv.ParseUint(f[1], 16, 32); err != nil || int(at) != offset {
			return false, nil
		}
		if f[2] == "-1" {
			return true, fmt.Errorf("RetroArch cannot read %d bytes at %#x: %s", n, offset, reply)
		}
		if len(f)-2 != n {
			return false, nil // a late reply to a read of another length
		}
		b, err := hex.DecodeString(strings.Join(f[2:], ""))
		if err != nil || len(b) != n {
			return true, fmt.Errorf("bad reply to a read at %#x", offset)
		}
		data = b
		return true, nil
	})
	return data, err
}

// Status asks whether content is running.
func (c *Client) Status() (Status, error) {
	var s Status
	err := c.exchange("GET_STATUS", func(reply string) (bool, error) {
		rest, ok := strings.CutPrefix(reply, "GET_STATUS ")
		if !ok {
			return false, nil
		}
		state, detail, _ := strings.Cut(rest, " ")
		s.State = state
		// detail is "system,content name,crc32=xxxxxxxx"; the name may itself hold commas.
		if first := strings.Index(detail, ","); first >= 0 {
			s.Core, detail = detail[:first], detail[first+1:]
		}
		if last := strings.LastIndex(detail, ",crc32="); last >= 0 {
			s.CRC, detail = detail[last+len(",crc32="):], detail[:last]
		}
		s.Content = detail
		return true, nil
	})
	return s, err
}

// PauseToggle flips between playing and paused. RetroArch sends no reply.
func (c *Client) PauseToggle() error {
	_, err := c.conn.Write([]byte("PAUSE_TOGGLE"))
	return err
}

// exchange sends a command and waits for the reply that handle accepts, retrying once.
func (c *Client) exchange(command string, handle func(string) (bool, error)) error {
	var last error
	for attempt := 0; attempt < 2; attempt++ {
		if _, err := c.conn.Write([]byte(command)); err != nil {
			last = err
			continue
		}
		if err := c.conn.SetReadDeadline(time.Now().Add(c.timeout)); err != nil {
			return err
		}
		for {
			n, err := c.conn.Read(c.buf)
			if err != nil {
				last = err
				break
			}
			done, err := handle(strings.TrimSpace(string(c.buf[:n])))
			if done {
				return err
			}
		}
	}
	return errors.Join(fmt.Errorf("no reply from RetroArch to %q", command), last)
}
