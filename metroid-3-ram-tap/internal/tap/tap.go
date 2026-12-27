// Package tap turns successive reads into the append-only JSONL log: session
// bounds, debounced diffs, game state and pause changes, clock minutes and jumps,
// and snapshots. Records carry the game clock and where Samus was.
package tap

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"time"

	"github.com/tphummel/junk/metroid-3-ram-tap/internal/ramstate"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/retroarch"
)

// Emulator is what the tap needs from RetroArch.
type Emulator interface {
	ramstate.Reader
	Status() (retroarch.Status, error)
}

// Options tune the tap.
type Options struct {
	Version       string
	Unreachable   time.Duration // silence that ends a session
	SnapshotEvery time.Duration
	// Open starts the log for a new session.
	Open func(sessionID string) (io.WriteCloser, error)
	// FullRAM, if set, saves the whole of work RAM and returns where. It is called at
	// most once a tick, for the records that tick writes. It returns "" and no error
	// when the emulator does not answer.
	FullRAM func(sessionID string, n int) (string, error)
	// Notify, if set, sees every record after it is written.
	Notify func(Record)
}

// Record is one line of the log.
type Record struct {
	Type       string            `json:"type"`
	T          time.Time         `json:"t"`
	IGT        *[3]int           `json:"igt,omitempty"` // hours, minutes, seconds
	Frames     int               `json:"frames,omitempty"`
	At         *Position         `json:"at,omitempty"`
	From       *[3]int           `json:"from,omitempty"` // the clock before a jump
	Mode       ramstate.Mode     `json:"mode,omitempty"`
	GameState  *int              `json:"gameState,omitempty"`
	Status     string            `json:"status,omitempty"`
	SessionID  string            `json:"sessionId,omitempty"`
	Reason     string            `json:"reason,omitempty"`
	DetectedAt *time.Time        `json:"detectedAt,omitempty"`
	Tool       *Tool             `json:"tool,omitempty"`
	RetroArch  *retroarch.Status `json:"retroarch,omitempty"`
	Changes    []Change          `json:"changes,omitempty"`
	Timer      string            `json:"timer,omitempty"`   // the escape countdown, on state changes
	Outcome    string            `json:"outcome,omitempty"` // of an escape: escaped or expired
	RAM        string            `json:"ram,omitempty"`     // the full RAM file read as this was written
	Snapshot   map[string]any    `json:"snapshot,omitempty"`
	Polls      int               `json:"polls,omitempty"`
	Missed     int               `json:"missed,omitempty"`
}

// Position is where Samus was: the room header pointer, the area and her pixel position.
type Position struct {
	Room string `json:"room"` // hex, as the game holds it
	Area int    `json:"area"`
	X    int    `json:"x"`
	Y    int    `json:"y"`
}

func position(s ramstate.Sample) Position {
	return Position{fmt.Sprintf("%04x", s.Number("room")), s.Number("area"), s.Signed("x"), s.Signed("y")}
}

// Tool identifies the code and address table that wrote a log.
type Tool struct {
	Version   string `json:"version"`
	Whitelist string `json:"whitelist"`
}

// Change is one field that held a new value for two polls.
type Change struct {
	Addr int    `json:"addr"`
	Name string `json:"name"`
	Old  any    `json:"old"`
	New  any    `json:"new"`
}

type pending struct {
	value []byte
	at    time.Time
	clock ramstate.Clock
	pos   Position
}

// Tap holds the state of the current session.
type Tap struct {
	emu  Emulator
	list *ramstate.Whitelist
	opts Options

	log          io.WriteCloser
	status       string
	mode         ramstate.Mode
	state        int // the value at $0998
	pos          Position
	clockAt      time.Time       // when clock and pos were read
	base         ramstate.Sample // accepted values; nil until the first trusted read
	latest       ramstate.Sample // the last trusted read
	pending      map[string]pending
	clock        ramstate.Clock
	haveClock    bool
	minuteSeen   int
	lastSeen     time.Time
	lastSnapshot time.Time
	polls        int
	missed       int
	id           string
	dumps        int
	ramRef       string
	ramDone      bool // this tick's full read has been made
}

// New makes a tap. No session starts until the game first answers.
func New(emu Emulator, list *ramstate.Whitelist, opts Options) *Tap {
	return &Tap{emu: emu, list: list, opts: opts}
}

