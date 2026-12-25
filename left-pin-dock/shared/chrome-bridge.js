import { createFallbackMonogramUrl } from './utils.js';

/**
 * Bridge communicating with the extension service worker via chrome.runtime.
 * Supports dependency injection of a mock bridge for standalone demo & testing.
 */
export function createChromeBridge(customMock = null) {
  if (customMock) return customMock;

  const send = (payload) =>
    new Promise((resolve, reject) => {
      if (!chrome?.runtime?.sendMessage) {
        reject(new Error('Chrome runtime unavailable'));
        return;
      }
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response && response.ok) {
          resolve(response.data);
        } else {
          reject(new Error(response?.error || 'Bridge request failed'));
        }
      });
    });

  return {
    isExtensionContext: true,
    getState: (windowId = null) => send({ type: 'GET_STATE', windowId }),
    saveSettings: (patch) => send({ type: 'SAVE_SETTINGS', patch }),
    activateTab: (tabId) => send({ type: 'ACTIVATE_TAB', tabId }),
    closeTab: (tabId) => send({ type: 'CLOSE_TAB', tabId }),
    togglePinTab: (tabId) => send({ type: 'TOGGLE_PIN_TAB', tabId }),
    moveTabInGroup: (tabId, toIndex) => send({ type: 'MOVE_TAB_IN_GROUP', tabId, toIndex }),
    createTabInGroup: (source, groupId) => send({ type: 'CREATE_TAB_IN_GROUP', source, groupId }),
    toggleGroupZone: (source, groupId, targetZone) =>
      send({ type: 'TOGGLE_GROUP_ZONE', source, groupId, targetZone }),
    setTabZone: (tabId, url, targetZone) => send({ type: 'SET_TAB_ZONE', tabId, url, targetZone }),
    pinChromeGroup: (groupId, pinned) => send({ type: 'PIN_CHROME_GROUP', groupId, pinned }),
    dockChromeGroupToLeft: (groupId, closeFromTop = false) =>
      send({ type: 'DOCK_CHROME_GROUP_TO_LEFT', groupId, closeFromTop }),
    openDockedTab: (url) => send({ type: 'OPEN_DOCKED_TAB', url }),
    restoreDockedGroup: (groupId, { removeDocked = false, collapseOnTop = true } = {}) =>
      send({ type: 'RESTORE_DOCKED_GROUP', groupId, removeDocked, collapseOnTop }),
    createDockedGroup: (payload) => send({ type: 'CREATE_DOCKED_GROUP', ...payload }),
    deleteDockedGroup: (groupId) => send({ type: 'DELETE_DOCKED_GROUP', groupId }),
    removeDockedTab: (groupId, tabId) => send({ type: 'REMOVE_DOCKED_TAB', groupId, tabId }),
    reorderDockedTab: (groupId, tabId, toIndex) =>
      send({ type: 'REORDER_DOCKED_TAB', groupId, tabId, toIndex }),
    saveGroupMeta: (payload) => send({ type: 'SAVE_GROUP_META', ...payload }),
    saveTabMeta: (payload) => send({ type: 'SAVE_TAB_META', ...payload }),
    captureTabPreview: (tabId) => send({ type: 'CAPTURE_TAB_PREVIEW', tabId }),
    openChromeAppearance: () => send({ type: 'OPEN_CHROME_APPEARANCE' }),
    openOptionsPage: () => send({ type: 'OPEN_OPTIONS_PAGE' }),
    getSidePanelLayout: () => send({ type: 'GET_SIDE_PANEL_LAYOUT' }),
    saveScrollState: (payload) => send({ type: 'SAVE_SCROLL_STATE', ...payload }),
    cycleTab: (direction = 1, source = 'button', windowId = null) =>
      send({ type: 'CYCLE_TAB', direction, source, windowId }),
    sendNativeNavHint: (payload = {}) => send({ type: 'NATIVE_NAV_HINT', ...payload }),
    getCommands: () => send({ type: 'GET_COMMANDS' }),
    openShortcutsPage: () => send({ type: 'OPEN_SHORTCUTS_PAGE' }),
    resolveFaviconUrl: (pageUrl, rawFavIconUrl, title, accentHex) => {
      if (pageUrl && chrome?.runtime?.getURL) {
        try {
          const u = new URL(chrome.runtime.getURL('/_favicon/'));
          u.searchParams.set('pageUrl', pageUrl);
          u.searchParams.set('size', '32');
          return u.toString();
        } catch {}
      }
      if (rawFavIconUrl && !rawFavIconUrl.startsWith('chrome://')) {
        return rawFavIconUrl;
      }
      return createFallbackMonogramUrl(title, pageUrl, accentHex);
    },
    subscribe: (onUpdate, onLocateActive = null) => {
      const msgListener = (msg) => {
        if (msg?.type === 'LPD_STATE_CHANGED') onUpdate();
        if (msg?.type === 'LPD_LOCATE_ACTIVE' && typeof onLocateActive === 'function') onLocateActive();
      };
      const storageListener = () => onUpdate();
      chrome.runtime?.onMessage?.addListener(msgListener);
      chrome.storage?.onChanged?.addListener(storageListener);
      return () => {
        chrome.runtime?.onMessage?.removeListener(msgListener);
        chrome.storage?.onChanged?.removeListener(storageListener);
      };
    }
  };
}
