#!/bin/sh
# Convert a raw take to MP4 (H.264, AAC, 1080p, 30 fps), optionally with burned-in subtitles.
#
# Usage: ./export.sh take.webm [out.mp4]
#        ./export.sh --subs take.webm [out.mp4]
#
# With --subs, the subtitles come from take.srt next to the take. If that file
# does not exist yet, it is written with the `whisper` command (openai-whisper)
# and the script stops so you can fix the text; run it again to burn it in.
#
# Environment:
#   WHISPER_MODEL   model for transcription (default: base.en)
#   SUBS_MARGIN_V   pixels from the bottom of the 1080p frame to the text (default: 90,
#                   which clears the 56px bottom bar; raise it if you made the bar taller)
#   SUBS_FONT_SIZE  text size at 1080p (default: 44)
set -eu

subs=0
if [ "${1:-}" = "--subs" ]; then
  subs=1
  shift
fi
in="${1:?usage: export.sh [--subs] input.webm [output.mp4]}"
out="${2:-${in%.*}.mp4}"
srt="${in%.*}.srt"

vf="scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30"

if [ "$subs" = 1 ]; then
  if [ ! -f "$srt" ]; then
    command -v whisper >/dev/null 2>&1 || {
      echo "No $srt and no 'whisper' command. Install openai-whisper (pip install openai-whisper) or write the .srt yourself." >&2
      exit 1
    }
    whisper "$in" --model "${WHISPER_MODEL:-base.en}" --output_format srt \
      --output_dir "$(dirname "$in")" --fp16 False
    echo "wrote $srt: fix any wrong words, then run this command again to burn it in."
    exit 0
  fi
  # Escape characters that are special inside an FFmpeg filter argument.
  esc=$(printf '%s' "$srt" | sed -e 's/\\/\\\\/g' -e "s/'/\\\\\\\\\\\\'/g" -e 's/:/\\:/g' -e 's/,/\\,/g' -e 's/\[/\\[/g' -e 's/\]/\\]/g')
  # For .srt files libass sizes text on a 288-line canvas, so convert 1080p pixels to that (1080/288 = 3.75).
  size=$(awk -v p="${SUBS_FONT_SIZE:-44}" 'BEGIN { printf "%.1f", p / 3.75 }')
  margin=$(awk -v p="${SUBS_MARGIN_V:-90}" 'BEGIN { printf "%.1f", p / 3.75 }')
  vf="$vf,subtitles=filename=$esc:force_style='Alignment=2,FontSize=$size,MarginV=$margin,Outline=1,Shadow=0'"
fi

ffmpeg -i "$in" \
  -vf "$vf" \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p \
  -c:a aac -b:a 160k -movflags +faststart \
  "$out"
echo "wrote $out"
