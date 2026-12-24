import { createChromeBridge } from '../shared/chrome-bridge.js';
import { mountLeftPinPanel } from '../shared/panel-core.js';
import { clamp } from '../shared/utils.js';

export function mountLeftEdgeDrawer() {
  const existing = document.getElementById('left-pin-dock-shadow-host');
  if (existing) existing.remove();

  const host = document.createElement('div');
  host.id = 'left-pin-dock-shadow-host';
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;bottom:0;z-index:2147483646;pointer-events:none;';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });

  const panelCssLink = document.createElement('link');
  panelCssLink.rel = 'stylesheet';
  panelCssLink.href = chrome.runtime.getURL('styles/panel.css');
  shadow.appendChild(panelCssLink);

  const wrapperCss = document.createElement('style');
  wrapperCss.textContent = `
    .lpd-drawer-shell {
      position: fixed;
      top: 0;
      left: 0;
      bottom: 0;
      display: flex;
      flex-direction: row;
      align-items: stretch;
      pointer-events: none;
      font-family: "Inter", "Noto Sans TC", "PingFang TC", system-ui, sans-serif;
    }
    .lpd-drawer-panel {
      width: 336px;
      height: 100vh;
      pointer-events: auto;
      box-shadow: 4px 0 24px rgba(0, 0, 0, 0.18);
      border-right: 1px solid rgba(128, 128, 128, 0.25);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), width 120ms ease;
    }
    .lpd-drawer-shell.is-collapsed .lpd-drawer-panel {
      transform: translateX(-100%);
      pointer-events: none;
    }
    .lpd-drawer-resize-edge {
      width: 5px;
      height: 100vh;
      cursor: ew-resize;
      pointer-events: auto;
      background: transparent;
      margin-left: -2px;
      z-index: 2;
    }
    .lpd-drawer-resize-edge:hover {
      background: rgba(37, 99, 235, 0.45);
    }
    .lpd-drawer-shell.is-collapsed .lpd-drawer-resize-edge {
      display: none;
    }
    .lpd-drawer-tab-handle {
      pointer-events: auto;
      position: fixed;
      left: 0;
      top: 50%;
      transform: translateY(-50%);
      width: 20px;
      height: 68px;
      border-radius: 0 10px 10px 0;
      border: 1px solid rgba(128, 128, 128, 0.28);
      border-left: none;
      background: rgba(28, 31, 38, 0.86);
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      font-size: 12px;
      box-shadow: 2px 4px 12px rgba(0, 0, 0, 0.22);
      transition: left 180ms cubic-bezier(0.2, 0.8, 0.2, 1), background 140ms ease;
      z-index: 3;
    }
    .lpd-drawer-tab-handle:hover {
      background: #2563eb;
    }
  `;
  shadow.appendChild(wrapperCss);

  const shell = document.createElement('div');
  shell.className = 'lpd-drawer-shell';
  shell.innerHTML = `
    <div class="lpd-drawer-panel" data-role="drawer-mount"></div>
    <div class="lpd-drawer-resize-edge" data-role="drawer-resizer" title="拖動調整左側欄寬度"></div>
    <button type="button" class="lpd-drawer-tab-handle" data-role="drawer-handle" title="收合或展開左側釘選欄">◀</button>
  `;
  shadow.appendChild(shell);

  const mountEl = shell.querySelector('[data-role="drawer-mount"]');
  const resizerEl = shell.querySelector('[data-role="drawer-resizer"]');
  const handleEl = shell.querySelector('[data-role="drawer-handle"]');

  const bridge = createChromeBridge();
  let drawerPinned = true;
  let drawerWidth = 336;
  let pushPage = false;
  let originalBodyMarginLeft = '';
  let hasSavedOriginalMargin = false;
  let viewPort = null;
  let unmounted = false;

  function notifyDrawerViewPort() {
    if (unmounted || !chrome?.runtime?.connect) return;
    if (!viewPort) {
      try {
        viewPort = chrome.runtime.connect({ name: 'lpd-drawer-view' });
        viewPort.onDisconnect.addListener(() => {
          viewPort = null;
          if (!unmounted) setTimeout(notifyDrawerViewPort, 400);
        });
      } catch {
        viewPort = null;
      }
    }
    try {
      viewPort?.postMessage({ type: 'REGISTER_VIEW', pinned: drawerPinned });
    } catch {}
  }

  function applyDrawerGeometry() {
    mountEl.style.width = `${drawerWidth}px`;
    shell.classList.toggle('is-collapsed', !drawerPinned);
    handleEl.style.left = drawerPinned ? `${drawerWidth}px` : '0px';
    handleEl.textContent = drawerPinned ? '◀' : '▶';

    if (pushPage && drawerPinned) {
      if (!hasSavedOriginalMargin) {
        originalBodyMarginLeft = document.documentElement.style.marginLeft || '';
        hasSavedOriginalMargin = true;
      }
      document.documentElement.style.marginLeft = `${drawerWidth}px`;
    } else if (hasSavedOriginalMargin) {
      document.documentElement.style.marginLeft = originalBodyMarginLeft;
    }
  }

  const controller = mountLeftPinPanel(mountEl, bridge, { mode: 'drawer' });

  async function syncDrawerSettings() {
    const snap = await bridge.getState(null).catch(() => null);
    if (!snap?.settings) return;
    drawerPinned = snap.settings.inPageDrawerPinned !== false;
    drawerWidth = clamp(snap.settings.inPageDrawerWidth || 336, 240, 520);
    pushPage = Boolean(snap.settings.inPageDrawerPushPage);
    applyDrawerGeometry();
    notifyDrawerViewPort();
  }

  handleEl.addEventListener('click', () => {
    drawerPinned = !drawerPinned;
    applyDrawerGeometry();
    notifyDrawerViewPort();
    bridge.saveSettings({ inPageDrawerPinned: drawerPinned }).catch(() => {});
  });

  // Width resize drag
  let resizing = false;
  resizerEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    resizing = true;
    resizerEl.setPointerCapture?.(e.pointerId);
  });
  resizerEl.addEventListener('pointermove', (e) => {
    if (!resizing) return;
    drawerWidth = clamp(Math.round(e.clientX), 240, 520);
    applyDrawerGeometry();
  });
  const stopResize = (e) => {
    if (!resizing) return;
    resizing = false;
    try { resizerEl.releasePointerCapture?.(e.pointerId); } catch {}
    bridge.saveSettings({ inPageDrawerWidth: drawerWidth }).catch(() => {});
  };
  resizerEl.addEventListener('pointerup', stopResize);
  resizerEl.addEventListener('pointercancel', stopResize);

  const storageListener = (changes, area) => {
    if (area === 'local' && changes.lpd_settings) {
      const s = changes.lpd_settings.newValue || {};
      drawerPinned = s.inPageDrawerPinned !== false;
      drawerWidth = clamp(s.inPageDrawerWidth || 336, 240, 520);
      pushPage = Boolean(s.inPageDrawerPushPage);
      applyDrawerGeometry();
      notifyDrawerViewPort();
    }
  };
  chrome.storage.onChanged.addListener(storageListener);

  syncDrawerSettings();

  return {
    unmount: () => {
      unmounted = true;
      chrome.storage.onChanged.removeListener(storageListener);
      try { viewPort?.disconnect(); } catch {}
      controller.destroy();
      if (hasSavedOriginalMargin) {
        document.documentElement.style.marginLeft = originalBodyMarginLeft;
      }
      host.remove();
    }
  };
}
