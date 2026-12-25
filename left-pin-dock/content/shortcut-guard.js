(() => {
  if (window.__lpdShortcutGuardInstalled) return;
  window.__lpdShortcutGuardInstalled = true;

  const sendMsg = (payload) => {
    try {
      chrome.runtime?.sendMessage?.(payload, () => {
        void chrome.runtime.lastError;
      });
    } catch {}
  };

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.isComposing) return;
      const rawTarget = e.composedPath?.()?.[0] || e.target;
      const tag = rawTarget?.tagName;
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(rawTarget?.isContentEditable);

      if (!e.defaultPrevented) {
        const isAltPg = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown');
        const isCtrlPg = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown');
        const isCtrlTab = e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab';
        const isAltShiftArrow =
          !isEditable &&
          e.altKey &&
          e.shiftKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight');
        const isMacCmdOptArrow =
          !isEditable &&
          e.metaKey &&
          e.altKey &&
          !e.ctrlKey &&
          !e.shiftKey &&
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight');
        const isMacCmdShiftBracket =
          !isEditable &&
          e.metaKey &&
          e.shiftKey &&
          !e.ctrlKey &&
          !e.altKey &&
          (e.key === '[' || e.key === ']' || e.code === 'BracketLeft' || e.code === 'BracketRight');

        if (isAltPg || isCtrlPg || isCtrlTab || isAltShiftArrow || isMacCmdOptArrow || isMacCmdShiftBracket) {
          e.preventDefault();
          e.stopPropagation();
          let direction = 1;
          if (isCtrlTab) {
            direction = e.shiftKey ? -1 : 1;
          } else if (
            e.key === 'PageUp' ||
            e.key === 'ArrowUp' ||
            e.key === 'ArrowLeft' ||
            e.key === '[' ||
            e.code === 'BracketLeft'
          ) {
            direction = -1;
          }
          sendMsg({ type: 'CYCLE_TAB', direction, source: 'inpage' });
          return;
        }
      }

      // Track modifier state for browser-reserved native Ctrl+Tab / Ctrl+Shift+Tab / Cmd+Option+Left/Right
      if (e.key === 'Control' && !e.altKey && !e.metaKey) {
        sendMsg({ type: 'NATIVE_NAV_HINT', held: true, dirHint: e.shiftKey ? -1 : 1 });
      } else if (e.key === 'Shift' && e.ctrlKey && !e.altKey && !e.metaKey) {
        sendMsg({ type: 'NATIVE_NAV_HINT', held: true, dirHint: -1 });
      } else if (e.ctrlKey && !e.altKey && !e.metaKey) {
        sendMsg({ type: 'NATIVE_NAV_HINT', cancel: true });
      } else if ((e.key === 'Meta' && e.altKey) || (e.key === 'Alt' && e.metaKey)) {
        sendMsg({ type: 'NATIVE_NAV_HINT', held: true, dirHint: 0 });
      }
    },
    true
  );

  window.addEventListener(
    'keyup',
    (e) => {
      if (e.key === 'Control') {
        sendMsg({ type: 'NATIVE_NAV_HINT', release: true, dirHint: e.shiftKey ? -1 : 1 });
      } else if (e.key === 'Shift' && e.ctrlKey) {
        sendMsg({ type: 'NATIVE_NAV_HINT', updateOnly: true, held: true, dirHint: 1 });
      } else if (e.key === 'Meta' || e.key === 'Alt') {
        sendMsg({ type: 'NATIVE_NAV_HINT', release: true });
      }
    },
    true
  );

  window.addEventListener(
    'pointerdown',
    () => {
      sendMsg({ type: 'NATIVE_NAV_HINT', cancel: true });
    },
    true
  );
})();
