package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/tphummel/junk/metroid-3-ram-tap/internal/config"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/ramstate"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/retroarch"
	"github.com/tphummel/junk/metroid-3-ram-tap/internal/tap"
)

// runTap polls until interrupted. It logs raw diffs; it does not yet track a run.
func runTap(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("run", flag.ContinueOnError)
	flags.SetOutput(stderr)
	fullRAM := flags.Bool("full-ram", false, "also save all 128 KB of work RAM with every record (or RAMTAP_FULL_RAM=true)")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := poll(ctx, stdout, *fullRAM); err != nil {
		fmt.Fprintln(stderr, "ram-tap run:", err)
		return 1
	}
	return 0
}

func poll(ctx context.Context, stdout io.Writer, fullRAM bool) error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	list, err := ramstate.Load(cfg.Whitelist)
	if err != nil {
		return err
	}
	emu, err := retroarch.Dial(cfg.RetroArchAddr, 200*time.Millisecond)
	if err != nil {
		return err
	}
	defer emu.Close()

	// Run ids come from the tracker, which is not built yet.
	dir := filepath.Join(cfg.DataDir, "runs", "unassigned")
	opts := tap.Options{
		Version:       version,
		Unreachable:   5 * time.Second,
		SnapshotEvery: 5 * time.Minute,
		Open: func(id string) (io.WriteCloser, error) {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, err
			}
			return os.OpenFile(filepath.Join(dir, "ramtap-"+id+".jsonl"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		},
		Notify: func(r tap.Record) { fmt.Fprintln(stdout, line(r)) },
	}
	if fullRAM || cfg.FullRAM {
		opts.FullRAM = func(id string, n int) (string, error) { return saveRAM(emu, dir, id, n) }
		fmt.Fprintln(stdout, "saving full work RAM with every record")
	}
	t := tap.New(emu, list, opts)
	fmt.Fprintf(stdout, "polling %s every %s, logging to %s\n", cfg.RetroArchAddr, cfg.PollInterval, dir)

	ticker := time.NewTicker(cfg.PollInterval)
	defer ticker.Stop()
	for {
		if err := t.Tick(time.Now()); err != nil {
			return errors.Join(err, t.End(time.Now(), "error"))
		}
		select {
		case <-ctx.Done():
			return t.End(time.Now(), "stop")
		case <-ticker.C:
		}
	}
}

// saveRAM writes one compressed copy of work RAM beside the session's log and
// returns its path relative to the log.
func saveRAM(emu *retroarch.Client, dir, id string, n int) (string, error) {
	ram, err := emu.ReadAll()
	if err != nil {
		return "", nil // the record is still written; the gap shows as a missing "ram"
	}
	folder := "ramtap-" + id + ".ram"
	if err := os.MkdirAll(filepath.Join(dir, folder), 0o755); err != nil {
		return "", err
	}
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	if _, err := z.Write(ram); err != nil {
		return "", err
	}
	if err := z.Close(); err != nil {
		return "", err
	}
	name := fmt.Sprintf("%s/%06d.bin.gz", folder, n)
	return name, os.WriteFile(filepath.Join(dir, filepath.FromSlash(name)), b.Bytes(), 0o644)
}

// line is the plain one-line form of a record.
func line(r tap.Record) string {
	s := r.T.Format("15:04:05.0")
	if r.IGT != nil {
		s += fmt.Sprintf("  %d:%02d:%02d", r.IGT[0], r.IGT[1], r.IGT[2])
	} else {
		s += "  -:--:--"
	}
	s += fmt.Sprintf("  %-13s", r.Type)
	if r.At != nil {
		s += fmt.Sprintf(" %s %4d,%-4d", r.At.Room, r.At.X, r.At.Y)
	}
	if r.Mode != "" {
		s += " " + string(r.Mode)
	}
	if r.GameState != nil {
		s += fmt.Sprintf(" %02x", *r.GameState)
	}
	if r.From != nil {
		s += fmt.Sprintf(" from %d:%02d:%02d", r.From[0], r.From[1], r.From[2])
	}
	if r.Status != "" {
		s += " " + r.Status
	}
	if r.Outcome != "" {
		s += " " + r.Outcome
	}
	if r.Timer != "" {
		s += " timer " + r.Timer
	}
	if r.Type == "session_end" {
		s += " " + r.Reason
	}
	for _, c := range r.Changes {
		if old, ok := c.Old.(int); ok {
			s += fmt.Sprintf(" %s %d>%d", c.Name, old, c.New)
		} else {
			s += " " + c.Name
		}
	}
	return s
}
