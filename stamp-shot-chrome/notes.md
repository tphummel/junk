# Notes

- Plan: Manifest V3, plain JavaScript, no build step. Content script draws the overlay in a Shadow DOM; the service worker captures with `chrome.tabs.captureVisibleTab`; the image is composed on a canvas in the page.
- Permissions kept narrow: `activeTab` (granted by the toolbar click or shortcut) plus `scripting`, `storage`, `clipboardWrite`. `downloads` is optional and requested when saving is turned on. Content scripts are injected on demand, so there are no host permissions.
- Overlay is an SVG whose paper path is the only painted part (`pointer-events: visiblePainted`), so the picture area is click-through for free. The stamp is hidden for two animation frames before capture so no part of the frame can appear in the picture.
- Overlay built with DOM APIs and a constructable stylesheet rather than `innerHTML` or a `<style>` tag, so strict CSP / Trusted Types pages don't break it.
- Scale: output pixels per CSS pixel is `screenshot width / window.innerWidth`, which covers display density and browser zoom. In headless Chromium with 2x emulation the screenshot still came back at 1x, so the 2x case is unverified on real hardware.
- Dragging test lesson: stamp position follows pointer delta minus the grab offset; I first asserted an absolute pointer target and was off by the grab offset.
- `C:\Users\me` becomes `C/Users/me` in a folder name (colon stripped). Fine.
- Shortcut: `chrome.commands`, `Ctrl+Shift+7` / `Command+Shift+7`. A command doesn't give the page a user gesture, so `clipboard.write` can be refused; the frame then asks the user to click the button. Not testable here.
- Chose Downloads-subfolder saving first as planned. Folder picker via `showDirectoryPicker()` with the handle in IndexedDB is the next step; the worker would need `queryPermission`, with a fallback to the Downloads folder.
- Not covered: actual downloads, the options page UI, the toolbar click and the shortcut (none can be driven from Playwright).
