// Package ramstate holds the address whitelist and decodes what is read from it.
package ramstate

import (
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strconv"
)

//go:embed whitelist.json
var builtin []byte

// The kinds of field. A field with no kind is a number whose changes are logged.
const (
	KindBytes = "bytes" // a flag array, logged as hex when it changes
	KindLive  = "live"  // read every tick, never diffed (position)
	KindMap   = "map"   // read every tick, never diffed (explored map)
)

// Field is one named value in work RAM.
type Field struct {
	Name   string
	Kind   string
	Offset int
	Size   int
}

// Diffed reports whether a change to the field is written to the log.
func (f Field) Diffed() bool { return f.Kind == "" || f.Kind == KindBytes || f.Kind == "pauseScreen" }

// Span is a contiguous block to read in one request.
type Span struct{ Offset, Size int }

// Whitelist is every address the tool reads.
type Whitelist struct {
	Fields []Field
	Spans  []Span
	Hash   string
}

// Load reads the whitelist from path, or the built-in one when path is empty.
func Load(path string) (*Whitelist, error) {
	raw := builtin
	if path != "" {
		var err error
		if raw, err = os.ReadFile(path); err != nil {
			return nil, err
		}
	}
	var file struct {
		Fields []struct {
			Name, Addr, Kind string
			Size             int
		}
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		return nil, fmt.Errorf("whitelist: %w", err)
	}
	w := &Whitelist{Hash: fmt.Sprintf("sha256:%x", sha256.Sum256(raw))}
	seen := map[string]bool{}
	for _, f := range file.Fields {
		at, err := strconv.ParseUint(f.Addr, 16, 32)
		if err != nil || f.Size < 1 || int(at)+f.Size > 0x20000 || seen[f.Name] {
			return nil, fmt.Errorf("whitelist: bad or repeated field %q", f.Name)
		}
		numeric := f.Kind != KindBytes && f.Kind != KindMap
		if numeric && f.Size > 2 {
			return nil, fmt.Errorf("whitelist: field %q is a number and must be 1 or 2 bytes", f.Name)
		}
		seen[f.Name] = true
		w.Fields = append(w.Fields, Field{Name: f.Name, Kind: f.Kind, Offset: int(at), Size: f.Size})
	}
	for _, name := range []string{"gameState", "clockFrames", "clockSeconds", "clockMinutes", "clockHours"} {
		if !seen[name] {
			return nil, fmt.Errorf("whitelist: missing field %q", name)
		}
	}
	w.Spans = spans(w.Fields)
	return w, nil
}

// spans merges fields that lie close together, so a tick needs only a few requests.
func spans(fields []Field) []Span {
	const gap, limit = 64, 4096
	sorted := append([]Field(nil), fields...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].Offset < sorted[j].Offset })
	var out []Span
	for _, f := range sorted {
		end := f.Offset + f.Size
		if n := len(out); n > 0 && f.Offset <= out[n-1].Offset+out[n-1].Size+gap && end-out[n-1].Offset <= limit {
			out[n-1].Size = max(out[n-1].Size, end-out[n-1].Offset)
			continue
		}
		out = append(out, Span{f.Offset, f.Size})
	}
	return out
}

// Reader reads work RAM.
type Reader interface {
	ReadRAM(offset, n int) ([]byte, error)
}

// Sample is one tick's values, by field name.
type Sample map[string][]byte

// Read takes one sample.
func (w *Whitelist) Read(r Reader) (Sample, error) {
	blocks := make([][]byte, len(w.Spans))
	for i, s := range w.Spans {
		b, err := r.ReadRAM(s.Offset, s.Size)
		if err != nil {
			return nil, err
		}
		blocks[i] = b
	}
	out := Sample{}
	for _, f := range w.Fields {
		for i, s := range w.Spans {
			if f.Offset >= s.Offset && f.Offset+f.Size <= s.Offset+s.Size {
				out[f.Name] = blocks[i][f.Offset-s.Offset : f.Offset-s.Offset+f.Size]
				break
			}
		}
	}
	return out, nil
}

// Number is a field as a little-endian integer.
func (s Sample) Number(name string) int {
	v := 0
	for i, b := range s[name] {
		if i < 4 {
			v |= int(b) << (8 * i)
		}
	}
	return v
}

// Value is a field as it appears in the log: a number, or hex for a flag array.
func (s Sample) Value(f Field) any {
	if f.Kind == KindBytes || f.Kind == KindMap {
		return hex.EncodeToString(s[f.Name])
	}
	return s.Number(f.Name)
}

// Signed is a two-byte field as a signed number. Positions go negative at screen edges.
func (s Sample) Signed(name string) int { return int(int16(s.Number(name))) }

// Countdown is the escape timer, "M:SS.CC", or "" when none has been started. The
// game keeps it in binary-coded decimal and freezes it when Samus gets out.
func (s Sample) Countdown() string {
	if s.Number("timerStatus") == 0 {
		return ""
	}
	return fmt.Sprintf("%x:%02x.%02x", s.Number("timerMinutes"), s.Number("timerSeconds"), s.Number("timerCentis"))
}

// Clock is the in-game time.
type Clock struct{ Hours, Minutes, Seconds, Frames int }

// Clock reads the in-game time.
func (s Sample) Clock() Clock {
	return Clock{s.Number("clockHours"), s.Number("clockMinutes"), s.Number("clockSeconds"), s.Number("clockFrames")}
}

// TotalFrames is the clock as a frame count, 60 to a second.
func (c Clock) TotalFrames() int { return (c.TotalMinutes()*60+c.Seconds)*60 + c.Frames }

// TotalMinutes counts whole minutes on the game clock.
func (c Clock) TotalMinutes() int { return c.Hours*60 + c.Minutes }

// Mode groups the game's states.
type Mode string

// The modes.
const (
	Play  Mode = "play"
	Door  Mode = "door"
	Menu  Mode = "menu"
	Title Mode = "title"
	Other Mode = "other"
)

// ModeOf classifies the game state at $0998. Play and the menu values (0C to 12) were
// seen on a running game; the door and death values are not yet verified.
func ModeOf(state int) Mode {
	switch {
	case state == 0x08:
		return Play
	case state >= 0x09 && state <= 0x0B:
		return Door
	case state >= 0x0C && state <= 0x12:
		return Menu
	case state <= 0x07 || state == 0x1E || state == 0x1F || // title, file select, loading, new game setup
		(state >= 0x28 && state <= 0x2C): // attract demo
		return Title
	default:
		return Other
	}
}

// Trusted reports whether progress values mean anything in this mode.
func (m Mode) Trusted() bool { return m == Play || m == Door || m == Menu }
