package ramstate

import "testing"

func TestBuiltInWhitelist(t *testing.T) {
	w, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if len(w.Spans) > 8 {
		t.Errorf("a tick takes %d requests; want only a few", len(w.Spans))
	}
	for _, f := range w.Fields {
		inside := false
		for _, s := range w.Spans {
			inside = inside || (f.Offset >= s.Offset && f.Offset+f.Size <= s.Offset+s.Size)
		}
		if !inside {
			t.Errorf("%s is not covered by any span", f.Name)
		}
	}
}

func TestModeOf(t *testing.T) {
	for state, want := range map[int]Mode{0x08: Play, 0x0B: Door, 0x0C: Menu, 0x0F: Menu, 0x12: Menu, 0x04: Title, 0x1F: Title, 0x2A: Title, 0x19: Other} {
		if got := ModeOf(state); got != want {
			t.Errorf("ModeOf(%#x) = %s, want %s", state, got, want)
		}
	}
}
