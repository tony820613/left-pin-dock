import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../shared/constants.js';
import {
  mergeSettings,
  normalizeUrlKey,
  prunePreviewCache,
  uid
} from '../shared/utils.js';
import { extractPagePreviewInTab } from '../shared/preview-extractor.js';

const MENU_PIN_CURRENT_GROUP = 'lpd_pin_current_group';
const MENU_CREATE_DOCKED_FROM_TAB = 'lpd_dock_current_tab';
const MENU_TOGGLE_LEFT_DRAWER = 'lpd_toggle_left_drawer';

let captureTimer = null;
let broadcastTimer = null;

async function getStore(keys) {
  return chrome.storage.local.get(keys);
}

async function getSettings() {
  const data = await getStore([STORAGE_KEYS.SETTINGS]);
  return mergeSettings(data[STORAGE_KEYS.SETTINGS]);
}

function isHttpUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

async function downscaleThumbnail(dataUrl, targetWidth = 320) {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    const ratio = bitmap.height / Math.max(1, bitmap.width);
    const w = Math.min(targetWidth, bitmap.width);
    const h = Math.max(1, Math.round(w * ratio));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.65 });
    const buf = await outBlob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return `data:image/jpeg;base64,${btoa(binary)}`;
  } catch {
    return dataUrl;
  }
}

async function captureTabPreview(tab) {
  if (!tab || !tab.id || !isHttpUrl(tab.url)) return null;
  const settings = await getSettings();
  if (!settings.autoCapturePreviews) return null;

  const urlKey = normalizeUrlKey(tab.url);
  let extracted = null;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractPagePreviewInTab
    });
    extracted = results?.[0]?.result || null;
  } catch {
    // Restricted or unloaded tab — silently ignore
  }

  let thumbnail = '';
  if (tab.active && settings.previewThumbnailMode !== 'none') {
    try {
      const rawShot = await chrome.tabs.captureVisibleTab(tab.windowId, {
        format: 'jpeg',
        quality: 55
      });
      if (rawShot) {
        thumbnail = await downscaleThumbnail(rawShot, 320);
      }
    } catch {
      // May fail if window is unfocused or protected
    }
  }

  if (!extracted && !thumbnail) return null;

  const store = await getStore([STORAGE_KEYS.PREVIEWS]);
  const prevCache = store[STORAGE_KEYS.PREVIEWS] || {};
  const existing = prevCache[urlKey] || {};

  const updatedEntry = {
    title: extracted?.title || tab.title || existing.title || '',
    siteName: extracted?.siteName || existing.siteName || '',
    description: extracted?.description || existing.description || '',
    excerpt: extracted?.excerpt || existing.excerpt || '',
    thumbnail: thumbnail || existing.thumbnail || '',
    capturedAt: Date.now()
  };

  const nextCache = prunePreviewCache({
    ...prevCache,
    [urlKey]: updatedEntry
  });

  await chrome.storage.local.set({ [STORAGE_KEYS.PREVIEWS]: nextCache });
  scheduleBroadcast();
  return updatedEntry;
}

function schedulePreviewCapture(tabId, delayMs = 650) {
  if (captureTimer) clearTimeout(captureTimer);
  captureTimer = setTimeout(async () => {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab && tab.status === 'complete' && isHttpUrl(tab.url)) {
        await captureTabPreview(tab);
      }
    } catch {
      // Tab closed before capture
    }
  }, delayMs);
}