// Tick polls once. Silence from the emulator is not an error; a failed log write is.
func (t *Tap) Tick(now time.Time) error {
	t.ramRef, t.ramDone = "", false
	status, err := t.emu.Status()
	if err != nil {
		return t.miss(now)
	}
	if status.State == retroarch.Contentless {
		return t.End(now, "content_unloaded")
	}
	sample, err := t.list.Read(t.emu)
	if err != nil {
		return t.miss(now)
	}
	state := sample.Number("gameState")
	mode := ramstate.ModeOf(state)

	if t.log == nil {
		return t.start(now, status, sample, state, mode)
	}
	t.polls++
	t.lastSeen = now

	if status.State != t.status {
		t.status = status.State
		if err := t.write(t.stamp(Record{Type: "status", T: now, Status: status.State})); err != nil {
			return err
		}
	}
	if mode.Trusted() {
		if err := t.observe(now, sample); err != nil {
			return err
		}
	}
	// Every change of game state is logged at once: "mode" when it moves to another
	// group, "state" within one.
	if state != t.state {
		previous := t.mode
		kind := "state"
		if mode != previous {
			kind = "mode"
		}
		t.mode, t.state = mode, state
		if err := t.write(t.stamp(Record{Type: kind, T: now, Mode: mode, GameState: &state, Timer: sample.Countdown()})); err != nil {
			return err
		}
		if err := t.escape(now, state, sample); err != nil {
			return err
		}
		if !mode.Trusted() {
			t.pending = nil
		} else if !previous.Trusted() && mode != previous {
			t.haveMinute(sample.Clock()) // a load: do not fill in minutes across it
		}
	}
	if !mode.Trusted() {
		return nil
	}
	if t.base == nil {
		return t.snapshot(now, sample)
	}
	if err := t.minutes(now, sample.Clock()); err != nil {
		return err
	}
	if err := t.diff(now, sample); err != nil {
		return err
	}
	if t.opts.SnapshotEvery > 0 && now.Sub(t.lastSnapshot) >= t.opts.SnapshotEvery {
		return t.snapshot(now, sample)
	}
	return nil
}

// End closes the current session, if there is one.
func (t *Tap) End(now time.Time, reason string) error {
	if t.log == nil {
		return nil
	}
	if reason == "stop" {
		t.ramRef, t.ramDone = "", false // read afresh
	}
	r := t.stamp(Record{Type: "session_end", T: now, Reason: reason, Polls: t.polls, Missed: t.missed})
	if reason == "emulator_unreachable" {
		detected := now
		r.T, r.DetectedAt = t.lastSeen, &detected
	}
	if t.base != nil {
		r.Snapshot = t.values()
	}
	err := t.write(r)
	if closeErr := t.log.Close(); err == nil {
		err = closeErr
	}
	t.log, t.base, t.latest, t.pending, t.haveClock = nil, nil, nil, nil, false
	return err
}

// escapeOutcomes are the game states that end a countdown: 20 is Ceres blowing up
// and 23 is time running out, both seen. 26, leaving Zebes, is not yet verified.
var escapeOutcomes = map[int]string{0x20: "escaped", 0x23: "expired", 0x26: "escaped"}

// escape records the time left when a countdown ends.
func (t *Tap) escape(now time.Time, state int, sample ramstate.Sample) error {
	outcome, left := escapeOutcomes[state], sample.Countdown()
	if outcome == "" || left == "" {
		return nil
	}
	return t.write(t.stamp(Record{Type: "escape", T: now, Outcome: outcome, Timer: left}))
}

// observe takes the clock and position from a trusted read, and records a clock that
// went backwards or ran ahead of the wall clock: a loaded state or save.
func (t *Tap) observe(now time.Time, sample ramstate.Sample) error {
	t.latest = sample
	clock, had, before, since := sample.Clock(), t.haveClock, t.clock, now.Sub(t.clockAt)
	t.clock, t.pos, t.clockAt, t.haveClock = clock, position(sample), now, true
	moved := clock.TotalFrames() - before.TotalFrames()
	// Two seconds of slack covers slow reads.
	if !had || (moved >= 0 && moved <= int(since.Seconds()*60)+120) {
		return nil
	}
	t.haveMinute(clock)
	return t.write(t.stamp(Record{Type: "clock_jump", T: now, From: &[3]int{before.Hours, before.Minutes, before.Seconds}}))
}

func (t *Tap) miss(now time.Time) error {
	if t.log == nil {
		return nil
	}
	t.missed++
	if now.Sub(t.lastSeen) >= t.opts.Unreachable {
		return t.End(now, "emulator_unreachable")
	}
	return nil
}

