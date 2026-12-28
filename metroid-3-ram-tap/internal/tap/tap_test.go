package tap_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"testing"
	"time"

	"github.com/tphummel/junk/metroid-3-ram-tap/internal/ramstate"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/retroarch"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/retroarch/fake"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/tap"
)

type log struct{ bytes.Buffer }

func (*log) Close() error { return nil }

type rig struct {
	t     *testing.T
	emu   *fake.Server
	tap   *tap.Tap
	out   log
	got   []tap.Record
	now   time.Time
	dumps int
}

func newRig(t *testing.T) *rig {
	emu, err := fake.Start()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { emu.Close() })
	client, err := retroarch.Dial(emu.Addr(), 100*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { client.Close() })
	list, err := ramstate.Load("")
	if err != nil {
		t.Fatal(err)
	}
	r := &rig{t: t, emu: emu, now: time.Date(2026, 12, 27, 15, 0, 0, 0, time.UTC)}
	r.tap = tap.New(client, list, tap.Options{
		Unreachable: time.Second,
		Open:        func(string) (io.WriteCloser, error) { return &r.out, nil },
		Notify:      func(rec tap.Record) { r.got = append(r.got, rec) },
		FullRAM: func(_ string, n int) (string, error) {
			r.dumps = n
			return fmt.Sprint(n), nil
		},
	})
	return r
}

// tick polls once and returns the types of the records it wrote.
func (r *rig) tick() []string {
	r.t.Helper()
	before := len(r.got)
	r.now = r.now.Add(250 * time.Millisecond)
	if err := r.tap.Tick(r.now); err != nil {
		r.t.Fatal(err)
	}
	var types []string
	for _, rec := range r.got[before:] {
		types = append(types, rec.Type)
	}
	return types
}

func (r *rig) want(types ...string) {
	r.t.Helper()
	if got := r.tick(); !slices.Equal(got, types) {
		r.t.Fatalf("records = %v, want %v", got, types)
	}
}

func TestSession(t *testing.T) {
	r := newRig(t)
	r.emu.Set16(0x0998, 0x08)
	r.emu.Set16(0x09DC, 59) // just short of the first minute
	r.want("session_start")
	r.want()

	// A change is logged once it has held for two polls, stamped when first seen.
	r.emu.Set16(0x09C8, 5)
	first := r.now.Add(250 * time.Millisecond)
	r.want()
	r.want("change")
	c := r.got[len(r.got)-1]
	if !c.T.Equal(first) || len(c.Changes) != 1 || c.Changes[0].Name != "maxMissiles" || c.Changes[0].New != 5 {
		t.Fatalf("change = %+v", c)
	}
	r.want()

	// A value that does not hold is dropped.
	r.emu.Set16(0x09C8, 10)
	r.want()
	r.emu.Set16(0x09C8, 5)
	r.want()

	// Position, the clock's frames and the map are never diffed.
	r.emu.Set16(0x0AF6, 300)
	r.emu.Set16(0x09DA, 30)
	r.emu.Set(0x07F7, 0xFF)
	r.want()
	r.want()

	r.emu.Set16(0x09DC, 0)
	r.emu.Set16(0x09DE, 1)
	r.want("clock")

	r.emu.SetStatus(retroarch.Paused)
	r.want("status")
	if s := r.got[len(r.got)-1]; s.IGT == nil {
		t.Fatal("status record has no game clock")
	}
	r.emu.SetStatus(retroarch.Playing)
	r.want("status")

	// The menu does not end the session, and its values are trusted.
	r.emu.Set16(0x0998, 0x0F)
	r.want("mode")

	// Title screen values are junk and are not logged.
	r.emu.Set16(0x0998, 0x04)
	r.emu.Set16(0x09C4, 999)
	r.want("mode")
	r.want()

	// Coming back is a load: the difference is logged, but no minutes are filled in.
	r.emu.Set16(0x0998, 0x08)
	r.emu.Set16(0x09DE, 4)
	r.want("clock_jump", "mode")
	r.want("change")

	r.emu.SetSilent(true)
	seen := r.now
	for range 3 {
		r.want()
	}
	r.want("session_end")
	end := r.got[len(r.got)-1]
	if end.Reason != "emulator_unreachable" || !end.T.Equal(seen) {
		t.Fatalf("session_end = %+v, want it stamped %s", end, seen)
	}

	for _, line := range bytes.Split(bytes.TrimSpace(r.out.Bytes()), []byte("\n")) {
		if !json.Valid(line) {
			t.Fatalf("not JSON: %s", line)
		}
	}
}

