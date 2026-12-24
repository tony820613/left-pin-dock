import { createChromeBridge } from '../shared/chrome-bridge.js';
import { mountLeftPinPanel } from '../shared/panel-core.js';

async function initSidePanel() {
  const app = document.getElementById('app');
  if (!app) return;

  const currentWindow = await chrome.windows.getCurrent().catch(() => null);
  const bridge = createChromeBridge();

  mountLeftPinPanel(app, bridge, {
    mode: 'sidepanel',
    windowId: currentWindow?.id ?? null
  });
}

initSidePanel();
