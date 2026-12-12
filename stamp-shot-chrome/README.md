# Stamp Shot for Chrome

A Chrome extension that screenshots the page through a postage-stamp-shaped frame. It is the browser version of [`stamp-shot`](../stamp-shot/), the Mac menu bar app.

- Click the toolbar button to show the stamp on the current tab. Click again to hide it.
- Drag it by its paper border. It's a fixed 144 x 180 px portrait and can't be resized. It remembers where you left it.
- The middle of the frame is see-through and clicks go through to the page.
- Take a stamp with the **Take stamp** button under the frame, by double-clicking the paper border, or with the keyboard shortcut (**⌃⇧7**, **⌘⇧7** on Mac; change it at `chrome://extensions/shortcuts`).
- The stamp is a PNG with perforated edges and transparent corners, copied to the clipboard.
- Optionally it is also saved to a folder inside Downloads (default `Downloads/Stamps/`). Turn this on and pick the folder name in the extension's options. Saving asks for the `downloads` permission only when you turn it on.

## Try it

1. Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select this folder.
2. Open any web page and click the Stamp Shot toolbar button.

It captures only the visible part of the tab, and can't run on `chrome://` pages or the Chrome Web Store.

## Test

```
npm test          # stamp geometry, file names, folder names (Node, no dependencies)
npm run test:e2e  # real Chromium via Playwright (npm i -D playwright)
```

The end-to-end test loads the extension, drags the stamp, takes a stamp, and checks the PNG on the clipboard: the picture shows the page underneath, the margin is white, and the perforations are transparent. A toolbar click can't be automated, so it runs a copy of the extension that also asks for access to all pages; the shipped manifest only uses `activeTab`.

## Files

- `manifest.json` Manifest V3. Permissions: `activeTab`, `scripting`, `storage`, `clipboardWrite`; optional `downloads`.
- `stamp-core.js` stamp outline (shared by the page overlay and the image), file naming, folder name cleanup
- `stamp-render.js` builds the final image from a screenshot
- `content.js` the draggable overlay and the capture flow
- `background.js` toolbar button, shortcut, `captureVisibleTab`, saving
- `options.html`, `options.js` save settings
- `tools/make_icons.py` makes the icons from the Mac app's icon design (needs Pillow)

## Known limits

- The save folder has to be inside Downloads. A real folder picker (File System Access API) is the planned next step.
- Browser zoom changes how large the stamp looks, because it's sized in CSS pixels.
- The keyboard shortcut runs in the background, so Chrome may refuse the clipboard write without a recent click on the page. When that happens the frame says so, and clicking **Take stamp** copies it.
- Tested in headless Chromium only. Not tried on a Retina display, a real toolbar click, or the shortcut.