async function getWindowSnapshot(windowId = null) {
  const targetWindowId =
    typeof windowId === 'number'
      ? windowId
      : (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id;

  const [tabs, groups, store] = await Promise.all([
    targetWindowId != null ? chrome.tabs.query({ windowId: targetWindowId }) : chrome.tabs.query({ currentWindow: true }),
    targetWindowId != null
      ? chrome.tabGroups.query({ windowId: targetWindowId }).catch(() => [])
      : chrome.tabGroups.query({ windowId: chrome.windows.WINDOW_ID_CURRENT }).catch(() => []),
    getStore([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.DOCKED_GROUPS,
      STORAGE_KEYS.PINNED_GROUP_META,
      STORAGE_KEYS.TAB_META,
      STORAGE_KEYS.PREVIEWS
    ])
  ]);

  const settings = mergeSettings(store[STORAGE_KEYS.SETTINGS]);
  const dockedGroups = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? store[STORAGE_KEYS.DOCKED_GROUPS] : [];
  const pinnedGroupMeta = store[STORAGE_KEYS.PINNED_GROUP_META] || {};
  const tabMeta = store[STORAGE_KEYS.TAB_META] || {};
  const previews = store[STORAGE_KEYS.PREVIEWS] || {};

  const sortedTabs = [...tabs].sort((a, b) => a.index - b.index);
  const pinnedTabs = sortedTabs.filter((t) => t.pinned);
  const ungroupedTabs = sortedTabs.filter((t) => !t.pinned && t.groupId === -1);

  const tabsByGroupId = new Map();
  for (const t of sortedTabs) {
    if (!t.pinned && t.groupId !== -1) {
      if (!tabsByGroupId.has(t.groupId)) tabsByGroupId.set(t.groupId, []);
      tabsByGroupId.get(t.groupId).push(t);
    }
  }

  const chromeGroups = groups.map((g) => ({
    ...g,
    tabs: tabsByGroupId.get(g.id) || []
  }));

  return {
    windowId: targetWindowId,
    settings,
    pinnedTabs,
    chromeGroups,
    ungroupedTabs,
    dockedGroups,
    pinnedGroupMeta,
    tabMeta,
    previews
  };
}

function broadcastStateUpdate() {
  chrome.runtime.sendMessage({ type: 'LPD_STATE_CHANGED' }).catch(() => {});
  chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).then((tabs) => {
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, { type: 'LPD_STATE_CHANGED' }).catch(() => {});
    }
  }).catch(() => {});
}

function scheduleBroadcast() {
  if (broadcastTimer) clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(() => {
    broadcastStateUpdate();
  }, 80);
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_PIN_CURRENT_GROUP,
      title: '將目前分頁群組釘選至左側',
      contexts: ['page', 'action']
    });
    chrome.contextMenus.create({
      id: MENU_CREATE_DOCKED_FROM_TAB,
      title: '將此分頁加入左側常駐釘選群組',
      contexts: ['page']
    });
    chrome.contextMenus.create({
      id: MENU_TOGGLE_LEFT_DRAWER,
      title: '切換網頁左側內嵌停駐欄',
      contexts: ['page', 'action']
    });
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await getStore([STORAGE_KEYS.SETTINGS]);
  if (!existing[STORAGE_KEYS.SETTINGS]) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
  await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  setupContextMenus();
});

chrome.runtime.onStartup?.addListener(async () => {
  await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  setupContextMenus();
});

// Keep sidePanel behavior active when service worker wakes
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === MENU_TOGGLE_LEFT_DRAWER) {
    const settings = await getSettings();
    await chrome.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: { ...settings, inPageDrawerEnabled: !settings.inPageDrawerEnabled }
    });
    scheduleBroadcast();
    return;
  }

  if (info.menuItemId === MENU_PIN_CURRENT_GROUP && tab) {
    if (tab.groupId !== -1) {
      const store = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
      const meta = { ...(store[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
      const key = `cg_${tab.groupId}`;
      meta[key] = { ...(meta[key] || {}), pinned: true };
      await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
      scheduleBroadcast();
    } else if (tab.id) {
      await chrome.tabs.update(tab.id, { pinned: true });
      scheduleBroadcast();
    }
    return;
  }

  if (info.menuItemId === MENU_CREATE_DOCKED_FROM_TAB && tab && tab.url) {
    const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
    const dockedGroups = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS])
      ? [...store[STORAGE_KEYS.DOCKED_GROUPS]]
      : [];
    let target = dockedGroups[0];
    if (!target) {
      target = {
        id: uid('dg'),
        title: '常駐釘選',
        color: 'blue',
        customIcon: '📌',
        collapsed: true,
        tabs: []
      };
      dockedGroups.push(target);
    }
    if (!target.tabs.some((t) => normalizeUrlKey(t.url) === normalizeUrlKey(tab.url))) {
      target.tabs.push({
        id: uid('dt'),
        url: tab.url,
        title: tab.title || tab.url,
        favIconUrl: tab.favIconUrl || ''
      });
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: dockedGroups });
    scheduleBroadcast();
  }
});

