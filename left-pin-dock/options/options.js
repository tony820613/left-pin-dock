import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../shared/constants.js';
import { mergeSettings } from '../shared/utils.js';

const statusEl = document.getElementById('status-msg');
const cacheStatsEl = document.getElementById('cache-stats');
const importInput = document.getElementById('import-file');

function showStatus(msg) {
  statusEl.textContent = msg;
  setTimeout(() => {
    if (statusEl.textContent === msg) statusEl.textContent = '';
  }, 3500);
}

async function refreshStats() {
  const store = await chrome.storage.local.get([
    STORAGE_KEYS.PREVIEWS,
    STORAGE_KEYS.DOCKED_GROUPS,
    STORAGE_KEYS.SETTINGS
  ]);
  const previewsCount = Object.keys(store[STORAGE_KEYS.PREVIEWS] || {}).length;
  const dockedCount = (store[STORAGE_KEYS.DOCKED_GROUPS] || []).length;
  const drawerEnabled = Boolean(store[STORAGE_KEYS.SETTINGS]?.inPageDrawerEnabled);
  cacheStatsEl.textContent = `已快取 ${previewsCount} 筆網頁內容預覽，已儲存 ${dockedCount} 個常駐左側群組。`;
  document.getElementById('toggle-drawer-btn').textContent = drawerEnabled
    ? '關閉網頁左側內嵌欄（目前開啟）'
    : '開啟網頁左側內嵌欄（目前關閉）';

  const shortcutsListEl = document.getElementById('shortcuts-list');
  if (shortcutsListEl && typeof chrome.commands?.getAll === 'function') {
    const cmds = await chrome.commands.getAll().catch(() => []);
    if (cmds.length > 0) {
      shortcutsListEl.innerHTML = '';
      for (const cmd of cmds) {
        if (cmd.name === '_execute_action') continue;
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = `${cmd.description || cmd.name}：`;
        const code = document.createElement('code');
        code.textContent = cmd.shortcut || '尚未綁定（可點下方按鈕設定）';
        li.appendChild(label);
        li.appendChild(code);
        shortcutsListEl.appendChild(li);
      }
    }
  }
}

document.getElementById('open-appearance-btn').addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://settings/appearance', active: true });
});

document.getElementById('open-shortcuts-btn').addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts', active: true });
});

document.getElementById('toggle-drawer-btn').addEventListener('click', async () => {
  const store = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS]);
  const cur = mergeSettings(store[STORAGE_KEYS.SETTINGS]);
  const next = { ...cur, inPageDrawerEnabled: !cur.inPageDrawerEnabled };
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  await refreshStats();
  showStatus(next.inPageDrawerEnabled ? '已開啟網頁左側內嵌停駐欄' : '已關閉網頁左側內嵌停駐欄');
});

document.getElementById('export-btn').addEventListener('click', async () => {
  const store = await chrome.storage.local.get([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.DOCKED_GROUPS,
    STORAGE_KEYS.PINNED_GROUP_META,
    STORAGE_KEYS.TAB_META
  ]);
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    data: store
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `leftpin-dock-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showStatus('已匯出設定與釘選群組備份檔');
});

document.getElementById('import-btn').addEventListener('click', () => {
  importInput.click();
});

importInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const data = parsed?.data || parsed;
    const toWrite = {};
    if (data[STORAGE_KEYS.SETTINGS]) {
      toWrite[STORAGE_KEYS.SETTINGS] = mergeSettings(data[STORAGE_KEYS.SETTINGS]);
    }
    if (Array.isArray(data[STORAGE_KEYS.DOCKED_GROUPS])) {
      toWrite[STORAGE_KEYS.DOCKED_GROUPS] = data[STORAGE_KEYS.DOCKED_GROUPS];
    }
    if (data[STORAGE_KEYS.PINNED_GROUP_META]) {
      toWrite[STORAGE_KEYS.PINNED_GROUP_META] = data[STORAGE_KEYS.PINNED_GROUP_META];
    }
    if (data[STORAGE_KEYS.TAB_META]) {
      toWrite[STORAGE_KEYS.TAB_META] = data[STORAGE_KEYS.TAB_META];
    }
    await chrome.storage.local.set(toWrite);
    await refreshStats();
    showStatus('備份匯入完成');
  } catch {
    showStatus('匯入失敗：檔案格式不正確');
  } finally {
    importInput.value = '';
  }
});

document.getElementById('clear-previews-btn').addEventListener('click', async () => {
  await chrome.storage.local.set({ [STORAGE_KEYS.PREVIEWS]: {} });
  await refreshStats();
  showStatus('已清除所有網頁內容與縮圖預覽快取');
});

document.getElementById('reset-settings-btn').addEventListener('click', async () => {
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  await refreshStats();
  showStatus('已還原預設排版與字數設定');
});

refreshStats();
