const save = document.getElementById('save');
const folder = document.getElementById('folder');
const where = document.getElementById('where');
const error = document.getElementById('error');

function showPath() {
  where.textContent = `Saved to Downloads/${StampCore.sanitizeFolder(folder.value)}/`;
  folder.disabled = !save.checked;
}

chrome.storage.local.get({ saveEnabled: false, folder: 'Stamps' }).then((s) => {
  save.checked = s.saveEnabled;
  folder.value = s.folder;
  showPath();
});

save.addEventListener('change', async () => {
  error.textContent = '';
  if (save.checked) {
    // Saving needs the optional downloads permission, asked for only now.
    const granted = await chrome.permissions.request({ permissions: ['downloads'] });
    if (!granted) {
      save.checked = false;
      error.textContent = 'Saving needs permission to manage downloads.';
    }
  }
  await chrome.storage.local.set({ saveEnabled: save.checked });
  showPath();
});

folder.addEventListener('input', showPath);
folder.addEventListener('change', async () => {
  folder.value = StampCore.sanitizeFolder(folder.value);
  await chrome.storage.local.set({ folder: folder.value });
  showPath();
});
