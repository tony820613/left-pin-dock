import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../shared/constants.js';
import {
  findSkippedCollapsedGroupTabs,
  mergeSettings,
  normalizeUrlKey,
  prunePreviewCache,
  resolveNextCycleTab,
  uid
} from '../shared/utils.js';
import { extractPagePreviewInTab } from '../shared/preview-extractor.js';

const MENU_PIN_CURRENT_GROUP = 'lpd_pin_current_group';
const MENU_CREATE_DOCKED_FROM_TAB = 'lpd_dock_current_tab';
const MENU_TOGGLE_LEFT_DRAWER = 'lpd_toggle_left_drawer';

let captureTimer = null;
let broadcastTimer = null;
let enforceTimers = new Map();
let lastCommandCycleAt = 0;
let lastCommandCycleDir = 0;
const lastCollapseAttempt = new Map(); // groupId -> timestamp
const openSidePanelWindows = new Map(); // windowId -> count
const sidePanelPorts = new Map(); // port -> windowId | null
const drawerPorts = new Map(); // port -> { windowId: number | null, pinned: boolean }
const lastActiveTabByWin = new Map(); // windowId -> tabId
const navHintByWin = new Map(); // windowId | 'global' -> { held, dirHint, ts }
const lastStructureChangeByWin = new Map(); // windowId -> timestamp
const programmaticSwitchByWin = new Map(); // windowId -> { tabId, expiresAt }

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

function isLeftSidebarVisible(windowId, settings) {
  if (settings?.inPageDrawerEnabled && settings?.inPageDrawerPinned !== false) {
    return true;
  }
  for (const [, wid] of sidePanelPorts.entries()) {
    if (windowId == null || wid == null || wid === windowId) return true;
  }
  if (typeof windowId === 'number' && (openSidePanelWindows.get(windowId) || 0) > 0) {
    return true;
  }
  for (const [, info] of drawerPorts.entries()) {
    if (info?.pinned && (windowId == null || info.windowId == null || info.windowId === windowId)) {
      return true;
    }
  }
  return false;
}

