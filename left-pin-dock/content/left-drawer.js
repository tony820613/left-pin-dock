(() => {
  if (window !== window.top) return;

  const STORAGE_SETTINGS_KEY = 'lpd_settings';
  let mountedController = null;
  let mountingPromise = null;
  let cycleShortcutsEnabled = true;

  async function syncDrawerState(enabled) {
    if (enabled) {
      if (mountedController || mountingPromise) return;
      mountingPromise = import(chrome.runtime.getURL('content/drawer-mount.js'))
        .then((mod) => {
          mountedController = mod.mountLeftEdgeDrawer();
        })
        .catch(() => {})
        .finally(() => {
          mountingPromise = null;
        });
    } else if (mountedController) {
      mountedController.unmount();
      mountedController = null;
    }
  }

  function applySettings(settings) {
    const s = settings || {};
    cycleShortcutsEnabled = s.cycleCollapsedGroupsShortcuts !== false;
    syncDrawerState(Boolean(s.inPageDrawerEnabled));
  }

  chrome.storage.local.get([STORAGE_SETTINGS_KEY], (res) => {
    applySettings(res?.[STORAGE_SETTINGS_KEY]);
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_SETTINGS_KEY]) {
      applySettings(changes[STORAGE_SETTINGS_KEY].newValue);
    }
  });

  window.addEventListener(
    'keydown',
    (e) => {
      if (!cycleShortcutsEnabled || e.isComposing || e.defaultPrevented) return;
      const rawTarget = e.composedPath?.()?.[0] || e.target;
      const tag = rawTarget?.tagName;
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(rawTarget?.isContentEditable);

      const isAltPg = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown');
      const isCtrlPg = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown');
      const isAltShiftArrow =
        !isEditable &&
        e.altKey &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown');

      if (!isAltPg && !isCtrlPg && !isAltShiftArrow) return;
      e.preventDefault();
      e.stopPropagation();
      const direction = e.key === 'PageUp' || e.key === 'ArrowUp' ? -1 : 1;
      try {
        chrome.runtime?.sendMessage?.({ type: 'CYCLE_TAB', direction, source: 'inpage' }, () => {
          void chrome.runtime?.lastError;
        });
      } catch {}
    },
    true
  );
})();
