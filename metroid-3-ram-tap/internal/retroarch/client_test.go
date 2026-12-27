package retroarch_test

import (
	"bytes"
	"testing"
	"time"

	"github.com/tphummel/junk/metroid-3-ram-tap/internal/retroarch"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/retroarch/fake"
)

func TestClient(t *testing.T) {
	s, err := fake.Start()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	c, err := retroarch.Dial(s.Addr(), 100*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	s.Set(0x0998, 0x08, 0x00)
	got, err := c.ReadRAM(0x0998, 2) // the reply says "998", without the leading zero
	if err != nil || !bytes.Equal(got, []byte{8, 0}) {
		t.Fatalf("ReadRAM = %v, %v", got, err)
	}
	st, err := c.Status()
	want := retroarch.Status{State: retroarch.Playing, Core: "super_nes", Content: "fake", CRC: "d63ed5f8"}
	if err != nil || st != want {
		t.Fatalf("Status = %+v, %v", st, err)
	}
	if err := c.PauseToggle(); err != nil {
		t.Fatal(err)
	}
	if st, err = c.Status(); err != nil || st.State != retroarch.Paused {
		t.Fatalf("after toggle: %+v, %v", st, err)
	}
	s.Set(0x1FFFF, 0xAB)
	all, err := c.ReadAll()
	if err != nil || len(all) != retroarch.RAMSize || all[0x1FFFF] != 0xAB || all[0x0998] != 8 {
		t.Fatalf("ReadAll: %d bytes, %v", len(all), err)
	}
	s.SetSilent(true)
	if _, err := c.ReadRAM(0, 1); err == nil {
		t.Fatal("want an error when nothing answers")
	}
}