async function enforceTopGroupsCollapsed(windowId = null, { preserveLeftZones = true } = {}) {
  const settings = await getSettings();
  if (!settings.keepTopGroupsCollapsedWhenSidebarOpen) return false;

  const queryInfo = typeof windowId === 'number' ? { windowId } : {};
  const [groups, store] = await Promise.all([
    chrome.tabGroups.query(queryInfo).catch(() => []),
    getStore([STORAGE_KEYS.PINNED_GROUP_META])
  ]);
  if (!groups.length) return false;

  const meta = { ...(store[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
  let metaDirty = false;
  let collapsedAny = false;
  const skippedWindowIds = new Set();
  const now = Date.now();

  for (const g of groups) {
    if (!isLeftSidebarVisible(g.windowId, settings)) continue;
    const key = `cg_${g.id}`;
    const isManaged = Boolean(meta[key]?.pinned) || Boolean(settings.includeAllTabGroups);
    if (!isManaged || g.collapsed) continue;

    if (now - (lastCollapseAttempt.get(g.id) || 0) < 80) {
      skippedWindowIds.add(g.windowId);
      continue;
    }
    lastCollapseAttempt.set(g.id, now);

    if (preserveLeftZones && !meta[key]?.leftZone) {
      meta[key] = { ...(meta[key] || {}), leftZone: 'expanded' };
      metaDirty = true;
    }

    await chrome.tabGroups.update(g.id, { collapsed: true }).catch(() => {});
    collapsedAny = true;
  }

  for (const wid of skippedWindowIds) {
    scheduleEnforceCollapse(wid, 110);
  }

  if (metaDirty) {
    await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
  }
  if (collapsedAny) {
    scheduleBroadcast();
  }
  return collapsedAny;
}

function scheduleEnforceCollapse(windowId = null, delayMs = 60) {
  const key = windowId ?? 'all';
  const prev = enforceTimers.get(key);
  if (prev) clearTimeout(prev);
  enforceTimers.set(
    key,
    setTimeout(() => {
      enforceTimers.delete(key);
      enforceTopGroupsCollapsed(windowId).catch(() => {});
    }, delayMs)
  );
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

const SCROLL_SESSION_KEY = 'lpd_scroll_state_by_win';
const scrollStateFallback = new Map();

async function getScrollState(windowId) {
  const key = String(windowId ?? 'default');
  try {
    if (chrome.storage?.session) {
      const res = await chrome.storage.session.get([SCROLL_SESSION_KEY]);
      const map = res?.[SCROLL_SESSION_KEY];
      if (map && map[key]) return map[key];
    }
  } catch {}
  return scrollStateFallback.get(key) || { topScrollTop: 0, bottomScrollTop: 0 };
}

async function setScrollState(windowId, statePatch) {
  const key = String(windowId ?? 'default');
  const nextEntry = {
    topScrollTop: Math.max(0, Number(statePatch?.topScrollTop) || 0),
    bottomScrollTop: Math.max(0, Number(statePatch?.bottomScrollTop) || 0),
    updatedAt: Date.now()
  };
  scrollStateFallback.set(key, nextEntry);
  try {
    if (chrome.storage?.session) {
      const res = await chrome.storage.session.get([SCROLL_SESSION_KEY]);
      const map = { ...(res?.[SCROLL_SESSION_KEY] || {}), [key]: nextEntry };
      await chrome.storage.session.set({ [SCROLL_SESSION_KEY]: map });
    }
  } catch {}
  return nextEntry;
}

const ACTIVE_TAB_SESSION_KEY = 'lpd_last_active_tab_by_win';

function recordWindowActiveTab(windowId, tabId) {
  if (typeof windowId !== 'number' || typeof tabId !== 'number') return;
  lastActiveTabByWin.set(windowId, tabId);
  try {
    if (chrome.storage?.session) {
      chrome.storage.session.get([ACTIVE_TAB_SESSION_KEY]).then((res) => {
        const map = { ...(res?.[ACTIVE_TAB_SESSION_KEY] || {}), [String(windowId)]: tabId };
        return chrome.storage.session.set({ [ACTIVE_TAB_SESSION_KEY]: map });
      }).catch(() => {});
    }
  } catch {}
}

async function getFallbackWindowLastActiveTab(windowId) {
  if (typeof windowId !== 'number') return null;
  try {
    if (chrome.storage?.session) {
      const res = await chrome.storage.session.get([ACTIVE_TAB_SESSION_KEY]);
      const val = res?.[ACTIVE_TAB_SESSION_KEY]?.[String(windowId)];
      if (typeof val === 'number') return val;
    }
  } catch {}
  return null;
}

function setNavHint(key, { held = false, dirHint = 0, cancel = false, release = false, updateOnly = false } = {}) {
  const now = Date.now();
  if (cancel) {
    navHintByWin.delete(key);
    navHintByWin.delete('global');
    return;
  }
  const existing = navHintByWin.get(key) || navHintByWin.get('global') || null;
  if (release) {
    if (!existing || existing.cancel) return;
    navHintByWin.set(key, {
      ...existing,
      held: false,
      ...(dirHint ? { dirHint } : {}),
      ts: now
    });
    return;
  }
  if (updateOnly) {
    if (!existing || existing.cancel) return;
    navHintByWin.set(key, {
      ...existing,
      held: Boolean(held),
      dirHint: dirHint || existing.dirHint || 0,
      ts: now
    });
    return;
  }
  navHintByWin.set(key, { held: Boolean(held), dirHint: dirHint || 0, ts: now, cancel: false });
}

function getActiveNavHint(windowId) {
  const winHint = typeof windowId === 'number' ? navHintByWin.get(windowId) : null;
  const globalHint = navHintByWin.get('global') || null;
  const hint =
    winHint && globalHint
      ? (winHint.ts >= globalHint.ts ? winHint : globalHint)
      : (winHint || globalHint);
  if (!hint || hint.cancel) return null;
  const age = Date.now() - hint.ts;
  if (hint.held && age < 6000) return hint;
  if (!hint.held && age < 850) return hint;
  return null;
}

function clearNavHint(windowId) {
  if (typeof windowId === 'number') navHintByWin.delete(windowId);
  navHintByWin.delete('global');
}

function markProgrammaticSwitch(windowId, tabId) {
  if (typeof windowId !== 'number' || typeof tabId !== 'number') return;
  programmaticSwitchByWin.set(windowId, { tabId, expiresAt: Date.now() + 600 });
}

async function recoverSkippedCollapsedTabOnActivated(windowId, tabId, syncPrevTabId) {
  if (typeof windowId !== 'number' || typeof tabId !== 'number') return;

  const prog = programmaticSwitchByWin.get(windowId);
  if (prog && prog.tabId === tabId && Date.now() < prog.expiresAt) {
    programmaticSwitchByWin.delete(windowId);
    return;
  }

  if (Date.now() - (lastStructureChangeByWin.get(windowId) || 0) < 280) {
    return;
  }

  const prevTabId = syncPrevTabId ?? (await getFallbackWindowLastActiveTab(windowId));
  if (prevTabId == null || prevTabId === tabId) return;

  let hint = getActiveNavHint(windowId);
  if (!hint) {
    await new Promise((r) => setTimeout(r, 25));
    hint = getActiveNavHint(windowId);
  }
  if (!hint) return;
  if (lastActiveTabByWin.get(windowId) !== tabId) return;

  const [tabs, groups, settings] = await Promise.all([
    chrome.tabs.query({ windowId }).catch(() => []),
    chrome.tabGroups.query({ windowId }).catch(() => []),
    getSettings()
  ]);
  const collapsedIds = new Set(groups.filter((g) => g.collapsed).map((g) => g.id));
  if (collapsedIds.size === 0) return;

  const target = findSkippedCollapsedGroupTabs(tabs, prevTabId, tabId, collapsedIds, hint.dirHint);
  if (!target || target.id === tabId) return;
  if (lastActiveTabByWin.get(windowId) !== tabId) return;

  if (!hint.held) {
    clearNavHint(windowId);
  }
  markProgrammaticSwitch(windowId, target.id);
  recordWindowActiveTab(windowId, target.id);
  if (target.groupId != null && target.groupId !== -1) {
    lastCollapseAttempt.delete(target.groupId);
  }
  await chrome.tabs.update(target.id, { active: true }).catch(() => {});
  if (settings.keepTopGroupsCollapsedWhenSidebarOpen && isLeftSidebarVisible(windowId, settings)) {
    scheduleEnforceCollapse(windowId, 20);
  }
  scheduleBroadcast();
}

async function getWindowSnapshot(windowId = null) {
  const targetWindowId =
    typeof windowId === 'number'
      ? windowId
      : (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id;

  const [tabs, groups, store, scrollState] = await Promise.all([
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
    ]),
    getScrollState(targetWindowId)
  ]);

  const settings = mergeSettings(store[STORAGE_KEYS.SETTINGS]);
  const dockedGroups = Array.isArray(store[STORAGE_KEYS.DOCKED_GROUPS]) ? store[STORAGE_KEYS.DOCKED_GROUPS] : [];
  const pinnedGroupMeta = store[STORAGE_KEYS.PINNED_GROUP_META] || {};
  const tabMeta = store[STORAGE_KEYS.TAB_META] || {};
  const previews = store[STORAGE_KEYS.PREVIEWS] || {};

  const sortedTabs = [...tabs].sort((a, b) => a.index - b.index);
  const activeTab = sortedTabs.find((t) => t.active) || null;
  if (typeof targetWindowId === 'number' && activeTab?.id != null && !lastActiveTabByWin.has(targetWindowId)) {
    recordWindowActiveTab(targetWindowId, activeTab.id);
  }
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
    activeTabId: activeTab?.id ?? null,
    activeTabUrl: activeTab?.url ?? '',
    activeTabTitle: activeTab?.title || '',
    activeTabFavIconUrl: activeTab?.favIconUrl || '',
    activeTabGroupId: activeTab?.groupId ?? -1,
    activeTabPinned: Boolean(activeTab?.pinned),
    scrollState,
    leftSidebarVisible: isLeftSidebarVisible(targetWindowId, settings),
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

function broadcastLocateActive() {
  chrome.runtime.sendMessage({ type: 'LPD_LOCATE_ACTIVE' }).catch(() => {});
  chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).then((tabs) => {
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, { type: 'LPD_LOCATE_ACTIVE' }).catch(() => {});
    }
  }).catch(() => {});
}

async function cycleWindowTab(windowId = null, direction = 1, source = 'command') {
  const dir = direction < 0 ? -1 : 1;
  const now = Date.now();
  if (source === 'command') {
    lastCommandCycleAt = now;
    lastCommandCycleDir = dir;
  } else if (source === 'inpage' && now - lastCommandCycleAt < 100 && dir === lastCommandCycleDir) {
    return null;
  }

  const targetWindowId =
    typeof windowId === 'number'
      ? windowId
      : (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id;

  const [tabs, settings] = await Promise.all([
    targetWindowId != null ? chrome.tabs.query({ windowId: targetWindowId }) : chrome.tabs.query({ currentWindow: true }),
    getSettings()
  ]);

  const activeTab = tabs.find((t) => t.active) || null;
  const nextTab = resolveNextCycleTab(tabs, activeTab?.id ?? null, dir, {
    pinnedOnly: Boolean(settings.cyclePinnedOnly)
  });
  if (!nextTab || nextTab.id === activeTab?.id) {
    return activeTab ? { id: activeTab.id, groupId: activeTab.groupId } : null;
  }

  if (targetWindowId != null) {
    markProgrammaticSwitch(targetWindowId, nextTab.id);
    recordWindowActiveTab(targetWindowId, nextTab.id);
    clearNavHint(targetWindowId);
  }
  if (nextTab.groupId != null && nextTab.groupId !== -1) {
    lastCollapseAttempt.delete(nextTab.groupId);
  }
  await chrome.tabs.update(nextTab.id, { active: true });
  if (targetWindowId != null && settings.keepTopGroupsCollapsedWhenSidebarOpen && isLeftSidebarVisible(targetWindowId, settings)) {
    scheduleEnforceCollapse(targetWindowId, 25);
  }
  scheduleBroadcast();
  return { id: nextTab.id, groupId: nextTab.groupId, title: nextTab.title || '' };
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
  if (command === 'prev-tab') {
    await cycleWindowTab(null, -1, 'command').catch(() => {});
  } else if (command === 'next-tab') {
    await cycleWindowTab(null, 1, 'command').catch(() => {});
  } else if (command === 'locate-active-tab') {
    broadcastLocateActive();
  } else if (command === 'toggle-side-panel') {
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

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'lpd-sidepanel-view') {
    sidePanelPorts.set(port, null);
    port.onMessage.addListener((msg) => {
      if (msg?.type === 'REGISTER_VIEW') {
        const wid = typeof msg.windowId === 'number' ? msg.windowId : null;
        sidePanelPorts.set(port, wid);
        enforceTopGroupsCollapsed(wid).catch(() => {});
        scheduleBroadcast();
      }
    });
    port.onDisconnect.addListener(() => {
      sidePanelPorts.delete(port);
      scheduleBroadcast();
    });
  } else if (port.name === 'lpd-drawer-view') {
    const wid = port.sender?.tab?.windowId ?? null;
    drawerPorts.set(port, { windowId: wid, pinned: true });
    port.onMessage.addListener((msg) => {
      if (msg?.type === 'REGISTER_VIEW') {
        const pinned = msg.pinned !== false;
        drawerPorts.set(port, { windowId: wid, pinned });
        if (pinned) enforceTopGroupsCollapsed(wid).catch(() => {});
        scheduleBroadcast();
      }
    });
    port.onDisconnect.addListener(() => {
      drawerPorts.delete(port);
      scheduleBroadcast();
    });
  }
});

chrome.sidePanel?.onOpened?.addListener(({ windowId }) => {
  if (typeof windowId === 'number') {
    openSidePanelWindows.set(windowId, (openSidePanelWindows.get(windowId) || 0) + 1);
    scheduleEnforceCollapse(windowId, 30);
    scheduleBroadcast();
  }
});

chrome.sidePanel?.onClosed?.addListener(({ windowId }) => {
  if (typeof windowId === 'number') {
    const next = Math.max(0, (openSidePanelWindows.get(windowId) || 1) - 1);
    if (next === 0) openSidePanelWindows.delete(windowId);
    else openSidePanelWindows.set(windowId, next);
    scheduleBroadcast();
  }
});

// Relay tab & tabGroup events
chrome.tabs.onCreated.addListener((tab) => {
  if (typeof tab?.windowId === 'number') lastStructureChangeByWin.set(tab.windowId, Date.now());
  scheduleBroadcast();
});
chrome.tabs.onRemoved.addListener((_tabId, removeInfo) => {
  if (typeof removeInfo?.windowId === 'number') lastStructureChangeByWin.set(removeInfo.windowId, Date.now());
  scheduleBroadcast();
});
chrome.tabs.onDetached.addListener((_tabId, info) => {
  if (typeof info?.oldWindowId === 'number') lastStructureChangeByWin.set(info.oldWindowId, Date.now());
  scheduleBroadcast();
});
chrome.tabs.onAttached.addListener((_tabId, info) => {
  if (typeof info?.newWindowId === 'number') lastStructureChangeByWin.set(info.newWindowId, Date.now());
  scheduleBroadcast();
});
for (const ev of [chrome.tabs.onMoved, chrome.tabs.onReplaced]) {
  ev.addListener(() => scheduleBroadcast());
}

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  const syncPrevTabId = lastActiveTabByWin.get(windowId) ?? null;
  recordWindowActiveTab(windowId, tabId);
  scheduleBroadcast();
  schedulePreviewCapture(tabId, 550);
  scheduleEnforceCollapse(windowId, 50);
  recoverSkippedCollapsedTabOnActivated(windowId, tabId, syncPrevTabId).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.title || changeInfo.favIconUrl || changeInfo.pinned !== undefined || changeInfo.groupId !== undefined || changeInfo.audible !== undefined || changeInfo.discarded !== undefined || changeInfo.status === 'complete') {
    scheduleBroadcast();
  }
  if (changeInfo.groupId !== undefined && tab?.windowId != null) {
    scheduleEnforceCollapse(tab.windowId, 60);
  }
  if (changeInfo.status === 'complete' && tab?.active && isHttpUrl(tab.url)) {
    schedulePreviewCapture(tabId, 450);
  }
});

