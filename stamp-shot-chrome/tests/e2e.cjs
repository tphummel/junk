// End-to-end check in real Chromium: loads the extension, shows the stamp on a
// test page, drags it, takes a stamp and inspects the PNG on the clipboard.
//
// Needs Playwright (`npm i -D playwright`). The toolbar click that normally
// grants `activeTab` can't be automated, so the test loads a copy of the
// extension whose manifest also asks for host access to all pages.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const CONTENT_FILES = ['stamp-core.js', 'stamp-render.js', 'content.js'];

function buildTestExtension() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stampshot-ext-'));
  for (const f of ['background.js', 'content.js', 'stamp-core.js', 'stamp-render.js', 'options.html', 'options.js']) {
    fs.copyFileSync(path.join(root, f), path.join(dir, f));
  }
  fs.cpSync(path.join(root, 'icons'), path.join(dir, 'icons'), { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return dir;
}

const PAGE = `<!doctype html><html><head><style>
  html, body { margin: 0; height: 100%; }
  body { background: linear-gradient(to right, #ff0000 50%, #0000ff 50%); }
</style></head><body><p id="hello">hello</p></body></html>`;

async function main() {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const extDir = buildTestExtension();
  const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'stampshot-profile-')), {
    channel: 'chromium',
    headless: true,
    viewport: { width: 800, height: 600 },
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });

  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });

    const page = await context.newPage();
    await page.goto(origin);

    const inject = () => worker.evaluate(async ([url, files]) => {
      const [tab] = await chrome.tabs.query({ url });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files });
    }, [origin + '/*', CONTENT_FILES]);

    await inject();
    const host = page.locator('#stamp-shot-host');
    await host.waitFor({ state: 'attached' });
    const svg = page.locator('#stamp-shot-host svg');
    const size = async () => svg.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.width, r.height]; });
    const origin0 = async () => svg.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top]; });

    // Fixed size.
    assert.deepEqual(await size(), [144, 180]);
    console.log('ok  stamp shows at 144 x 180');

    // Clicks through the picture area reach the page; the paper catches them.
    let [x, y] = await origin0();
    const underHole = await page.evaluate(([px, py]) => document.elementFromPoint(px, py).id, [x + 72, y + 90]);
    assert.notEqual(underHole, 'stamp-shot-host');
    const underPaper = await page.evaluate(([px, py]) => document.elementFromPoint(px, py).id, [x + 6, y + 90]);
    assert.equal(underPaper, 'stamp-shot-host');
    console.log('ok  picture area is click-through, paper border is not');

    // Drag by the paper border onto the red half; size must not change.
    await page.mouse.move(x + 6, y + 90);
    await page.mouse.down();
    await page.mouse.move(x + 6 - 120, y + 90 - 20, { steps: 8 });
    await page.mouse.move(x + 6 - 256, y + 90 - 50, { steps: 8 });
    await page.mouse.up();
    const [nx, ny] = await origin0();
    assert.ok(Math.abs(nx - (x - 256)) < 1 && Math.abs(ny - (y - 50)) < 1, `moved to ${nx},${ny}`);
    assert.deepEqual(await size(), [144, 180]);
    console.log('ok  dragging moves the stamp without resizing it');

    await page.waitForTimeout(200);
    const saved = await worker.evaluate(() => chrome.storage.local.get('stampPosition'));
    assert.ok(Math.abs(saved.stampPosition.x - nx) < 1 && Math.abs(saved.stampPosition.y - ny) < 1);
    console.log('ok  position is remembered');

    // Take a stamp with the shutter button.
    await page.locator('#stamp-shot-host .shutter').click();
    await page.locator('#stamp-shot-host .toast.show').waitFor();
    const toast = await page.locator('#stamp-shot-host .toast').textContent();
    assert.match(toast, /^Copied to clipboard/);
    assert.equal(await host.evaluate((el) => getComputedStyle(el).visibility), 'visible');
    console.log('ok  take stamp:', toast);

    const pixels = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const blob = await items[0].getType('image/png');
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const scale = bmp.width / 144;
      const at = (px, py) => Array.from(ctx.getImageData(Math.round(px * scale), Math.round(py * scale), 1, 1).data);
      return {
        width: bmp.width, height: bmp.height, scale,
        picture: at(72, 90),
        margin: at(6, 90),
        corner: at(1, 1),
        notch: at(5.54, 0.75),
      };
    });
    assert.equal(pixels.width, Math.round(144 * pixels.scale));
    assert.equal(pixels.height, Math.round(180 * pixels.scale));
    assert.deepEqual(pixels.picture, [255, 0, 0, 255], 'picture shows the red page, with no overlay in it');
    assert.deepEqual(pixels.margin, [255, 255, 255, 255], 'paper margin is opaque white');
    assert.equal(pixels.corner[3], 255, 'corner keeps its paper');
    assert.equal(pixels.notch[3], 0, 'perforation notch is transparent');
    console.log('ok  clipboard PNG: picture, white margin, transparent notch');

    // Hide and show again.
    await inject();
    assert.equal(await host.evaluate((el) => el.style.display), 'none');
    await inject();
    assert.equal(await host.evaluate((el) => el.style.display), '');
    console.log('ok  toolbar click toggles the stamp');

    // Second capture over the blue half uses the same code path with a different spot.
    await page.mouse.move(nx + 6, ny + 90);
    await page.mouse.down();
    await page.mouse.move(nx + 450, ny + 90, { steps: 10 });
    await page.mouse.up();
    await page.locator('#stamp-shot-host .shutter').click();
    await page.locator('#stamp-shot-host .toast.show').waitFor();
    const blue = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const bmp = await createImageBitmap(await items[0].getType('image/png'));
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      return Array.from(ctx.getImageData(Math.round(bmp.width / 2), Math.round(bmp.height / 2), 1, 1).data);
    });
    assert.deepEqual(blue, [0, 0, 255, 255]);
    console.log('ok  stamp over the blue half captures blue');
  } finally {
    await context.close();
    server.close();
  }
}

main().then(() => console.log('all passed'), (err) => { console.error(err); process.exit(1); });
