// Command ram-tap tracks a running Super Metroid game by reading its live RAM
// from RetroArch, and keeps an exact record of progress.
//
// So far run polls and logs, and version works. The other subcommands are stubs
// that say so. The design is in ../../README.md.
package main

import (
	"fmt"
	"io"
	"os"
	"runtime"
	"runtime/debug"
	"strings"
)

// version is set at build time:
//
//	go build -ldflags "-X main.version=v0.1.0" ./cmd/ram-tap
var version = "dev"

type command struct {
	name    string
	summary string
}

// commands lists the subcommands in the design (README.md, "Subcommands").
var commands = []command{
	{"run", "poll RetroArch and log what changes (tracking and the report are not built yet)"},
	{"status", "print the current report once, from the running instance"},
	{"reconcile", "resolve a mismatch by adopting the game's state (--accept-game --reason ...)"},
	{"new-run", "archive the current run and start a new one"},
	{"tables", "build tables.json from your ROM and the names file (tables build ...)"},
	{"events", "print a run's derived events as JSON or CSV"},
	{"verify", "compare the live state with the 100% save expectations"},
	{"version", "print version information"},
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// run executes one invocation and returns the process exit code. It takes its
// streams as arguments so tests can capture them.
func run(args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		usage(stderr)
		return 2
	}
	switch name := args[0]; name {
	case "-h", "--help", "help":
		usage(stdout)
		return 0
	case "version", "-version", "--version":
		fmt.Fprintln(stdout, versionLine())
		return 0
	case "run":
		return runTap(args[1:], stdout, stderr)
	default:
		for _, c := range commands {
			if c.name == name {
				fmt.Fprintf(stderr, "ram-tap %s: not implemented yet (design: README.md)\n", name)
				return 1
			}
		}
		fmt.Fprintf(stderr, "ram-tap: unknown command %q\n\n", name)
		usage(stderr)
		return 2
	}
}

func usage(w io.Writer) {
	var b strings.Builder
	b.WriteString("ram-tap tracks a running Super Metroid game from RetroArch's RAM.\n\n")
	b.WriteString("Usage: ram-tap <command> [arguments]\n\nCommands:\n")
	for _, c := range commands {
		fmt.Fprintf(&b, "  %-10s %s\n", c.name, c.summary)
	}
	fmt.Fprint(w, b.String())
}

// versionLine reports the release version, the commit it was built from, and
// the Go toolchain and platform.
func versionLine() string {
	commit := "unknown"
	if info, ok := debug.ReadBuildInfo(); ok {
		var modified bool
		for _, s := range info.Settings {
			switch s.Key {
			case "vcs.revision":
				commit = s.Value
				if len(commit) > 7 {
					commit = commit[:7]
				}
			case "vcs.modified":
				modified = s.Value == "true"
			}
		}
		if modified && commit != "unknown" {
			commit += "+dirty"
		}
	}
	return fmt.Sprintf("ram-tap %s (commit %s, %s, %s/%s)", version, commit, runtime.Version(), runtime.GOOS, runtime.GOARCH)
}