func (t *Tap) start(now time.Time, status retroarch.Status, sample ramstate.Sample, state int, mode ramstate.Mode) error {
	id := now.UTC().Format("20060102T150405Z")
	t.ramRef, t.ramDone, t.id, t.dumps = "", false, id, 0
	log, err := t.opts.Open(id)
	if err != nil {
		return err
	}
	t.log, t.status, t.mode, t.state, t.lastSeen = log, status.State, mode, state, now
	t.polls, t.missed, t.base, t.pending, t.haveClock = 1, 0, nil, nil, false
	r := Record{Type: "session_start", T: now, SessionID: id, Reason: "attach", Mode: mode, GameState: &state,
		Tool: &Tool{t.opts.Version, t.list.Hash}, RetroArch: &status}
	if mode.Trusted() {
		t.clock, t.pos, t.clockAt, t.haveClock = sample.Clock(), position(sample), now, true
		t.base, t.latest, t.lastSnapshot = clone(sample), sample, now
		t.haveMinute(t.clock)
		r.Snapshot = t.values()
	}
	return t.write(t.stamp(r))
}

func (t *Tap) snapshot(now time.Time, sample ramstate.Sample) error {
	// A periodic snapshot records accepted values, so a change still being debounced is logged later.
	if t.base == nil {
		t.base = clone(sample)
		t.haveMinute(sample.Clock())
	}
	t.lastSnapshot = now
	return t.write(t.stamp(Record{Type: "snapshot", T: now, Snapshot: t.values()}))
}

// haveMinute restarts minute counting from c.
func (t *Tap) haveMinute(c ramstate.Clock) { t.minuteSeen = c.TotalMinutes() }

// minutes writes one clock record for each in-game minute reached.
func (t *Tap) minutes(now time.Time, c ramstate.Clock) error {
	from, to := t.minuteSeen, c.TotalMinutes()
	t.minuteSeen = to
	// A jump of more than a few minutes is a load, not missed polls.
	if to <= from || to-from > 5 {
		return nil
	}
	for m := from + 1; m <= to; m++ {
		if err := t.write(Record{Type: "clock", T: now, IGT: &[3]int{m / 60, m % 60, 0}, At: &Position{t.pos.Room, t.pos.Area, t.pos.X, t.pos.Y}}); err != nil {
			return err
		}
	}
	return nil
}

// diff logs each value that has now held for two polls, stamped when first seen.
func (t *Tap) diff(now time.Time, sample ramstate.Sample) error {
	next := map[string]pending{}
	var changes []Change
	var first pending
	for _, f := range t.list.Fields {
		v := sample[f.Name]
		if !f.Diffed() || bytes.Equal(v, t.base[f.Name]) {
			continue
		}
		p, ok := t.pending[f.Name]
		if !ok || !bytes.Equal(p.value, v) {
			next[f.Name] = pending{v, now, sample.Clock(), position(sample)}
			continue
		}
		changes = append(changes, Change{f.Offset, f.Name, t.base.Value(f), sample.Value(f)})
		t.base[f.Name] = v
		if first.at.IsZero() || p.at.Before(first.at) {
			first = p
		}
	}
	t.pending = next
	if len(changes) == 0 {
		return nil
	}
	c := first.clock
	return t.write(Record{Type: "change", T: first.at, IGT: &[3]int{c.Hours, c.Minutes, c.Seconds}, Frames: c.Frames, At: &first.pos, Changes: changes})
}

// stamp adds the game clock and position as of the last trusted read.
func (t *Tap) stamp(r Record) Record {
	if t.haveClock {
		pos := t.pos
		r.IGT, r.Frames, r.At = &[3]int{t.clock.Hours, t.clock.Minutes, t.clock.Seconds}, t.clock.Frames, &pos
	}
	return r
}

func (t *Tap) values() map[string]any {
	out := map[string]any{}
	for _, f := range t.list.Fields {
		// Diffed fields show the accepted value, so a change still being debounced is
		// logged later. The rest (clock, position, map) are never accepted: take the latest.
		s := t.latest
		if f.Diffed() {
			s = t.base
		}
		out[f.Name] = s.Value(f)
	}
	return out
}

// clone copies a sample, so that accepting a change does not alter the read it came from.
func clone(s ramstate.Sample) ramstate.Sample { return maps.Clone(s) }

// write appends one line. The log is not buffered, so a crash loses nothing.
func (t *Tap) write(r Record) error {
	// A session that ended because the emulator went away has nothing to read.
	if t.opts.FullRAM != nil && r.Reason != "emulator_unreachable" && r.Reason != "content_unloaded" {
		if !t.ramDone {
			t.ramDone = true
			t.dumps++
			ref, err := t.opts.FullRAM(t.id, t.dumps)
			if err != nil {
				return err
			}
			t.ramRef = ref
		}
		r.RAM = t.ramRef
	}
	line, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if _, err := t.log.Write(append(line, '\n')); err != nil {
		return err
	}
	if t.opts.Notify != nil {
		t.opts.Notify(r)
	}
	return nil
}
