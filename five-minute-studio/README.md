# Five Minute Studio

A local page for recording short talking-head videos: your webcam, an HTML slide deck you write, and a bottom bar you write. The browser records the tab and your microphone. Nothing is uploaded; takes land in your Downloads folder.

## Run

```sh
docker compose up
```

Open <http://localhost:8000> in Chrome or Edge and allow the camera and microphone. `http://localhost:8000/health` returns `ok`.

## Your content

Edit these files and reload the page:

| File | What |
| --- | --- |
| `upload/deck.html` | A full HTML document. It owns its layout, styles, keys and slide state, and is never reloaded while the page is open. |
| `upload/bottom.html` | A snippet (HTML, `<style>`, `<script>`) injected into the bar at the bottom of every layout. |
| `app/config.json` | Bar height and the sizes and offsets of the camera box (layout 2) and deck box (layout 3). |

Media used by either file must be served from this site (put it in `upload/`). Remote media is not supported.

## Keys

| Key | Action |
| --- | --- |
| `L` | Cycle layouts: camera only, deck with camera box, camera with deck box |
| `D` | Move focus into the deck, so its own keys work |
| `Esc` | Return focus to the page |
| `Space` | Start or stop recording |

Parent keys work only while the page has focus; deck keys only while the deck has focus.

## Recording

`Space` opens the browser's share prompt. Choose **This tab**; other choices can capture more than the page. Press `Space` again to stop and the take downloads as `take_<date>_<time>.webm`. Audio is the microphone only.

Convert a take with FFmpeg:

```sh
./export.sh take_2026-12-09_10-00-00.webm   # writes take_2026-12-09_10-00-00.mp4
```

## Not implemented

Upload UI, resizing or dragging, multiple decks, editing, captions, deck or system audio, saving takes on the server.

The full design is in [`notes/v1.md`](notes/v1.md).
