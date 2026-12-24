import { createChromeBridge } from '../shared/chrome-bridge.js';
import { mountLeftPinPanel } from '../shared/panel-core.js';

function connectSidePanelPort(windowId) {
  let port = null;
  let stopped = false;

  const openPort = () => {
    if (stopped || !chrome?.runtime?.connect) return;
    try {
      port = chrome.runtime.connect({ name: 'lpd-sidepanel-view' });
      port.postMessage({ type: 'REGISTER_VIEW', windowId: windowId ?? null });
      port.onDisconnect.addListener(() => {
        port = null;
        if (!stopped) {
          setTimeout(openPort, 400);
        }
      });
    } catch {
      // Ignore transient runtime errors
    }
  };

  openPort();
  window.addEventListener('pagehide', () => {
    stopped = true;
    try { port?.disconnect(); } catch {}
  }, { once: true });
}

async function initSidePanel() {
  const app = document.getElementById('app');
  if (!app) return;

  const currentWindow = await chrome.windows.getCurrent().catch(() => null);
  const windowId = currentWindow?.id ?? null;
  connectSidePanelPort(windowId);

  const bridge = createChromeBridge();
  mountLeftPinPanel(app, bridge, {
    mode: 'sidepanel',
    windowId
  });
}

initSidePanel();