chrome.commands?.onCommand.addListener(async (command) => {
  if (command === 'toggle-side-panel') {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
    if (win?.id && chrome.sidePanel?.open) {
      chrome.sidePanel.open({ windowId: win.id }).catch(() => {});
    }
  } else if (command === 'toggle-left-drawer') {
    const settings = await getSettings();
    await chrome.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: { ...settings, inPageDrawerEnabled: !settings.inPageDrawerEnabled }
    });
    scheduleBroadcast();
  } else if (command === 'swap-panes') {
    const settings = await getSettings();
    const nextPos = settings.collapsedPosition === 'top' ? 'bottom' : 'top';
    await chrome.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: { ...settings, collapsedPosition: nextPos }
    });
    scheduleBroadcast();
  }
});

// Relay tab & tabGroup events
for (const ev of [
  chrome.tabs.onCreated,
  chrome.tabs.onRemoved,
  chrome.tabs.onMoved,
  chrome.tabs.onDetached,
  chrome.tabs.onAttached,
  chrome.tabs.onReplaced
]) {
  ev.addListener(() => scheduleBroadcast());
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  scheduleBroadcast();
  schedulePreviewCapture(tabId, 550);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.title || changeInfo.favIconUrl || changeInfo.pinned !== undefined || changeInfo.groupId !== undefined || changeInfo.audible !== undefined || changeInfo.discarded !== undefined || changeInfo.status === 'complete') {
    scheduleBroadcast();
  }
  if (changeInfo.status === 'complete' && tab?.active && isHttpUrl(tab.url)) {
    schedulePreviewCapture(tabId, 450);
  }
});

for (const ev of [
  chrome.tabGroups.onCreated,
  chrome.tabGroups.onRemoved,
  chrome.tabGroups.onMoved,
  chrome.tabGroups.onUpdated
]) {
  ev.addListener(() => scheduleBroadcast());
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender)
    .then((result) => sendResponse({ ok: true, data: result }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});

