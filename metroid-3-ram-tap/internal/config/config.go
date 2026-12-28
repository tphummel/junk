// Package config reads the tool's settings from RAMTAP_* environment variables, with defaults.
package config

import (
	"fmt"
	"strconv"
	"time"
)

// Config holds the settings used by the poller.
type Config struct {
	RetroArchAddr string        // RAMTAP_RETROARCH_ADDR
	PollInterval  time.Duration // RAMTAP_POLL_MS
	DataDir       string        // RAMTAP_DATA_DIR
	Whitelist     string        // RAMTAP_WHITELIST; empty means the built-in list
	FullRAM       bool          // RAMTAP_FULL_RAM or run --full-ram
}

// Load reads the settings through getenv (normally os.Getenv).
func Load(getenv func(string) string) (Config, error) {
	get := func(key, fallback string) string {
		if v := getenv(key); v != "" {
			return v
		}
		return fallback
	}
	ms, err := strconv.Atoi(get("RAMTAP_POLL_MS", "250"))
	if err != nil || ms <= 0 {
		return Config{}, fmt.Errorf("RAMTAP_POLL_MS must be a positive number of milliseconds, got %q", getenv("RAMTAP_POLL_MS"))
	}
	full, err := strconv.ParseBool(get("RAMTAP_FULL_RAM", "false"))
	if err != nil {
		return Config{}, fmt.Errorf("RAMTAP_FULL_RAM must be true or false, got %q", getenv("RAMTAP_FULL_RAM"))
	}
	return Config{
		FullRAM:       full,
		RetroArchAddr: get("RAMTAP_RETROARCH_ADDR", "127.0.0.1:55355"),
		PollInterval:  time.Duration(ms) * time.Millisecond,
		DataDir:       get("RAMTAP_DATA_DIR", "data"),
		Whitelist:     getenv("RAMTAP_WHITELIST"),
	}, nil
}
