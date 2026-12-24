(() => {
  if (window !== window.top) return;

  const STORAGE_SETTINGS_KEY = 'lpd_settings';
  let mountedController = null;
  let mountingPromise = null;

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

  chrome.storage.local.get([STORAGE_SETTINGS_KEY], (res) => {
    const enabled = Boolean(res?.[STORAGE_SETTINGS_KEY]?.inPageDrawerEnabled);
    syncDrawerState(enabled);
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_SETTINGS_KEY]) {
      const enabled = Boolean(changes[STORAGE_SETTINGS_KEY].newValue?.inPageDrawerEnabled);
      syncDrawerState(enabled);
    }
  });
})();
