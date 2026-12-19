# Notes

- Design brief saved as notes/v1.md.
- Deck stops above the bottom bar in layout 2; the camera fills the whole viewport (bar over it) in layouts 1 and 3.
- Image: caddy:2-alpine plus the app and sample upload baked in, run as uid 1000, with a workflow per ADR 0009. Compose builds it and mounts app/ and upload/ over it.
- Hidden deck is moved off-screen (left: -200vw), not display:none, so state survives and `D` can still focus it.
- Camera preview is mirrored with CSS; the recording is of the page, so the take is mirrored too.