chrome.tabGroups.onCreated.addListener((group) => {
  scheduleBroadcast();
  if (!group.collapsed) {
    scheduleEnforceCollapse(group.windowId, 40);
  }
});

chrome.tabGroups.onUpdated.addListener((group) => {
  scheduleBroadcast();
  if (!group.collapsed) {
    scheduleEnforceCollapse(group.windowId, 40);
  }
});

for (const ev of [
  chrome.tabGroups.onRemoved,
  chrome.tabGroups.onMoved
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
      if (next.keepTopGroupsCollapsedWhenSidebarOpen && isLeftSidebarVisible(windowId, next)) {
        await enforceTopGroupsCollapsed(windowId).catch(() => {});
      }
      scheduleBroadcast();
      return next;
    }

    case 'ACTIVATE_TAB': {
      const tab = await chrome.tabs.get(msg.tabId);
      if (tab.windowId != null) {
        markProgrammaticSwitch(tab.windowId, tab.id);
        recordWindowActiveTab(tab.windowId, tab.id);
        clearNavHint(tab.windowId);
      }
      if (tab.groupId != null && tab.groupId !== -1) {
        lastCollapseAttempt.delete(tab.groupId);
      }
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId) {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        scheduleEnforceCollapse(tab.windowId, 35);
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
        scheduleEnforceCollapse(created.windowId ?? windowId, 45);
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
      const keepTopCollapsed =
        settings.keepTopGroupsCollapsedWhenSidebarOpen && isLeftSidebarVisible(windowId, settings);

      if (msg.source === 'chrome') {
        const store = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
        const meta = { ...(store[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
        const key = `cg_${msg.groupId}`;

        if (settings.zoneMode === 'manual' || keepTopCollapsed) {
          meta[key] = {
            ...(meta[key] || {}),
            leftZone: targetZone,
            ...(settings.zoneMode === 'manual' ? { zoneOverride: targetZone } : {})
          };

          if (!willCollapse && settings.accordionExpand) {
            const allGroups = await chrome.tabGroups
              .query({ windowId: windowId ?? chrome.windows.WINDOW_ID_CURRENT })
              .catch(() => []);
            for (const g of allGroups) {
              if (g.id !== msg.groupId) {
                const otherKey = `cg_${g.id}`;
                meta[otherKey] = {
                  ...(meta[otherKey] || {}),
                  leftZone: 'collapsed',
                  ...(settings.zoneMode === 'manual' ? { zoneOverride: 'collapsed' } : {})
                };
              }
            }
          }

          await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
          if (keepTopCollapsed) {
            await chrome.tabGroups.update(msg.groupId, { collapsed: true }).catch(() => {});
          }
        } else {
          if (meta[key]?.zoneOverride || meta[key]?.leftZone) {
            delete meta[key].zoneOverride;
            delete meta[key].leftZone;
            await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
          }
          await chrome.tabGroups.update(msg.groupId, { collapsed: willCollapse });
          if (!willCollapse && settings.accordionExpand) {
            const allGroups = await chrome.tabGroups
              .query({ windowId: windowId ?? chrome.windows.WINDOW_ID_CURRENT })
              .catch(() => []);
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

        if (!willCollapse && settings.accordionExpand) {
          const metaStore = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
          const meta = { ...(metaStore[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
          const allGroups = await chrome.tabGroups
            .query({ windowId: windowId ?? chrome.windows.WINDOW_ID_CURRENT })
            .catch(() => []);
          let metaChanged = false;
          for (const g of allGroups) {
            const otherKey = `cg_${g.id}`;
            if (keepTopCollapsed || settings.zoneMode === 'manual') {
              meta[otherKey] = {
                ...(meta[otherKey] || {}),
                leftZone: 'collapsed',
                ...(settings.zoneMode === 'manual' ? { zoneOverride: 'collapsed' } : {})
              };
              metaChanged = true;
            } else if (!g.collapsed) {
              await chrome.tabGroups.update(g.id, { collapsed: true }).catch(() => {});
            }
          }
          if (metaChanged) {
            await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
          }
        }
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
        if (settings.keepTopGroupsCollapsedWhenSidebarOpen && isLeftSidebarVisible(windowId, settings)) {
          const grp = await chrome.tabGroups.get(msg.groupId).catch(() => null);
          if (grp && !grp.collapsed) {
            if (!meta[key].leftZone) {
              meta[key].leftZone = 'expanded';
              await chrome.storage.local.set({ [STORAGE_KEYS.PINNED_GROUP_META]: meta });
            }
            await chrome.tabGroups.update(msg.groupId, { collapsed: true }).catch(() => {});
          }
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
        collapsed: meta.leftZone ? meta.leftZone === 'collapsed' : Boolean(group.collapsed),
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
        if (existing.windowId != null) {
          markProgrammaticSwitch(existing.windowId, existing.id);
          recordWindowActiveTab(existing.windowId, existing.id);
          clearNavHint(existing.windowId);
        }
        await chrome.tabs.update(existing.id, { active: true });
        await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
        scheduleEnforceCollapse(existing.windowId, 45);
      } else {
        await chrome.tabs.create({ windowId: windowId ?? undefined, url: msg.url, active: true });
      }
      return true;
    }

    case 'RESTORE_DOCKED_GROUP': {
      const settings = await getSettings();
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
        const keepTopCollapsed =
          (settings.keepTopGroupsCollapsedWhenSidebarOpen && isLeftSidebarVisible(windowId, settings)) ||
          Boolean(msg.collapseOnTop);
        await chrome.tabGroups.update(newGroupId, {
          title: grp.title,
          color: grp.color || 'blue',
          collapsed: keepTopCollapsed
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
      const settings = await getSettings();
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
        const keepTopCollapsed =
          (settings.keepTopGroupsCollapsedWhenSidebarOpen && isLeftSidebarVisible(windowId, settings)) ||
          Boolean(msg.collapsed);
        await chrome.tabGroups.update(gid, {
          title: msg.title || '釘選群組',
          color: msg.color || 'blue',
          collapsed: keepTopCollapsed
        });
        const metaStore = await getStore([STORAGE_KEYS.PINNED_GROUP_META]);
        const meta = { ...(metaStore[STORAGE_KEYS.PINNED_GROUP_META] || {}) };
        meta[`cg_${gid}`] = {
          pinned: true,
          customIcon: msg.customIcon || '',
          leftZone: msg.collapsed ? 'collapsed' : 'expanded'
        };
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

    case 'SAVE_SCROLL_STATE': {
      const wid = msg.windowId ?? windowId ?? null;
      return setScrollState(wid, msg);
    }

    case 'CYCLE_TAB': {
      const wid = msg.windowId ?? windowId ?? null;
      return cycleWindowTab(wid, Number(msg.direction) || 1, msg.source || 'button');
    }

    case 'NATIVE_NAV_HINT': {
      let hintKey = sender?.tab?.windowId ?? msg.windowId ?? null;
      if (hintKey == null) {
        hintKey = (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id ?? 'global';
      }
      setNavHint(hintKey, {
        held: Boolean(msg.held),
        dirHint: Number(msg.dirHint) || 0,
        cancel: Boolean(msg.cancel),
        release: Boolean(msg.release),
        updateOnly: Boolean(msg.updateOnly)
      });
      return true;
    }

    case 'GET_COMMANDS': {
      if (typeof chrome.commands?.getAll === 'function') {
        return chrome.commands.getAll().catch(() => []);
      }
      return [];
    }

    case 'OPEN_SHORTCUTS_PAGE': {
      await chrome.tabs.create({ url: 'chrome://extensions/shortcuts', active: true });
      return true;
    }

    default:
      throw new Error(`Unknown message type: ${msg.type}`);
  }
}
