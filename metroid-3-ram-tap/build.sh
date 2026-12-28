#!/bin/sh
# Cross-compile ram-tap for every supported platform into dist/.
#
#   ./build.sh [version]
#
# The version defaults to "dev". The binaries are static (no cgo), so this works
# from any machine with Go installed. CI does the same thing and also packages
# the results (see ../.github/workflows/metroid-3-ram-tap.yml).
set -eu

version="${1:-dev}"
cd "$(dirname "$0")"
rm -rf dist
mkdir -p dist

for target in linux/amd64 linux/arm64 darwin/arm64 darwin/amd64 windows/amd64; do
	os="${target%/*}"
	arch="${target#*/}"
	ext=""
	[ "$os" = "windows" ] && ext=".exe"
	out="dist/ram-tap_${version}_${os}_${arch}${ext}"
	echo "building $out"
	CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" \
		go build -trimpath -ldflags "-s -w -X main.version=${version}" -o "$out" ./cmd/ram-tap
done
