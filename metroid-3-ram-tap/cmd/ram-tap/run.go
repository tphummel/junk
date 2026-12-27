package main

import (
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
	if err := flags.Parse(args); err != nil {
		return 2
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := poll(ctx, stdout); err != nil {
		fmt.Fprintln(stderr, "ram-tap run:", err)
		return 1
	}
	return 0
}

func poll(ctx context.Context, stdout io.Writer) error {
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
	t := tap.New(emu, list, tap.Options{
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
	})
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