func TestStateRoomAndClockJumps(t *testing.T) {
	r := newRig(t)
	r.emu.Set16(0x0998, 0x09)
	r.emu.Set16(0x079B, 0x91F8)
	r.emu.Set16(0x09DE, 10)
	r.want("session_start")

	// A new state in the same group is logged, with where Samus was.
	r.emu.Set16(0x0998, 0x0B)
	r.emu.Set16(0x0AF6, 300)
	r.want("state")
	got := r.got[len(r.got)-1]
	if *got.GameState != 0x0B || got.At == nil || got.At.Room != "91f8" || got.At.X != 300 {
		t.Fatalf("state record = %+v, at %+v", got, got.At)
	}

	// A change carries the room and position from the poll that first saw it.
	r.emu.Set16(0x09C6, 1)
	r.want()
	r.emu.Set16(0x0AF6, 400)
	r.want("change")
	if at := r.got[len(r.got)-1].At; at == nil || at.X != 300 {
		t.Fatalf("change at %+v, want x 300", at)
	}

	// The clock going back is a loaded state, even when nothing else differs.
	r.emu.Set16(0x09DE, 8)
	r.want("clock_jump")
	if from := r.got[len(r.got)-1].From; *from != [3]int{0, 10, 0} {
		t.Fatalf("jumped from %v", *from)
	}
	// So is a leap forward, which fills in no minutes.
	r.emu.Set16(0x09DE, 30)
	r.want("clock_jump")
	r.want()
}

func TestMapStationIsLogged(t *testing.T) {
	r := newRig(t)
	r.emu.Set16(0x0998, 0x08)
	r.want("session_start")
	r.emu.Set(0xD90A, 0xFF) // Norfair
	r.want()
	r.want("change")
	c := r.got[len(r.got)-1].Changes
	if len(c) != 1 || c[0].Name != "mapStations" || c[0].New != "0000ff0000000000" {
		t.Fatalf("changes = %+v", c)
	}
}

func TestSnapshotsHoldCurrentValues(t *testing.T) {
	r := newRig(t)
	r.emu.Set16(0x0998, 0x08)
	r.want("session_start")

	// None of these is diffed, but a snapshot must show them as they are now.
	r.emu.Set16(0x0AF6, 500)
	r.emu.Set16(0x09DA, 30)
	r.emu.Set(0x07F7, 0xFF)
	r.want()
	r.emu.Set16(0x09C8, 5) // still being debounced
	r.want()
	if err := r.tap.End(r.now, "stop"); err != nil {
		t.Fatal(err)
	}
	snap := r.got[len(r.got)-1].Snapshot
	if snap["x"] != 500 || snap["clockFrames"] != 30 || snap["mapHere"].(string)[:2] != "ff" {
		t.Errorf("stale snapshot: x %v, frames %v", snap["x"], snap["clockFrames"])
	}
	if snap["maxMissiles"] != 0 {
		t.Errorf("maxMissiles = %v before it was accepted", snap["maxMissiles"])
	}
}

func TestEscapeAndSignedPosition(t *testing.T) {
	r := newRig(t)
	r.emu.Set16(0x0998, 0x08)
	r.emu.Set16(0x0AF6, 65521)
	r.want("session_start")
	if at := r.got[0].At; at.X != -15 {
		t.Fatalf("x = %d, want -15", at.X)
	}
	r.emu.Set16(0x0943, 0x8006)
	r.emu.Set(0x0945, 0x33, 0x35, 0x00) // binary-coded decimal: 0:35.33
	r.want()
	r.emu.Set16(0x0998, 0x20)
	r.want("mode", "escape")
	got := r.got[len(r.got)-1]
	if got.Outcome != "escaped" || got.Timer != "0:35.33" {
		t.Fatalf("escape = %+v", got)
	}
	r.emu.Set16(0x0998, 0x21)
	r.want("state")
}

func TestContentUnloadedEndsTheSession(t *testing.T) {
	r := newRig(t)
	r.want("session_start") // attached on the title screen
	r.want()
	r.emu.Set16(0x0998, 0x08)
	r.want("mode", "snapshot")
	// One full read serves every record of a tick.
	if a, b := r.got[len(r.got)-2], r.got[len(r.got)-1]; a.RAM == "" || a.RAM != b.RAM || r.dumps != 2 {
		t.Fatalf("ram refs %q and %q after %d reads", a.RAM, b.RAM, r.dumps)
	}
	r.emu.SetStatus(retroarch.Contentless)
	r.want("session_end")
	r.want()
}
