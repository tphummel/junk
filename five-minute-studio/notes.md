# Notes

- Design brief saved as notes/v1.md.
- Deck stops above the bottom bar in layout 2; the camera fills the whole viewport (bar over it) in layouts 1 and 3.
- No Dockerfile or image workflow: the stack is the stock Caddy image with two read-only mounts, nothing to build or publish.
- Hidden deck is moved off-screen (left: -200vw), not display:none, so state survives and `D` can still focus it.
- Camera preview is mirrored with CSS; the recording is of the page, so the take is mirrored too.
