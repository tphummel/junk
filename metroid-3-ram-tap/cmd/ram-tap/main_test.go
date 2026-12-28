package main

import (
	"bytes"
	"runtime"
	"strings"
	"testing"
)

func runArgs(args ...string) (code int, stdout, stderr string) {
	var out, errb bytes.Buffer
	code = run(args, &out, &errb)
	return code, out.String(), errb.String()
}

func TestVersionReportsVersionAndPlatform(t *testing.T) {
	old := version
	version = "v9.9.9"
	defer func() { version = old }()

	code, out, _ := runArgs("version")
	if code != 0 {
		t.Fatalf("exit code = %d, want 0", code)
	}
	for _, want := range []string{"ram-tap v9.9.9", runtime.GOOS + "/" + runtime.GOARCH} {
		if !strings.Contains(out, want) {
			t.Errorf("version output %q does not contain %q", out, want)
		}
	}
}

func TestHelpListsEveryCommand(t *testing.T) {
	code, out, _ := runArgs("--help")
	if code != 0 {
		t.Fatalf("exit code = %d, want 0", code)
	}
	for _, c := range commands {
		if !strings.Contains(out, c.name) {
			t.Errorf("help does not mention %q", c.name)
		}
	}
}

func TestNoArgumentsIsAUsageError(t *testing.T) {
	code, _, errOut := runArgs()
	if code != 2 || !strings.Contains(errOut, "Usage:") {
		t.Fatalf("got code %d and stderr %q, want 2 and a usage message", code, errOut)
	}
}

func TestUnknownCommandIsAUsageError(t *testing.T) {
	code, _, errOut := runArgs("frobnicate")
	if code != 2 || !strings.Contains(errOut, "unknown command") {
		t.Fatalf("got code %d and stderr %q, want 2 and \"unknown command\"", code, errOut)
	}
}

func TestStubbedCommandsSayTheyAreNotImplemented(t *testing.T) {
	for _, c := range commands {
		if c.name == "version" || c.name == "run" {
			continue
		}
		code, _, errOut := runArgs(c.name)
		if code != 1 || !strings.Contains(errOut, "not implemented") {
			t.Errorf("%s: got code %d and stderr %q, want 1 and \"not implemented\"", c.name, code, errOut)
		}
	}
}