async function handleMessage(msg, sender) {
  const windowId = msg.windowId ?? sender?.tab?.windowId ?? null;

  switch (msg.type) {
    case 'GET_STATE': {
      return getWindowSnapshot(windowId);
    }

    case 'SAVE_SETTINGS': {
      const current = await getSettings();
      const next = mergeSettings({ ...current, ...(msg.patch || {}) });
      await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
      scheduleBroadcast();
      return next;
    }

    case 'ACTIVATE_TAB': {
      const tab = await chrome.tabs.get(msg.tabId);
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId) {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      return true;
    }

    case 'CLOSE_TAB': {
      await chrome.tabs.remove(msg.tabId);
      scheduleBroadcast();
      return true;
    }

    case 'TOGGLE_PIN_TAB': {
      const tab = await chrome.tabs.get(msg.tabId);
      await chrome.tabs.update(tab.id, { pinned: !tab.pinned });
      scheduleBroadcast();
      return true;
    }

    case 'MOVE_TAB_IN_GROUP': {
      await chrome.tabs.move(msg.tabId, { index: msg.toIndex });
      scheduleBroadcast();
      return true;
    }

    case 'CREATE_TAB_IN_GROUP': {
      if (msg.source === 'chrome') {
        const created = await chrome.tabs.create({ windowId: windowId ?? undefined, active: true });
        await chrome.tabs.group({ tabIds: [created.id], groupId: msg.groupId });
      } else {
        const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const active = activeTabs[0];
        if (active && active.url) {
          const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
          const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
          const grp = docked.find((g) => g.id === msg.groupId);
          if (grp) {
            grp.tabs.push({
              id: uid('dt'),
              url: active.url,
              title: active.title || active.url,
              favIconUrl: active.favIconUrl || ''
            });
            await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
            if (isHttpUrl(active.url)) {
              captureTabPreview(active).catch(() => {});
            }
          }
        }
      }
      scheduleBroadcast();
      return true;
    }

    case 'TOGGLE_GROUP_ZONE': {
      const settings = await getSettings();
      const targetZone = msg.targetZone; // 'collapsed' | 'expanded'
      const willCollapse = targetZone === 'collapsed';

      if (msg.source === 'chrome') {
        const store = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
        const meta = { ...(store[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
        const key = `cg_${msg.groupId}`;

        if (settings.zoneMode === 'manual') {
          meta[key] = { ...(meta[key] || {}), zoneOverride: targetZone };
          await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
        } else {
          if (meta[key]?.zoneOverride) {
            delete meta[key].zoneOverride;
            await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
          }
          await chrome.tabGroups.update(msg.groupId, { collapsed: willCollapse });
          if (!willCollapse && settings.accordionExpand) {
            const allGroups = await chrome.tabGroups.query({ windowId: windowId ?? chrome.windows.WINDOW_ID_CURRENT }).catch(() => []);
            for (const g of allGroups) {
              if (g.id !== msg.groupId && !g.collapsed) {
                await chrome.tabGroups.update(g.id, { collapsed: true }).catch(() => {});
              }
            }
          }
        }
      } else {
        const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
        const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
        for (const g of docked) {
          if (g.id === msg.groupId) {
            g.collapsed = willCollapse;
            g.zoneOverride = settings.zoneMode === 'manual' ? targetZone : null;
          } else if (!willCollapse && settings.accordionExpand) {
            g.collapsed = true;
            if (settings.zoneMode === 'manual') g.zoneOverride = 'collapsed';
          }
        }
        await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
      }

      if (!willCollapse && settings.accordionExpand && msg.source === 'chrome') {
        const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
        const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
        let changed = false;
        for (const g of docked) {
          if (!g.collapsed) {
            g.collapsed = true;
            changed = true;
          }
        }
        if (changed) await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
      }

      scheduleBroadcast();
      return true;
    }

    case 'SET_TAB_ZONE': {
      const store = await getStore([STORAGE_KEYS.TAB_META]);
      const tabMeta = { ...(store[STORAGE_KEYS.TAB_META] || {}) };
      const key = msg.url ? normalizeUrlKey(msg.url) : `tab_${msg.tabId}`;
      tabMeta[key] = { ...(tabMeta[key] || {}), zoneOverride: msg.targetZone };
      await chrome.storage.local.set({ [STORAGE_KEYS.TAB_META]: tabMeta });
      scheduleBroadcast();
      return true;
    }

    case 'PIN_CHROME_GROUP': {
      const store = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
      const meta = { ...(store[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
      const key = `cg_${msg.groupId}`;
      meta[key] = { ...(meta[key] || {}), pinned: Boolean(msg.pinned) };
      await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
      if (msg.pinned) {
        const settings = await getSettings();
        if (settings.autoCollapseInTopBar) {
          await chrome.tabGroups.update(msg.groupId, { collapsed: true }).catch(() => {});
        }
      }
      scheduleBroadcast();
      return true;
    }

    case 'DOCK_CHROME_GROUP_TO_LEFT': {
      const group = await chrome.tabGroups.get(msg.groupId);
      const groupTabs = await chrome.tabs.query({ groupId: msg.groupId });
      for (const t of groupTabs) {
        if (t.active && isHttpUrl(t.url)) {
          await captureTabPreview(t).catch(() => {});
        }
      }
      const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS, STORAGE_KEYS.PINNED_GROUP_META]);
      const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
      const meta = store[STORAGE_KEYS.PINNED_GROUP_META]?.[`cg_${group.id}`] || {};

      const newDocked = {
        id: uid('dg'),
        title: meta.customTitle || group.title || '釘選群組',
        color: group.color || 'blue',
        customIcon: meta.customIcon || '📌',
        collapsed: Boolean(group.collapsed),
        tabs: groupTabs.map((t) => ({
          id: uid('dt'),
          url: t.url || '',
          title: t.title || t.url || '分頁',
          favIconUrl: t.favIconUrl || ''
        }))
      };
      docked.unshift(newDocked);
      await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });

      if (msg.closeFromTop && groupTabs.length > 0) {
        const allTabs = await chrome.tabs.query({ windowId: group.windowId });
        if (allTabs.length <= groupTabs.length) {
          await chrome.tabs.create({ windowId: group.windowId, active: true });
        }
        await chrome.tabs.remove(groupTabs.map((t) => t.id));
      }
      scheduleBroadcast();
      return newDocked;
    }

    case 'OPEN_DOCKED_TAB': {
      const tabs = await chrome.tabs.query({ windowId: windowId ?? undefined });
      const targetKey = normalizeUrlKey(msg.url);
      const existing = tabs.find((t) => normalizeUrlKey(t.url) === targetKey);
      if (existing) {
        await chrome.tabs.update(existing.id, { active: true });
        await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
      } else {
        await chrome.tabs.create({ windowId: windowId ?? undefined, url: msg.url, active: true });
      }
      return true;
    }

    case 'RESTORE_DOCKED_GROUP': {
      const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
      const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
      const idx = docked.findIndex((g) => g.id === msg.groupId);
      if (idx === -1) return false;
      const grp = docked[idx];
      const createdIds = [];
      for (let i = 0; i < grp.tabs.length; i++) {
        const t = grp.tabs[i];
        if (!t.url) continue;
        const created = await chrome.tabs.create({
          windowId: windowId ?? undefined,
          url: t.url,
          active: i === 0
        });
        createdIds.push(created.id);
      }
      if (createdIds.length > 0) {
        const newGroupId = await chrome.tabs.group({ tabIds: createdIds });
        await chrome.tabGroups.update(newGroupId, {
          title: grp.title,
          color: grp.color || 'blue',
          collapsed: Boolean(msg.collapseOnTop)
        });
      }
      if (msg.removeDocked) {
        docked.splice(idx, 1);
        await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
      }
      scheduleBroadcast();
      return true;
    }

    case 'CREATE_DOCKED_GROUP': {
      const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
      const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
      const selectedTabIds = Array.isArray(msg.tabIds) ? msg.tabIds : [];
      const tabsToAdd = [];

      for (const tid of selectedTabIds) {
        try {
          const t = await chrome.tabs.get(tid);
          if (t) {
            if (t.active && isHttpUrl(t.url)) {
              await captureTabPreview(t).catch(() => {});
            }
            tabsToAdd.push({
              id: uid('dt'),
              url: t.url || '',
              title: t.title || t.url || '分頁',
              favIconUrl: t.favIconUrl || ''
            });
          }
        } catch {}
      }

      if (msg.mode === 'chromeGroup' && selectedTabIds.length > 0) {
        const gid = await chrome.tabs.group({ tabIds: selectedTabIds });
        await chrome.tabGroups.update(gid, {
          title: msg.title || '釘選群組',
          color: msg.color || 'blue',
          collapsed: Boolean(msg.collapsed)
        });
        const metaStore = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
        const meta = { ...(metaStore[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
        meta[`cg_${gid}`] = { pinned: true, customIcon: msg.customIcon || '' };
        await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
      } else {
        const newGrp = {
          id: uid('dg'),
          title: msg.title || '新釘選群組',
          color: msg.color || 'blue',
          customIcon: msg.customIcon || '📌',
          collapsed: Boolean(msg.collapsed),
          tabs: tabsToAdd
        };
        docked.unshift(newGrp);
        await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
        if (msg.closeSourceTabs && selectedTabIds.length > 0) {
          const winTabs = await chrome.tabs.query({ windowId: windowId ?? undefined });
          if (winTabs.length <= selectedTabIds.length) {
            await chrome.tabs.create({ windowId: windowId ?? undefined, active: true });
          }
          await chrome.tabs.remove(selectedTabIds).catch(() => {});
        }
      }
      scheduleBroadcast();
      return true;
    }

    case 'DELETE_DOCKED_GROUP': {
      const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
      const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? store[STORAGE_KEYS.DOCKED_GROUPS] : [];
      await chrome.storage.local.set({
        [STORAGE_KEYS.DOCKED_GROUPS]: docked.filter((g) => g.id !== msg.groupId)
      });
      scheduleBroadcast();
      return true;
    }

    case 'REMOVE_DOCKED_TAB': {
      const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
      const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
      const grp = docked.find((g) => g.id === msg.groupId);
      if (grp) {
        grp.tabs = grp.tabs.filter((t) => t.id !== msg.tabId);
        await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
      }
      scheduleBroadcast();
      return true;
    }

    case 'REORDER_DOCKED_TAB': {
      const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
      const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
      const grp = docked.find((g) => g.id === msg.groupId);
      if (grp && Array.isArray(grp.tabs)) {
        const fromIdx = grp.tabs.findIndex((t) => t.id === msg.tabId);
        if (fromIdx !== -1 && msg.toIndex >= 0 && msg.toIndex < grp.tabs.length) {
          const [moved] = grp.tabs.splice(fromIdx, 1);
          grp.tabs.splice(msg.toIndex, 0, moved);
          await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
        }
      }
      scheduleBroadcast();
      return true;
    }

    case 'SAVE_GROUP_META': {
      if (msg.source === 'chrome') {
        const updateProps = {};
        if (msg.title !== undefined) updateProps.title = msg.title;
        if (msg.color !== undefined) updateProps.color = msg.color;
        if (Object.keys(updateProps).length > 0) {
          await chrome.tabGroups.update(msg.groupId, updateProps).catch(() => {});
        }
        const store = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
        const meta = { ...(store[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
        const key = `cg_${msg.groupId}`;
        meta[key] = {
          ...(meta[key] || {}),
          ...(msg.customIcon !== undefined ? { customIcon: msg.customIcon } : {}),
          ...(msg.customTitle !== undefined ? { customTitle: msg.customTitle } : {})
        };
        await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
      } else {
        const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
        const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
        const grp = docked.find((g) => g.id === msg.groupId);
        if (grp) {
          if (msg.title !== undefined) grp.title = msg.title;
          if (msg.color !== undefined) grp.color = msg.color;
          if (msg.customIcon !== undefined) grp.customIcon = msg.customIcon;
          await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
        }
      }
      scheduleBroadcast();
      return true;
    }

    case 'SAVE_TAB_META': {
      if (msg.source === 'docked') {
        const store = await getStore([STORAGE_KEYS.DOCKED_GROUPS]);
        const docked = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? [...store[STORAGE_KEYS.DOCKED_GROUPS]] : [];
        const grp = docked.find((g) => g.id === msg.groupId);
        const tab = grp?.tabs?.find((t) => t.id === msg.tabId);
        if (tab) {
          if (msg.customIcon !== undefined) tab.customIcon = msg.customIcon;
          if (msg.customTitle !== undefined) tab.customTitle = msg.customTitle;
          await chrome.storage.local.set({ [STORAGE_KEYS.DOCKED_GROUPS]: docked });
        }
      }
      const metaStore = await getStore([STORAGE_KEYS.TAB_META]);
      const tabMeta = { ...(metaStore[STORAGE_KEYS.TAB_META] || {}) };
      const key = msg.url ? normalizeUrlKey(msg.url) : `tab_${msg.tabId}`;
      tabMeta[key] = {
        ...(tabMeta[key] || {}),
        ...(msg.customIcon !== undefined ? { customIcon: msg.customIcon } : {}),
        ...(msg.customTitle !== undefined ? { customTitle: msg.customTitle } : {})
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.TAB_META]: tabMeta });
      scheduleBroadcast();
      return true;
    }

    case 'CAPTURE_TAB_PREVIEW': {
      if (msg.tabId) {
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        if (tab) return captureTabPreview(tab);
      }
      return null;
    }

    case 'OPEN_CHROME_APPEARANCE': {
      await chrome.tabs.create({ url: 'chrome://settings/appearance', active: true });
      return true;
    }

    case 'OPEN_OPTIONS_PAGE': {
      await chrome.runtime.openOptionsPage();
      return true;
    }

    case 'GET_SIDE_PANEL_LAYOUT': {
      if (typeof chrome.sidePanel?.getLayout === 'function') {
        return chrome.sidePanel.getLayout().catch(() => null);
      }
      return null;
    }

    default:
      throw new Error(`Unknown message type: ${msg.type}`);
  }
}
