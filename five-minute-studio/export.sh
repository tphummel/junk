#!/bin/sh
# Convert a raw take to MP4 (H.264, AAC, 1080p, 30 fps).
# Usage: ./export.sh take_2026-12-09_10-00-00.webm [out.mp4]
set -eu
in="${1:?usage: export.sh input.webm [output.mp4]}"
out="${2:-${in%.*}.mp4}"
ffmpeg -i "$in" \
  -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30" \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p \
  -c:a aac -b:a 160k -movflags +faststart \
  "$out"
echo "wrote $out"
