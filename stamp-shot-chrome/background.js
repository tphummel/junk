importScripts('stamp-core.js');

const CONTENT_FILES = ['stamp-core.js', 'stamp-render.js', 'content.js'];

async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
}

// Toolbar button: show or hide the stamp on this tab. Clicking also grants
// activeTab, which is what allows capturing the tab later.
chrome.action.onClicked.addListener(async (tab) => {
  try {
    await inject(tab.id);
  } catch (err) {
    console.warn('Stamp Shot cannot run on this page:', err.message);
  }
});

// Keyboard shortcut: take a stamp if the frame is already showing, otherwise show it.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'take-stamp' || !tab) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'take' });
  } catch (err) {
    try {
      await inject(tab.id);
    } catch (e) {
      console.warn('Stamp Shot cannot run on this page:', e.message);
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'capture') {
    chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' })
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  if (msg.type === 'save') {
    save(msg.dataUrl)
      .then((folder) => sendResponse({ ok: true, folder }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
});

async function save(dataUrl) {
  const { saveEnabled, folder } = await chrome.storage.local.get({ saveEnabled: false, folder: 'Stamps' });
  if (!saveEnabled) throw new Error('Saving is off');
  if (!(await chrome.permissions.contains({ permissions: ['downloads'] }))) {
    throw new Error('The downloads permission was not granted');
  }
  const dir = StampCore.sanitizeFolder(folder);
  await chrome.downloads.download({
    url: dataUrl,
    filename: `${dir}/${StampCore.fileName(new Date())}`,
    conflictAction: 'uniquify',
    saveAs: false,
  });
  return dir;
}
