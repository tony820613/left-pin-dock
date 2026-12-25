import { EMOJI_ICON_PRESETS, TAB_GROUP_COLORS } from './constants.js';
import {
  clamp,
  createFallbackMonogramUrl,
  escapeHtml,
  formatDisplayUrl,
  formatRelativeTime,
  getGroupColorInfo,
  mergeSettings,
  normalizeUrlKey,
  partitionLeftItems,
  truncateByChars
} from './utils.js';

const SVG_ICONS = {
  logo: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="3" y1="12" x2="9" y2="12"/></svg>`,
  locate: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="2" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/></svg>`,
  search: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
  plus: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  swap: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16V4m0 0L3 8m4-4l4 4"/><path d="M17 8v12m0 0l4-4m-4 4l-4-4"/></svg>`,
  drawer: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg>`,
  settings: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  close: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
};

export function mountLeftPinPanel(rootEl, bridge, options = {}) {
  const mode = options.mode || 'sidepanel'; // 'sidepanel' | 'drawer' | 'demo'

  let state = {
    windowId: null,
    activeTabId: null,
    activeTabUrl: '',
    activeTabTitle: '',
    activeTabFavIconUrl: '',
    activeTabGroupId: -1,
    activeTabPinned: false,
    scrollState: null,
    leftSidebarVisible: true,
    settings: mergeSettings({}),
    pinnedTabs: [],
    chromeGroups: [],
    ungroupedTabs: [],
    dockedGroups: [],
    pinnedGroupMeta: {},
    tabMeta: {},
    previews: {}
  };

  let ui = {
    searchOpen: false,
    searchQuery: '',
    settingsOpen: false,
    focusedGroupKey: null,
    sidePanelSide: 'left',
    dragPayload: null,
    modal: null, // { type: 'editGroup' | 'editTab' | 'createGroup', ... }
    hasInitialData: false,
    restoredSessionScroll: false,
    lastActiveKey: null,
    pendingLocate: null,
    commands: [],
    locateNotice: ''
  };

  let saveSettingsTimer = null;
  let saveScrollTimer = null;
  let hoverTimer = null;
  let locateNoticeTimer = null;
  let isDraggingSplitter = false;

  rootEl.innerHTML = `
    <div class="lpd-root" data-theme="auto">
      <header class="lpd-header">
        <div class="lpd-brand">
          <span class="lpd-brand-mark" aria-hidden="true">${SVG_ICONS.logo}</span>
          <span class="lpd-brand-title">左側釘選群組</span>
          <span class="lpd-count-badge" data-role="total-badge">0</span>
        </div>
        <div class="lpd-header-actions">
          <button type="button" class="lpd-icon-btn" data-action="toggle-search" title="搜尋釘選分頁與群組">${SVG_ICONS.search}</button>
          <button type="button" class="lpd-icon-btn" data-action="open-create-group" title="新增或匯入左側釘選群組">${SVG_ICONS.plus}</button>
          <button type="button" class="lpd-icon-btn" data-action="swap-panes" title="上下互換摺疊區與展開區">${SVG_ICONS.swap}</button>
          ${mode !== 'drawer' ? `<button type="button" class="lpd-icon-btn" data-action="toggle-drawer" title="切換網頁左側懸浮停駐欄">${SVG_ICONS.drawer}</button>` : ''}
          <button type="button" class="lpd-icon-btn" data-action="toggle-settings" title="版面、字數、快捷鍵與圖標設定">${SVG_ICONS.settings}</button>
        </div>
      </header>

      <div class="lpd-search-wrap" data-role="search-wrap" hidden>
        <input type="search" class="lpd-search-input" data-role="search-input" placeholder="搜尋分頁名稱、群組或網址…" />
        <button type="button" class="lpd-pill-btn" data-action="clear-search">清除</button>
      </div>

      <div class="lpd-tip-banner" data-role="layout-tip" hidden>
        <div class="lpd-tip-top">
          <span>側邊欄目前位於畫面右側，建議移至左側（頂部分頁列仍會保留）。</span>
          <button type="button" class="lpd-mini-action" data-action="dismiss-tip" title="關閉提示">${SVG_ICONS.close}</button>
        </div>
        <div class="lpd-tip-actions">
          <button type="button" class="lpd-pill-btn is-active" data-action="open-appearance">開啟外觀設定移至左側</button>
          <button type="button" class="lpd-pill-btn" data-action="enable-drawer-from-tip">改用網頁左側浮動欄</button>
        </div>
      </div>

      <main class="lpd-split-workspace" data-role="workspace">
        <section class="lpd-pane lpd-pane-top" data-pane="top">
          <div class="lpd-pane-header" data-role="top-header"></div>
          <div class="lpd-pane-scroll" data-role="top-scroll" data-drop-pane="top"></div>
        </section>

        <div class="lpd-splitter" data-role="splitter" tabindex="0" role="separator" aria-orientation="horizontal" aria-label="拖動調整上下分區比例">
          <span class="lpd-splitter-meta" data-role="splitter-meta">38% / 62%</span>
          <span class="lpd-splitter-grip" aria-hidden="true"></span>
          <div class="lpd-splitter-actions">
            <button type="button" class="lpd-splitter-mini-btn" data-action="snap-top" title="縮小上區">▲</button>
            <button type="button" class="lpd-splitter-mini-btn" data-action="snap-mid" title="均分 50%">50%</button>
            <button type="button" class="lpd-splitter-mini-btn" data-action="snap-bottom" title="放大上區">▼</button>
          </div>
        </div>

        <div class="lpd-active-bar" data-role="active-bar">
          <button type="button" class="lpd-active-current" data-action="locate-active-preview" title="點擊快速定位至目前分頁">
            <span class="lpd-active-bar-dot" aria-hidden="true"></span>
            <span class="lpd-active-bar-title" data-role="active-label">目前分頁</span>
            <span class="lpd-active-bar-badge" data-role="active-badge" hidden></span>
          </button>
          <div class="lpd-active-controls">
            <button type="button" class="lpd-nav-scope-btn" data-action="toggle-cycle-current-group" aria-pressed="false" title="切換巡迴範圍：開啟時只在目前群組內巡迴">本組</button>
            <button type="button" class="lpd-nav-step-btn" data-action="prev-tab" title="上一分頁（不跳過已收合群組）">◀</button>
            <button type="button" class="lpd-nav-step-btn" data-action="next-tab" title="下一分頁（不跳過已收合群組）">▶</button>
            <button type="button" class="lpd-locate-btn" data-action="locate-active" title="快速定位至目前分頁">
              ${SVG_ICONS.locate}
              <span>定位目前分頁</span>
            </button>
          </div>
        </div>

        <section class="lpd-pane lpd-pane-bottom" data-pane="bottom">
          <div class="lpd-pane-header" data-role="bottom-header"></div>
          <div class="lpd-pane-scroll" data-role="bottom-scroll" data-drop-pane="bottom"></div>
        </section>
      </main>

      <aside class="lpd-settings-drawer" data-role="settings-drawer" hidden>
        <div class="lpd-settings-header">
          <span class="lpd-settings-title">即時視覺設定（拖動即時預覽）</span>
          <div style="display:flex;align-items:center;gap:6px;">
            ${bridge.openOptionsPage ? `<button type="button" class="lpd-pill-btn" data-action="open-options">備份與完整設定</button>` : ''}
            <button type="button" class="lpd-pill-btn is-active" data-action="toggle-settings">完成</button>
          </div>
        </div>
        <div class="lpd-settings-body" data-role="settings-body"></div>
      </aside>

      <div class="lpd-hover-popover" data-role="hover-popover" hidden></div>
      <div class="lpd-modal-backdrop" data-role="modal-backdrop" hidden></div>
    </div>
  `;

  const el = {
    root: rootEl.querySelector('.lpd-root'),
    totalBadge: rootEl.querySelector('[data-role="total-badge"]'),
    activeBar: rootEl.querySelector('[data-role="active-bar"]'),
    activeLabel: rootEl.querySelector('[data-role="active-label"]'),
    activeBadge: rootEl.querySelector('[data-role="active-badge"]'),
    cycleScopeBtn: rootEl.querySelector('[data-action="toggle-cycle-current-group"]'),
    prevTabBtn: rootEl.querySelector('[data-action="prev-tab"]'),
    nextTabBtn: rootEl.querySelector('[data-action="next-tab"]'),
    locateBtn: rootEl.querySelector('[data-action="locate-active"]'),
    searchBtn: rootEl.querySelector('[data-action="toggle-search"]'),
    drawerBtn: rootEl.querySelector('[data-action="toggle-drawer"]'),
    settingsBtn: rootEl.querySelector('[data-action="toggle-settings"]'),
    searchWrap: rootEl.querySelector('[data-role="search-wrap"]'),
    searchInput: rootEl.querySelector('[data-role="search-input"]'),
    layoutTip: rootEl.querySelector('[data-role="layout-tip"]'),
    workspace: rootEl.querySelector('[data-role="workspace"]'),
    topPane: rootEl.querySelector('[data-pane="top"]'),
    bottomPane: rootEl.querySelector('[data-pane="bottom"]'),
    topHeader: rootEl.querySelector('[data-role="top-header"]'),
    bottomHeader: rootEl.querySelector('[data-role="bottom-header"]'),
    topScroll: rootEl.querySelector('[data-role="top-scroll"]'),
    bottomScroll: rootEl.querySelector('[data-role="bottom-scroll"]'),
    splitter: rootEl.querySelector('[data-role="splitter"]'),
    splitterMeta: rootEl.querySelector('[data-role="splitter-meta"]'),
    settingsDrawer: rootEl.querySelector('[data-role="settings-drawer"]'),
    settingsBody: rootEl.querySelector('[data-role="settings-body"]'),
    hoverPopover: rootEl.querySelector('[data-role="hover-popover"]'),
    modalBackdrop: rootEl.querySelector('[data-role="modal-backdrop"]')
  };

  function applyRootCssVars() {
    const s = state.settings;
    el.root.setAttribute('data-theme', s.theme || 'auto');
    el.root.style.setProperty('--collapsed-icon-size', `${s.collapsedIconSize}px`);
    el.root.style.setProperty('--expanded-icon-size', `${s.expandedIconSize}px`);
    applySplitHeight(s.splitRatio);
    if (el.drawerBtn) {
      el.drawerBtn.classList.toggle('is-active', Boolean(s.inPageDrawerEnabled));
    }
    el.settingsBtn.classList.toggle('is-active', ui.settingsOpen);
    el.searchBtn.classList.toggle('is-active', ui.searchOpen);
  }

  function getMiddleChromeHeight() {
    const splitterH = el.splitter?.offsetHeight || 14;
    const activeBarH = el.activeBar?.offsetHeight || 0;
    return splitterH + activeBarH;
  }

  function applySplitHeight(ratio) {
    const clamped = clamp(ratio, 0.12, 0.88);
    const midH = getMiddleChromeHeight();
    el.topPane.style.height = `calc((100% - ${midH}px) * ${clamped})`;
    const topPct = Math.round(clamped * 100);
    el.splitterMeta.textContent = `${topPct}% / ${100 - topPct}%`;
  }

  function commitSettingsPatch(patch, { renderSettings = false, immediate = false } = {}) {
    state.settings = mergeSettings({ ...state.settings, ...patch });
    applyRootCssVars();
    renderWorkspace();
    if (renderSettings && ui.settingsOpen) {
      renderSettingsBody();
    }
    if (saveSettingsTimer) clearTimeout(saveSettingsTimer);
    if (immediate) {
      bridge.saveSettings(patch).catch(() => {});
    } else {
      saveSettingsTimer = setTimeout(() => {
        bridge.saveSettings(patch).catch(() => {});
      }, 120);
    }
  }

  function getTabMetaEntry(tab) {
    const urlKey = normalizeUrlKey(tab.url);
    return state.tabMeta[urlKey] || state.tabMeta[`tab_${tab.id}`] || {};
  }

  function getPreviewEntry(tab) {
    const urlKey = normalizeUrlKey(tab.url);
    return state.previews[urlKey] || null;
  }

  function getGridClass(cols) {
    if (cols === 1) return 'lpd-grid lpd-grid-cols-1';
    if (cols === 3) return 'lpd-grid lpd-grid-cols-3';
    if (cols === 'auto') return 'lpd-grid lpd-grid-cols-auto';
    return 'lpd-grid lpd-grid-cols-2';
  }

  function isTabActive(tab, source = 'chrome') {
    if (tab?.active) return true;
    if (source === 'docked' && state.activeTabUrl) {
      const targetKey = normalizeUrlKey(state.activeTabUrl);
      if (targetKey && normalizeUrlKey(tab?.url) === targetKey) return true;
    }
    if (state.activeTabId != null && tab?.id === state.activeTabId) return true;
    return false;
  }

  function persistScrollPositions(immediate = false, overrides = null) {
    if (!bridge.saveScrollState) return;
    const payload = {
      windowId: state.windowId ?? options.windowId ?? null,
      topScrollTop: Math.round(
        overrides?.topScrollTop != null ? overrides.topScrollTop : (el.topScroll.scrollTop || 0)
      ),
      bottomScrollTop: Math.round(
        overrides?.bottomScrollTop != null ? overrides.bottomScrollTop : (el.bottomScroll.scrollTop || 0)
      )
    };
    if (saveScrollTimer) clearTimeout(saveScrollTimer);
    if (immediate) {
      bridge.saveScrollState(payload).catch(() => {});
    } else {
      saveScrollTimer = setTimeout(() => {
        bridge.saveScrollState(payload).catch(() => {});
      }, 150);
    }
  }

  function scrollItemIntoPane(paneEl, itemEl, { behavior = 'auto', forceCenter = false } = {}) {
    if (!paneEl || !itemEl) return { moved: false, targetTop: null, alreadyVisible: false };
    const paneRect = paneEl.getBoundingClientRect();
    const itemRect = itemEl.getBoundingClientRect();
    if (paneRect.height <= 0 || itemRect.height <= 0) {
      return { moved: false, targetTop: null, alreadyVisible: false };
    }

    const padding = 8;
    const isVisible =
      itemRect.top >= paneRect.top + padding &&
      itemRect.bottom <= paneRect.bottom - padding;
    if (isVisible && !forceCenter) {
      return { moved: false, targetTop: Math.round(paneEl.scrollTop || 0), alreadyVisible: true };
    }

    const maxScroll = Math.max(0, paneEl.scrollHeight - paneEl.clientHeight);
    if (maxScroll <= 0) {
      return { moved: false, targetTop: 0, alreadyVisible: true };
    }

    const delta = (itemRect.top - paneRect.top) - (paneRect.height * 0.35 - itemRect.height * 0.5);
    const nextTop = clamp(Math.round(paneEl.scrollTop + delta), 0, maxScroll);
    const effectiveBehavior = document.hidden ? 'auto' : behavior;
    if (typeof paneEl.scrollTo === 'function' && effectiveBehavior === 'smooth') {
      paneEl.scrollTo({ top: nextTop, behavior: 'smooth' });
    } else {
      paneEl.scrollTop = nextTop;
    }
    return { moved: true, targetTop: nextTop, alreadyVisible: false };
  }

  function locateActiveTabInPanes({ behavior = 'auto', forceCenter = false, persist = false, flash = false } = {}) {
    let located = false;
    let needsMoreAlign = false;
    const targetOverrides = {};

    for (const [key, paneEl] of [
      ['topScrollTop', el.topScroll],
      ['bottomScrollTop', el.bottomScroll]
    ]) {
      const target =
        paneEl.querySelector('.lpd-compact-tab.is-active, .lpd-expanded-tab.is-active') ||
        paneEl.querySelector('.lpd-collapsed-group.has-active, .lpd-expanded-group.has-active');
      if (target) {
        const res = scrollItemIntoPane(paneEl, target, { behavior, forceCenter });
        if (res.moved || res.alreadyVisible) {
          located = true;
          if (res.targetTop != null) targetOverrides[key] = res.targetTop;
          if (res.moved && !document.hidden && behavior === 'smooth') {
            needsMoreAlign = true;
          }
          if (flash) {
            target.classList.remove('is-locate-flash');
            void target.offsetWidth;
            target.classList.add('is-locate-flash');
            setTimeout(() => target.classList.remove('is-locate-flash'), 1200);
          }
        }
      }
    }

    if (persist && (targetOverrides.topScrollTop != null || targetOverrides.bottomScrollTop != null)) {
      persistScrollPositions(true, targetOverrides);
    }
    return { located, needsMoreAlign };
  }

  function getCommandShortcut(cmdName, fallback = '') {
    const found = (ui.commands || []).find((c) => c.name === cmdName);
    return found?.shortcut || fallback;
  }

  function renderActiveBar() {
    if (!el.activeBar) return;
    let activeTitle = state.activeTabTitle || '';
    let badgeText = ui.locateNotice || '';

    const activePinned = state.pinnedTabs.find((t) => isTabActive(t, 'chrome'));
    let matchedGroup = null;
    let matchedTab = activePinned || null;

    if (!matchedTab) {
      for (const cg of state.chromeGroups) {
        const t = (cg.tabs || []).find((item) => isTabActive(item, 'chrome'));
        if (t) {
          matchedTab = t;
          matchedGroup = { ...cg, source: 'chrome' };
          break;
        }
      }
    }
    if (!matchedTab) {
      for (const dg of state.dockedGroups) {
        const t = (dg.tabs || []).find((item) => isTabActive(item, 'docked'));
        if (t) {
          matchedTab = t;
          matchedGroup = { ...dg, source: 'docked' };
          break;
        }
      }
    }
    if (!matchedTab) {
      matchedTab = (state.ungroupedTabs || []).find((t) => isTabActive(t, 'chrome')) || null;
    }

    if (!activeTitle && matchedTab) {
      activeTitle = matchedTab.title || matchedTab.url || '';
    }
    if (!activeTitle && state.activeTabUrl) {
      activeTitle = formatDisplayUrl(state.activeTabUrl);
    }
    el.activeLabel.textContent = activeTitle || '目前分頁';

    if (!badgeText) {
      if (matchedGroup?.source === 'docked') {
        badgeText = '常駐左側';
      } else if (matchedGroup?.source === 'chrome') {
        badgeText = matchedGroup.collapsed ? '已收合群組' : (matchedGroup.title || '分頁群組');
      } else if (activePinned) {
        badgeText = '已釘選';
      } else if (state.activeTabId != null) {
        badgeText = '頂部一般分頁';
      }
    }

    if (badgeText) {
      el.activeBadge.textContent = badgeText;
      el.activeBadge.hidden = false;
    } else {
      el.activeBadge.hidden = true;
    }

    const prevKey = getCommandShortcut('prev-tab', 'Alt+Shift+↑');
    const nextKey = getCommandShortcut('next-tab', 'Alt+Shift+↓');
    const locateKey = getCommandShortcut('locate-active-tab', '');
    const groupOnly = Boolean(state.settings.cycleCurrentGroupOnly);
    if (el.cycleScopeBtn) {
      el.cycleScopeBtn.classList.toggle('is-active', groupOnly);
      el.cycleScopeBtn.setAttribute('aria-pressed', groupOnly ? 'true' : 'false');
      el.cycleScopeBtn.title = groupOnly
        ? '目前：只在目前群組內巡迴（點擊切換為跨群組巡迴）'
        : '目前：跨群組與所有分頁巡迴（點擊切換為只在目前群組內巡迴）';
    }
    const scopeHint = groupOnly ? '僅於目前群組內巡迴' : '不跳過已收合群組';
    if (el.prevTabBtn) el.prevTabBtn.title = `上一分頁（${scopeHint} · ${prevKey} / Alt+PgUp）`;
    if (el.nextTabBtn) el.nextTabBtn.title = `下一分頁（${scopeHint} · ${nextKey} / Alt+PgDn）`;
    if (el.locateBtn) {
      el.locateBtn.title = locateKey
        ? `快速定位至目前分頁（${locateKey}）`
        : '快速定位至目前分頁（點擊立即捲動對齊）';
    }
  }

  function triggerQuickLocate() {
    let res = locateActiveTabInPanes({
      behavior: 'smooth',
      forceCenter: true,
      persist: true,
      flash: true
    });

    if (!res.located && ui.searchQuery) {
      ui.searchQuery = '';
      if (el.searchInput) el.searchInput.value = '';
      renderWorkspace();
      res = locateActiveTabInPanes({
        behavior: 'smooth',
        forceCenter: true,
        persist: true,
        flash: true
      });
    }

    if (!res.located && state.settings.zoneMode === 'mirror' && ui.focusedGroupKey) {
      ui.focusedGroupKey = null;
      renderWorkspace();
      res = locateActiveTabInPanes({
        behavior: 'smooth',
        forceCenter: true,
        persist: true,
        flash: true
      });
    }

    if (res.located) {
      ui.locateNotice = '';
      ui.pendingLocate = res.needsMoreAlign
        ? { activeKey: getCurrentActiveKey(), expiresAt: Date.now() + 750 }
        : null;
    } else {
      ui.pendingLocate = null;
      ui.locateNotice = '目前分頁未在左側釘選群組';
      if (locateNoticeTimer) clearTimeout(locateNoticeTimer);
      locateNoticeTimer = setTimeout(() => {
        ui.locateNotice = '';
        renderActiveBar();
      }, 2400);
    }
    renderActiveBar();
  }

  function getCurrentActiveKey() {
    const activeUrlKey = normalizeUrlKey(state.activeTabUrl);
    return `${state.activeTabId ?? ''}|${activeUrlKey}|${state.settings.collapsedPosition}|${state.settings.zoneMode}`;
  }

  function renderTabIconHtml(tab, sizePx, accentHex, customIconOverride = '', activeOverride = false) {
    const meta = getTabMetaEntry(tab);
    const emoji = customIconOverride || tab.customIcon || meta.customIcon || '';
    const isActive = activeOverride || Boolean(tab.active);
    const styleClass =
      state.settings.iconStyle === 'ring'
        ? 'style-ring'
        : state.settings.iconStyle === 'rounded'
          ? 'style-rounded'
          : '';
    const fallbackUrl = createFallbackMonogramUrl(tab.title, tab.url, accentHex);
    const imgUrl = bridge.resolveFaviconUrl(tab.url, tab.favIconUrl, tab.title, accentHex);

    return `
      <span class="lpd-tab-icon-wrap ${styleClass}" style="--group-color:${accentHex};">
        ${
          emoji
            ? `<span class="lpd-tab-emoji" style="width:${sizePx}px;height:${sizePx}px;font-size:${Math.max(12, Math.round(sizePx * 0.9))}px;">${escapeHtml(emoji)}</span>`
            : `<img class="lpd-tab-favicon" src="${escapeHtml(imgUrl)}" data-fallback="${escapeHtml(fallbackUrl)}" alt="" style="width:${sizePx}px;height:${sizePx}px;" />`
        }
        ${isActive ? `<span class="lpd-active-dot" title="目前作用中"></span>` : ''}
      </span>
    `;
  }

  function renderCompactTabHtml(tab, group, accentHex) {
    const s = state.settings;
    const meta = getTabMetaEntry(tab);
    const fullTitle = meta.customTitle || tab.customTitle || tab.title || formatDisplayUrl(tab.url) || '分頁';
    const isIconOnly = !s.collapsedUnlimited && s.collapsedMaxChars === 0;
    const displayTitle = isIconOnly
      ? ''
      : truncateByChars(fullTitle, s.collapsedMaxChars, s.collapsedUnlimited, s.collapsedShowEllipsis);

    const iconPosClass = s.collapsedIconPosition === 'top' ? 'icon-top' : '';
    const lineClass = `lines-${s.collapsedTextLines}`;
    const ellipsisClass = s.collapsedShowEllipsis ? 'with-ellipsis' : '';
    const iconOnlyClass = isIconOnly && s.collapsedShowIcon ? 'icon-only' : '';
    const tabSource = group ? group.source : 'chrome';
    const groupIdAttr = group ? String(group.id) : '';
    const active = isTabActive(tab, tabSource);

    return `
      <div class="lpd-compact-tab ${iconPosClass} ${lineClass} ${ellipsisClass} ${iconOnlyClass} ${active ? 'is-active' : ''}"
           draggable="true"
           data-drag-kind="tab"
           data-tab-source="${tabSource}"
           data-tab-id="${escapeHtml(String(tab.id))}"
           data-group-id="${escapeHtml(groupIdAttr)}"
           data-tab-url="${escapeHtml(tab.url || '')}"
           data-action="activate-tab"
           title="${escapeHtml(fullTitle)}">
        ${s.collapsedShowIcon ? renderTabIconHtml(tab, s.collapsedIconSize, accentHex, '', active) : ''}
        ${!isIconOnly ? `<span class="lpd-compact-tab-title">${escapeHtml(displayTitle)}</span>` : ''}
        <div class="lpd-compact-tab-hover-tools">
          ${!group ? `<button type="button" class="lpd-mini-action" data-action="move-tab-zone" data-target-zone="expanded" title="移至展開預覽區">↗</button>` : ''}
          <button type="button" class="lpd-mini-action" data-action="edit-tab-meta" title="自訂圖標與名稱">✎</button>
          <button type="button" class="lpd-mini-action is-danger" data-action="close-tab" title="關閉或移除分頁">×</button>
        </div>
      </div>
    `;
  }

  function renderExpandedTabHtml(tab, group, accentHex) {
    const s = state.settings;
    const meta = getTabMetaEntry(tab);
    const preview = getPreviewEntry(tab);
    const fullTitle = meta.customTitle || tab.customTitle || tab.title || formatDisplayUrl(tab.url) || '分頁';
    const displayTitle = truncateByChars(fullTitle, s.expandedMaxChars, s.expandedUnlimited, s.showEllipsis);
    const titleLineClass = `lines-${s.expandedTitleLines}`;
    const displayUrl = formatDisplayUrl(tab.url);
    const excerpt = preview?.excerpt || preview?.description || '';
    const hasThumb = Boolean(preview?.thumbnail) && s.previewThumbnailMode !== 'none';
    const tabSource = group ? group.source : 'chrome';
    const groupIdAttr = group ? String(group.id) : '';
    const active = isTabActive(tab, tabSource);

    const statusChips = [];
    if (s.previewShowStatusBadges) {
      if (tab.audible) statusChips.push(`<span class="lpd-status-chip is-audible">🔊 音訊</span>`);
      if (tab.discarded) statusChips.push(`<span class="lpd-status-chip">💤 休眠</span>`);
      if (tab.pinned) statusChips.push(`<span class="lpd-status-chip">📌 釘選</span>`);
      if (tabSource === 'docked') statusChips.push(`<span class="lpd-status-chip">常駐左側</span>`);
      if (preview?.capturedAt) statusChips.push(`<span class="lpd-status-chip">${escapeHtml(formatRelativeTime(preview.capturedAt))}</span>`);
    }

    return `
      <article class="lpd-expanded-tab ${active ? 'is-active' : ''}"
               draggable="true"
               data-drag-kind="tab"
               data-tab-source="${tabSource}"
               data-tab-id="${escapeHtml(String(tab.id))}"
               data-group-id="${escapeHtml(groupIdAttr)}"
               data-tab-url="${escapeHtml(tab.url || '')}"
               data-action="activate-tab">
        ${hasThumb && s.previewThumbnailMode === 'banner' ? `<img class="lpd-thumb-banner" src="${escapeHtml(preview.thumbnail)}" alt="" />` : ''}
        <div class="lpd-expanded-tab-body">
          <div class="lpd-expanded-tab-main">
            <div class="lpd-expanded-tab-row1">
              ${s.expandedShowIcon ? renderTabIconHtml(tab, s.expandedIconSize, accentHex, '', active) : ''}
              <div class="lpd-expanded-tab-title ${titleLineClass}" title="${escapeHtml(fullTitle)}">${escapeHtml(displayTitle)}</div>
              <div class="lpd-expanded-actions">
                ${tabSource === 'chrome' && !active ? '' : (tabSource === 'chrome' ? `<button type="button" class="lpd-mini-action" data-action="capture-preview" title="更新內容預覽">↻</button>` : '')}
                ${!group ? `<button type="button" class="lpd-mini-action" data-action="move-tab-zone" data-target-zone="collapsed" title="縮小至摺疊區">↙</button>` : ''}
                <button type="button" class="lpd-mini-action" data-action="edit-tab-meta" title="自訂圖標與名稱">✎</button>
                <button type="button" class="lpd-mini-action is-danger" data-action="close-tab" title="關閉或移除">×</button>
              </div>
            </div>

            ${(s.previewShowDomain || statusChips.length > 0) ? `
              <div class="lpd-expanded-tab-row2">
                ${s.previewShowDomain && displayUrl ? `<span class="lpd-domain-text">${escapeHtml(displayUrl)}</span>` : ''}
                ${statusChips.join('')}
              </div>
            ` : ''}

            ${s.previewShowExcerpt ? (
              excerpt
                ? `<div class="lpd-excerpt lines-${s.previewExcerptLines}">${escapeHtml(excerpt)}</div>`
                : `<div class="lpd-excerpt-empty">切換至此分頁可自動擷取內容預覽</div>`
            ) : ''}
          </div>

          ${hasThumb && s.previewThumbnailMode === 'side' ? `<img class="lpd-thumb-side" src="${escapeHtml(preview.thumbnail)}" alt="" />` : ''}
        </div>
      </article>
    `;
  }

  function renderCollapsedPane(partition) {
    const s = state.settings;
    const totalCount = partition.collapsedPinnedTabs.length + partition.collapsedGroups.reduce((acc, g) => acc + g.tabs.length, 0);

    const headerHtml = `
      <div class="lpd-pane-title-wrap">
        <span class="lpd-pane-title">縮小摺疊區</span>
        <span class="lpd-count-badge">${totalCount}</span>
      </div>
      <div class="lpd-pane-controls">
        <button type="button" class="lpd-pill-btn ${s.collapsedColumns === 2 ? 'is-active' : ''}" data-action="cycle-collapsed-cols" title="切換單欄 / 雙欄並排（兩行顯示）">
          ${s.collapsedColumns === 'auto' ? '網格' : `${s.collapsedColumns}欄`}
        </button>
        <button type="button" class="lpd-pill-btn ${s.collapsedTextLines === 2 ? 'is-active' : ''}" data-action="toggle-collapsed-lines" title="切換每項 1 行或 2 行文字以顯示更多標題">
          ${s.collapsedTextLines}行
        </button>
        <button type="button" class="lpd-pill-btn" data-action="cycle-collapsed-chars" title="快速切換摺疊區顯示字數">
          ${s.collapsedUnlimited ? '滿寬' : (s.collapsedMaxChars === 0 ? '純圖標' : `${s.collapsedMaxChars}字`)}
        </button>
        <button type="button" class="lpd-pill-btn ${s.collapsedShowIcon ? 'is-active' : ''}" data-action="toggle-collapsed-icon" title="顯示或隱藏圖標">
          圖標
        </button>
      </div>
    `;

    const blocks = [];

    if (partition.collapsedPinnedTabs.length > 0) {
      blocks.push(`
        <div>
          <div class="lpd-sublabel">
            <span>釘選分頁</span>
            <span>${partition.collapsedPinnedTabs.length}</span>
          </div>
          <div class="${getGridClass(s.collapsedColumns)}">
            ${partition.collapsedPinnedTabs.map((t) => renderCompactTabHtml(t, null, '#2563EB')).join('')}
          </div>
        </div>
      `);
    }

    if (partition.collapsedGroups.length > 0) {
      const groupHtmls = partition.collapsedGroups.map((grp) => {
        const c = getGroupColorInfo(grp.color);
        const groupDisplayName = truncateByChars(grp.title, Math.max(8, s.collapsedMaxChars + 8), s.collapsedUnlimited, s.collapsedShowEllipsis);
        const hasActive = grp.tabs.some((t) => isTabActive(t, grp.source));
        const tabsHtml = s.collapsedShowGroupTabs
          ? `<div class="${getGridClass(s.collapsedColumns)}">${grp.tabs.map((t) => renderCompactTabHtml(t, grp, c.hex)).join('')}</div>`
          : '';

        return `
          <div class="lpd-collapsed-group ${s.collapsedShowEllipsis ? 'with-ellipsis' : ''} ${hasActive ? 'has-active' : ''}"
               style="--group-color:${c.hex};--group-bg:${c.lightBg};"
               draggable="true"
               data-drag-kind="group"
               data-group-source="${grp.source}"
               data-group-id="${escapeHtml(String(grp.id))}"
               data-group-key="${escapeHtml(grp.key)}">
            <div class="lpd-group-bar">
              <button type="button" class="lpd-group-title-btn" data-action="expand-group" data-group-source="${grp.source}" data-group-id="${escapeHtml(String(grp.id))}" data-group-key="${escapeHtml(grp.key)}" title="展開「${escapeHtml(grp.title)}」至預覽區">
                <span class="lpd-group-dot"></span>
                ${grp.customIcon ? `<span>${escapeHtml(grp.customIcon)}</span>` : ''}
                <span class="lpd-group-name">${escapeHtml(groupDisplayName)}</span>
                <span class="lpd-group-tag">${grp.tabs.length}</span>
              </button>
              <div class="lpd-group-actions">
                ${grp.source === 'chrome' ? `<button type="button" class="lpd-mini-action ${grp.pinned ? 'is-pinned' : ''}" data-action="toggle-pin-group" data-group-id="${grp.id}" data-pinned="${grp.pinned}" title="${grp.pinned ? '已釘選群組（點擊取消）' : '釘選此群組'}">📌</button>` : `<span class="lpd-group-tag" title="常駐於左側欄，不佔頂部分頁列">左側</span>`}
                <button type="button" class="lpd-mini-action" data-action="edit-group-meta" data-group-source="${grp.source}" data-group-id="${escapeHtml(String(grp.id))}" title="編輯群組圖標/顏色/名稱">✎</button>
                <button type="button" class="lpd-mini-action" data-action="expand-group" data-group-source="${grp.source}" data-group-id="${escapeHtml(String(grp.id))}" data-group-key="${escapeHtml(grp.key)}" title="展開至預覽區">▼</button>
              </div>
            </div>
            ${tabsHtml}
          </div>
        `;
      });
      blocks.push(`<div class="lpd-collapsed-group-stack">${groupHtmls.join('')}</div>`);
    }

    const bodyHtml = blocks.length > 0
      ? `<div style="display:flex;flex-direction:column;gap:8px;">${blocks.join('')}</div>`
      : `
        <div class="lpd-empty">
          <span>目前沒有縮小摺疊的分頁或群組</span>
          <span style="font-size:11px;">將群組摺疊或拖曳至此，即可縮小為緊湊雙欄圖塊</span>
        </div>
      `;

    return { headerHtml, bodyHtml };
  }

  function renderExpandedPane(partition) {
    const s = state.settings;
    const totalCount = partition.expandedPinnedTabs.length + partition.expandedGroups.reduce((acc, g) => acc + g.tabs.length, 0);

    const headerHtml = `
      <div class="lpd-pane-title-wrap">
        <span class="lpd-pane-title">展開預覽區</span>
        <span class="lpd-count-badge">${totalCount}</span>
      </div>
      <div class="lpd-pane-controls">
        <button type="button" class="lpd-pill-btn ${s.keepTopGroupsCollapsedWhenSidebarOpen ? 'is-active' : ''}" data-action="toggle-keep-top-collapsed" title="顯示左側欄時，保持上方釘選群組收合狀態">
          上方收合
        </button>
        <button type="button" class="lpd-pill-btn ${s.expandedColumns === 2 ? 'is-active' : ''}" data-action="toggle-expanded-cols" title="切換單欄或雙欄預覽卡片">
          ${s.expandedColumns}欄
        </button>
        <button type="button" class="lpd-pill-btn ${s.previewThumbnailMode !== 'none' ? 'is-active' : ''}" data-action="cycle-thumb-mode" title="切換網頁縮圖顯示模式">
          ${s.previewThumbnailMode === 'none' ? '無圖' : (s.previewThumbnailMode === 'banner' ? '大圖' : '縮圖')}
        </button>
        ${partition.expandedGroups.length > 0 ? `<button type="button" class="lpd-pill-btn" data-action="collapse-all-expanded" title="全部縮小至摺疊區">全收合</button>` : ''}
      </div>
    `;

    const blocks = [];

    if (partition.expandedPinnedTabs.length > 0) {
      blocks.push(`
        <div>
          <div class="lpd-sublabel">
            <span>展開的釘選分頁</span>
            <span>${partition.expandedPinnedTabs.length}</span>
          </div>
          <div class="${getGridClass(s.expandedColumns)}">
            ${partition.expandedPinnedTabs.map((t) => renderExpandedTabHtml(t, null, '#2563EB')).join('')}
          </div>
        </div>
      `);
    }

    if (partition.expandedGroups.length > 0) {
      const groupHtmls = partition.expandedGroups.map((grp) => {
        const c = getGroupColorInfo(grp.color);
        const hasActive = grp.tabs.some((t) => isTabActive(t, grp.source));
        return `
          <div class="lpd-expanded-group ${hasActive ? 'has-active' : ''}"
               style="--group-color:${c.hex};--group-bg:${c.lightBg};"
               draggable="true"
               data-drag-kind="group"
               data-group-source="${grp.source}"
               data-group-id="${escapeHtml(String(grp.id))}"
               data-group-key="${escapeHtml(grp.key)}">
            <div class="lpd-group-bar">
              <div class="lpd-group-title-btn" style="cursor:default;">
                <span class="lpd-group-dot"></span>
                ${grp.customIcon ? `<span>${escapeHtml(grp.customIcon)}</span>` : ''}
                <span class="lpd-group-name">${escapeHtml(grp.title)}</span>
                <span class="lpd-group-tag">${grp.tabs.length}</span>
              </div>
              <div class="lpd-group-actions">
                ${grp.source === 'chrome' ? `
                  <button type="button" class="lpd-mini-action ${grp.pinned ? 'is-pinned' : ''}" data-action="toggle-pin-group" data-group-id="${grp.id}" data-pinned="${grp.pinned}" title="釘選此群組">📌</button>
                  <button type="button" class="lpd-mini-action" data-action="dock-group-left" data-group-id="${grp.id}" title="移至左側常駐並關閉頂部重複分頁">📥</button>
                ` : `
                  <button type="button" class="lpd-mini-action" data-action="restore-docked-group" data-group-id="${escapeHtml(grp.id)}" title="在頂部分頁列開啟整個群組">↗</button>
                  <button type="button" class="lpd-mini-action is-danger" data-action="delete-docked-group" data-group-id="${escapeHtml(grp.id)}" title="刪除常駐群組">🗑</button>
                `}
                <button type="button" class="lpd-mini-action" data-action="add-tab-to-group" data-group-source="${grp.source}" data-group-id="${escapeHtml(String(grp.id))}" title="${grp.source === 'chrome' ? '在此群組開新分頁' : '將目前分頁加入此群組'}">+</button>
                <button type="button" class="lpd-mini-action" data-action="edit-group-meta" data-group-source="${grp.source}" data-group-id="${escapeHtml(String(grp.id))}" title="編輯群組圖標與名稱">✎</button>
                <button type="button" class="lpd-mini-action" data-action="collapse-group" data-group-source="${grp.source}" data-group-id="${escapeHtml(String(grp.id))}" title="縮小至摺疊區">▲</button>
              </div>
            </div>
            <div class="${getGridClass(s.expandedColumns)}">
              ${grp.tabs.length > 0
                ? grp.tabs.map((t) => renderExpandedTabHtml(t, grp, c.hex)).join('')
                : `<div class="lpd-empty" style="padding:10px;">群組內尚無分頁，點擊右上角 + 加入目前分頁</div>`
              }
            </div>
          </div>
        `;
      });
      blocks.push(`<div class="lpd-expanded-group-stack">${groupHtmls.join('')}</div>`);
    }

    const bodyHtml = blocks.length > 0
      ? `<div style="display:flex;flex-direction:column;gap:10px;">${blocks.join('')}</div>`
      : `
        <div class="lpd-empty">
          <span>點擊摺疊區中的群組或將分頁移至此區</span>
          <span style="font-size:11px;">即可展開識別完整網頁名稱、網址與內容預覽</span>
          <button type="button" class="lpd-pill-btn is-active" data-action="open-create-group">+ 建立左側釘選群組</button>
        </div>
      `;

    return { headerHtml, bodyHtml };
  }

  function renderWorkspace() {
    const s = state.settings;
    const prevTopScroll = el.topScroll.scrollTop;
    const prevBottomScroll = el.bottomScroll.scrollTop;

    // Update layout tip banner visibility BEFORE measuring pane heights or locating active tabs
    const showTip =
      mode === 'sidepanel' &&
      !s.layoutTipDismissed &&
      ui.sidePanelSide !== 'left';
    el.layoutTip.hidden = !showTip;

    const partition = partitionLeftItems({
      pinnedTabs: state.pinnedTabs,
      chromeGroups: state.chromeGroups,
      dockedGroups: state.dockedGroups,
      pinnedGroupMeta: state.pinnedGroupMeta,
      tabMeta: state.tabMeta,
      settings: s,
      focusedGroupKey: ui.focusedGroupKey,
      searchQuery: ui.searchQuery,
      leftSidebarVisible: state.leftSidebarVisible
    });

    const totalItems =
      state.pinnedTabs.length +
      state.chromeGroups.reduce((a, g) => a + g.tabs.length, 0) +
      state.dockedGroups.reduce((a, g) => a + g.tabs.length, 0);
    el.totalBadge.textContent = String(totalItems);
    renderActiveBar();

    const collapsedRendered = renderCollapsedPane(partition);
    const expandedRendered = renderExpandedPane(partition);

    if (s.collapsedPosition === 'top') {
      el.topHeader.innerHTML = collapsedRendered.headerHtml;
      el.topScroll.innerHTML = collapsedRendered.bodyHtml;
      el.topScroll.dataset.zoneRole = 'collapsed';

      el.bottomHeader.innerHTML = expandedRendered.headerHtml;
      el.bottomScroll.innerHTML = expandedRendered.bodyHtml;
      el.bottomScroll.dataset.zoneRole = 'expanded';
    } else {
      el.topHeader.innerHTML = expandedRendered.headerHtml;
      el.topScroll.innerHTML = expandedRendered.bodyHtml;
      el.topScroll.dataset.zoneRole = 'expanded';

      el.bottomHeader.innerHTML = collapsedRendered.headerHtml;
      el.bottomScroll.innerHTML = collapsedRendered.bodyHtml;
      el.bottomScroll.dataset.zoneRole = 'collapsed';
    }

    // Preserve scroll position synchronously across DOM updates (never reset to top!)
    if (ui.hasInitialData && !ui.restoredSessionScroll && state.scrollState) {
      el.topScroll.scrollTop = state.scrollState.topScrollTop || 0;
      el.bottomScroll.scrollTop = state.scrollState.bottomScrollTop || 0;
      ui.restoredSessionScroll = true;
    } else {
      el.topScroll.scrollTop = prevTopScroll;
      el.bottomScroll.scrollTop = prevBottomScroll;
    }

    // Auto-locate active tab when first loaded or when active tab changes
    if (ui.hasInitialData && !ui.searchQuery) {
      const nextActiveKey = getCurrentActiveKey();
      const activeChanged = nextActiveKey !== ui.lastActiveKey;
      const resumePending =
        Boolean(ui.pendingLocate) &&
        ui.pendingLocate.activeKey === nextActiveKey &&
        Date.now() < ui.pendingLocate.expiresAt;

      if (s.autoScrollToActiveTab && (activeChanged || resumePending)) {
        const hadPrev = ui.lastActiveKey !== null;
        ui.lastActiveKey = nextActiveKey;
        const alignBehavior = activeChanged && hadPrev && !document.hidden ? 'smooth' : 'auto';
        const res = locateActiveTabInPanes({
          behavior: alignBehavior,
          forceCenter: false,
          persist: true
        });
        if (!res.located) {
          requestAnimationFrame(() => {
            const retry = locateActiveTabInPanes({
              behavior: 'auto',
              forceCenter: false,
              persist: true
            });
            if (!retry.needsMoreAlign) ui.pendingLocate = null;
          });
        } else if (res.needsMoreAlign) {
          ui.pendingLocate = { activeKey: nextActiveKey, expiresAt: Date.now() + 750 };
        } else {
          ui.pendingLocate = null;
        }
      } else if (activeChanged) {
        ui.lastActiveKey = nextActiveKey;
        ui.pendingLocate = null;
      }
    }

    // Attach fallback handlers for images without inline onerror
    el.workspace.querySelectorAll('img.lpd-tab-favicon').forEach((img) => {
      img.addEventListener('error', () => {
        if (img.dataset.fallback && img.src !== img.dataset.fallback) {
          img.src = img.dataset.fallback;
        }
      }, { once: true });
    });
  }

  function renderSettingsBody() {
    const s = state.settings;
    el.settingsBody.innerHTML = `
      <div class="lpd-setting-section">
        <div class="lpd-setting-section-title">1. 上下分區與連動規則</div>
        <div class="lpd-setting-row">
          <span>上下分區配置</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.collapsedPosition === 'top' ? 'is-active' : ''}" data-set-key="collapsedPosition" data-set-val="top">上摺疊 / 下展開</button>
            <button type="button" class="lpd-seg-btn ${s.collapsedPosition === 'bottom' ? 'is-active' : ''}" data-set-key="collapsedPosition" data-set-val="bottom">上展開 / 下摺疊</button>
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>顯示左側欄時，保持上方釘選群組收合</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="keepTopGroupsCollapsedWhenSidebarOpen" ${s.keepTopGroupsCollapsedWhenSidebarOpen ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>切換分頁／開啟面板時自動定位目前分頁</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="autoScrollToActiveTab" ${s.autoScrollToActiveTab ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>分群顯示模式</span>
          <select class="lpd-select" data-select-key="zoneMode">
            <option value="synced" ${s.zoneMode === 'synced' ? 'selected' : ''}>同步摺疊狀態（推薦）</option>
            <option value="mirror" ${s.zoneMode === 'mirror' ? 'selected' : ''}>摺疊區總覽 + 展開區聚焦</option>
            <option value="manual" ${s.zoneMode === 'manual' ? 'selected' : ''}>完全手動拖放分區</option>
          </select>
        </div>
        <div class="lpd-setting-row">
          <span>單一展開手風琴（展開一群組時自動摺疊其他）</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="accordionExpand" ${s.accordionExpand ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>自動顯示所有 Chrome 分頁群組</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="includeAllTabGroups" ${s.includeAllTabGroups ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
      </div>

      <div class="lpd-setting-section">
        <div class="lpd-setting-section-title">2. 兩行顯示與欄數排版</div>
        <div class="lpd-setting-row">
          <span>摺疊區排列欄數</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.collapsedColumns === 1 ? 'is-active' : ''}" data-set-key="collapsedColumns" data-set-val="1" data-set-type="num">1欄</button>
            <button type="button" class="lpd-seg-btn ${s.collapsedColumns === 2 ? 'is-active' : ''}" data-set-key="collapsedColumns" data-set-val="2" data-set-type="num">2欄(兩行)</button>
            <button type="button" class="lpd-seg-btn ${s.collapsedColumns === 3 ? 'is-active' : ''}" data-set-key="collapsedColumns" data-set-val="3" data-set-type="num">3欄</button>
            <button type="button" class="lpd-seg-btn ${s.collapsedColumns === 'auto' ? 'is-active' : ''}" data-set-key="collapsedColumns" data-set-val="auto">圖磚</button>
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>摺疊區每項文字行數</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.collapsedTextLines === 1 ? 'is-active' : ''}" data-set-key="collapsedTextLines" data-set-val="1" data-set-type="num">1 行</button>
            <button type="button" class="lpd-seg-btn ${s.collapsedTextLines === 2 ? 'is-active' : ''}" data-set-key="collapsedTextLines" data-set-val="2" data-set-type="num">2 行</button>
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>摺疊群組內直接顯示分頁項目</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="collapsedShowGroupTabs" ${s.collapsedShowGroupTabs ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>展開區排列欄數</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.expandedColumns === 1 ? 'is-active' : ''}" data-set-key="expandedColumns" data-set-val="1" data-set-type="num">1欄雙行卡</button>
            <button type="button" class="lpd-seg-btn ${s.expandedColumns === 2 ? 'is-active' : ''}" data-set-key="expandedColumns" data-set-val="2" data-set-type="num">2欄並排</button>
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>展開區標題行數</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.expandedTitleLines === 1 ? 'is-active' : ''}" data-set-key="expandedTitleLines" data-set-val="1" data-set-type="num">1 行</button>
            <button type="button" class="lpd-seg-btn ${s.expandedTitleLines === 2 ? 'is-active' : ''}" data-set-key="expandedTitleLines" data-set-val="2" data-set-type="num">2 行</button>
            <button type="button" class="lpd-seg-btn ${s.expandedTitleLines === 0 ? 'is-active' : ''}" data-set-key="expandedTitleLines" data-set-val="0" data-set-type="num">完整</button>
          </div>
        </div>
      </div>

      <div class="lpd-setting-section">
        <div class="lpd-setting-section-title">3. 分頁名稱字數與圖標設定</div>
        <div class="lpd-setting-row is-col">
          <div class="lpd-setting-label-row">
            <span>摺疊區分頁名稱字數（0 = 純圖標）</span>
            <label style="display:flex;align-items:center;gap:4px;font-size:11px;">
              <input type="checkbox" data-check-key="collapsedUnlimited" ${s.collapsedUnlimited ? 'checked' : ''} /> 填滿空間
            </label>
          </div>
          <div class="lpd-range-wrap">
            <input type="range" min="0" max="40" value="${s.collapsedMaxChars}" data-range-key="collapsedMaxChars" />
            <input type="number" min="0" max="60" value="${s.collapsedMaxChars}" class="lpd-num-input" data-num-key="collapsedMaxChars" />
          </div>
        </div>
        <div class="lpd-setting-row is-col">
          <div class="lpd-setting-label-row">
            <span>展開區分頁名稱字數</span>
            <label style="display:flex;align-items:center;gap:4px;font-size:11px;">
              <input type="checkbox" data-check-key="expandedUnlimited" ${s.expandedUnlimited ? 'checked' : ''} /> 完整
            </label>
          </div>
          <div class="lpd-range-wrap">
            <input type="range" min="8" max="120" value="${s.expandedMaxChars}" data-range-key="expandedMaxChars" />
            <input type="number" min="4" max="200" value="${s.expandedMaxChars}" class="lpd-num-input" data-num-key="expandedMaxChars" />
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>摺疊區截斷時顯示省略號 (…)</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="collapsedShowEllipsis" ${s.collapsedShowEllipsis ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>展開區截斷時顯示省略號 (…)</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="showEllipsis" ${s.showEllipsis ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>顯示圖標（摺疊區 / 展開區）</span>
          <div style="display:flex;align-items:center;gap:10px;">
            <label style="display:flex;align-items:center;gap:4px;font-size:11.5px;"><input type="checkbox" data-check-key="collapsedShowIcon" ${s.collapsedShowIcon ? 'checked' : ''} /> 摺疊</label>
            <label style="display:flex;align-items:center;gap:4px;font-size:11.5px;"><input type="checkbox" data-check-key="expandedShowIcon" ${s.expandedShowIcon ? 'checked' : ''} /> 展開</label>
          </div>
        </div>
        <div class="lpd-setting-row is-col">
          <div class="lpd-setting-label-row"><span>摺疊區圖標大小 (px)</span><span data-val-for="collapsedIconSize">${s.collapsedIconSize}px</span></div>
          <div class="lpd-range-wrap">
            <input type="range" min="12" max="28" value="${s.collapsedIconSize}" data-range-key="collapsedIconSize" />
          </div>
        </div>
        <div class="lpd-setting-row is-col">
          <div class="lpd-setting-label-row"><span>展開區圖標大小 (px)</span><span data-val-for="expandedIconSize">${s.expandedIconSize}px</span></div>
          <div class="lpd-range-wrap">
            <input type="range" min="14" max="32" value="${s.expandedIconSize}" data-range-key="expandedIconSize" />
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>圖標風格</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.iconStyle === 'original' ? 'is-active' : ''}" data-set-key="iconStyle" data-set-val="original">原圖</button>
            <button type="button" class="lpd-seg-btn ${s.iconStyle === 'rounded' ? 'is-active' : ''}" data-set-key="iconStyle" data-set-val="rounded">底框</button>
            <button type="button" class="lpd-seg-btn ${s.iconStyle === 'ring' ? 'is-active' : ''}" data-set-key="iconStyle" data-set-val="ring">色環</button>
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>摺疊區圖標位置</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.collapsedIconPosition === 'left' ? 'is-active' : ''}" data-set-key="collapsedIconPosition" data-set-val="left">左圖右文</button>
            <button type="button" class="lpd-seg-btn ${s.collapsedIconPosition === 'top' ? 'is-active' : ''}" data-set-key="collapsedIconPosition" data-set-val="top">上圖下文</button>
          </div>
        </div>
      </div>

      <div class="lpd-setting-section">
        <div class="lpd-setting-section-title">4. 展開區內容預覽與左側抽屜</div>
        <div class="lpd-setting-row">
          <span>顯示網域與路徑</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="previewShowDomain" ${s.previewShowDomain ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>顯示網頁內文摘要</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="previewShowExcerpt" ${s.previewShowExcerpt ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>網頁畫面縮圖預覽</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.previewThumbnailMode === 'none' ? 'is-active' : ''}" data-set-key="previewThumbnailMode" data-set-val="none">關閉</button>
            <button type="button" class="lpd-seg-btn ${s.previewThumbnailMode === 'side' ? 'is-active' : ''}" data-set-key="previewThumbnailMode" data-set-val="side">側邊小圖</button>
            <button type="button" class="lpd-seg-btn ${s.previewThumbnailMode === 'banner' ? 'is-active' : ''}" data-set-key="previewThumbnailMode" data-set-val="banner">橫幅預覽</button>
          </div>
        </div>
        <div class="lpd-setting-row">
          <span>摺疊區滑鼠懸停彈出預覽</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="hoverPreviewInCollapsed" ${s.hoverPreviewInCollapsed ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>開啟網頁左側內嵌停駐欄</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="inPageDrawerEnabled" ${s.inPageDrawerEnabled ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        ${s.inPageDrawerEnabled ? `
          <div class="lpd-setting-row is-col">
            <div class="lpd-setting-label-row"><span>內嵌左側欄寬度</span><span data-val-for="inPageDrawerWidth">${s.inPageDrawerWidth}px</span></div>
            <div class="lpd-range-wrap">
              <input type="range" min="250" max="460" value="${s.inPageDrawerWidth}" data-range-key="inPageDrawerWidth" />
            </div>
          </div>
          <div class="lpd-setting-row">
            <span>停駐時自動內縮網頁內容（不遮擋）</span>
            <label class="lpd-switch"><input type="checkbox" data-check-key="inPageDrawerPushPage" ${s.inPageDrawerPushPage ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
          </div>
        ` : ''}
        <div class="lpd-setting-row">
          <span>外觀主題</span>
          <div class="lpd-segmented">
            <button type="button" class="lpd-seg-btn ${s.theme === 'auto' ? 'is-active' : ''}" data-set-key="theme" data-set-val="auto">系統</button>
            <button type="button" class="lpd-seg-btn ${s.theme === 'light' ? 'is-active' : ''}" data-set-key="theme" data-set-val="light">淺色</button>
            <button type="button" class="lpd-seg-btn ${s.theme === 'dark' ? 'is-active' : ''}" data-set-key="theme" data-set-val="dark">深色</button>
          </div>
        </div>
      </div>

      <div class="lpd-setting-section">
        <div class="lpd-setting-section-title">5. 上一／下一分頁快捷鍵（收合群組不跳過）</div>
        <div class="lpd-setting-row">
          <span>啟用網頁／面板內快捷鍵循環收合群組</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="cycleCollapsedGroupsShortcuts" ${s.cycleCollapsedGroupsShortcuts ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>只在目前群組內巡迴（不跨其他群組）</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="cycleCurrentGroupOnly" ${s.cycleCurrentGroupOnly ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row">
          <span>僅於釘選分頁與群組內循環（略過一般分頁）</span>
          <label class="lpd-switch"><input type="checkbox" data-check-key="cyclePinnedOnly" ${s.cyclePinnedOnly ? 'checked' : ''} /><span class="lpd-switch-track"></span></label>
        </div>
        <div class="lpd-setting-row is-col">
          <div class="lpd-setting-label-row">
            <span>切入群組自動展開上方群組（秒後自動收合）</span>
            <span data-val-for="cycleTempExpandSeconds">${s.cycleTempExpandSeconds} 秒</span>
          </div>
          <div class="lpd-range-wrap">
            <input type="range" min="0" max="30" value="${s.cycleTempExpandSeconds}" data-range-key="cycleTempExpandSeconds" />
            <input type="number" min="0" max="60" value="${s.cycleTempExpandSeconds}" class="lpd-num-input" data-num-key="cycleTempExpandSeconds" />
          </div>
        </div>
        <div class="lpd-shortcut-list">
          <div class="lpd-shortcut-item">
            <span>上一分頁（不跳過已收合群組）</span>
            <span class="lpd-kbd">${escapeHtml(getCommandShortcut('prev-tab', 'Alt+Shift+↑'))} / Alt+PgUp</span>
          </div>
          <div class="lpd-shortcut-item">
            <span>下一分頁（不跳過已收合群組）</span>
            <span class="lpd-kbd">${escapeHtml(getCommandShortcut('next-tab', 'Alt+Shift+↓'))} / Alt+PgDn</span>
          </div>
          <div class="lpd-shortcut-item">
            <span>快速定位目前分頁</span>
            <span class="lpd-kbd">${escapeHtml(getCommandShortcut('locate-active-tab', '點擊「定位目前分頁」'))}</span>
          </div>
        </div>
        <div class="lpd-shortcut-note">
          使用上一／下一分頁快捷鍵（或上方 <code>◀ / ▶</code>）切入收合群組時，會自動展開上方該群組方便檢視與接續以原生 <code>Ctrl+Tab</code> 切換，預設 <strong>10 秒</strong>無操作後自動收合。若搭配羅技滑鼠／鍵盤，建議設為 <code>Alt+Shift+↑ / ↓</code> 或點擊下方自訂快捷鍵。
        </div>
        ${bridge.openShortcutsPage ? `
          <div class="lpd-setting-row">
            <span>於 Chrome 設定自訂全域快捷鍵</span>
            <button type="button" class="lpd-pill-btn is-active" data-action="open-shortcuts">自訂快捷鍵</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function openModal(modalConfig) {
    ui.modal = modalConfig;
    renderModal();
  }

  function closeModal() {
    ui.modal = null;
    el.modalBackdrop.hidden = true;
    el.modalBackdrop.innerHTML = '';
  }

  function renderModal() {
    if (!ui.modal) {
      el.modalBackdrop.hidden = true;
      return;
    }

    if (ui.modal.type === 'editGroup') {
      const { group } = ui.modal;
      el.modalBackdrop.innerHTML = `
        <div class="lpd-modal" role="dialog" aria-modal="true">
          <div class="lpd-modal-header">
            <span>編輯群組圖標與名稱</span>
            <button type="button" class="lpd-mini-action" data-action="close-modal">${SVG_ICONS.close}</button>
          </div>
          <div class="lpd-modal-body">
            <label class="lpd-field">
              <span>群組名稱</span>
              <input type="text" class="lpd-input" data-modal-field="title" value="${escapeHtml(ui.modal.title)}" placeholder="輸入群組名稱" />
            </label>
            <div class="lpd-field">
              <span>自訂圖標（留空則顯示色點）</span>
              <input type="text" class="lpd-input" data-modal-field="customIcon" value="${escapeHtml(ui.modal.customIcon)}" placeholder="輸入任意 Emoji 或符號" maxlength="4" />
              <div class="lpd-emoji-grid">
                ${EMOJI_ICON_PRESETS.map((em) => `
                  <button type="button" class="lpd-emoji-btn ${ui.modal.customIcon === em ? 'is-active' : ''}" data-pick-emoji="${escapeHtml(em)}">${em || '無'}</button>
                `).join('')}
              </div>
            </div>
            <div class="lpd-field">
              <span>群組顏色</span>
              <div class="lpd-color-row">
                ${Object.entries(TAB_GROUP_COLORS).map(([name, info]) => `
                  <button type="button" class="lpd-color-swatch ${ui.modal.color === name ? 'is-active' : ''}" data-pick-color="${name}" style="background:${info.hex};" title="${info.label}"></button>
                `).join('')}
              </div>
            </div>
          </div>
          <div class="lpd-modal-footer">
            <button type="button" class="lpd-btn-secondary" data-action="close-modal">取消</button>
            <button type="button" class="lpd-btn-primary" data-action="save-edit-group" data-group-source="${group.source}" data-group-id="${escapeHtml(String(group.id))}">儲存</button>
          </div>
        </div>
      `;
    } else if (ui.modal.type === 'editTab') {
      const { tab } = ui.modal;
      el.modalBackdrop.innerHTML = `
        <div class="lpd-modal" role="dialog" aria-modal="true">
          <div class="lpd-modal-header">
            <span>自訂分頁圖標與別名</span>
            <button type="button" class="lpd-mini-action" data-action="close-modal">${SVG_ICONS.close}</button>
          </div>
          <div class="lpd-modal-body">
            <label class="lpd-field">
              <span>自訂顯示名稱（留空使用原網頁標題）</span>
              <input type="text" class="lpd-input" data-modal-field="customTitle" value="${escapeHtml(ui.modal.customTitle)}" placeholder="${escapeHtml(tab.title || '')}" />
            </label>
            <div class="lpd-field">
              <span>覆寫圖標（留空使用網站 Favicon）</span>
              <input type="text" class="lpd-input" data-modal-field="customIcon" value="${escapeHtml(ui.modal.customIcon)}" placeholder="輸入任意 Emoji 或符號" maxlength="4" />
              <div class="lpd-emoji-grid">
                ${EMOJI_ICON_PRESETS.map((em) => `
                  <button type="button" class="lpd-emoji-btn ${ui.modal.customIcon === em ? 'is-active' : ''}" data-pick-emoji="${escapeHtml(em)}">${em || '預設'}</button>
                `).join('')}
              </div>
            </div>
          </div>
          <div class="lpd-modal-footer">
            <button type="button" class="lpd-btn-secondary" data-action="close-modal">取消</button>
            <button type="button" class="lpd-btn-primary" data-action="save-edit-tab">儲存</button>
          </div>
        </div>
      `;
    } else if (ui.modal.type === 'createGroup') {
      const candidates = state.ungroupedTabs || [];
      el.modalBackdrop.innerHTML = `
        <div class="lpd-modal" role="dialog" aria-modal="true">
          <div class="lpd-modal-header">
            <span>建立左側釘選群組</span>
            <button type="button" class="lpd-mini-action" data-action="close-modal">${SVG_ICONS.close}</button>
          </div>
          <div class="lpd-modal-body">
            <label class="lpd-field">
              <span>群組名稱</span>
              <input type="text" class="lpd-input" data-modal-field="title" value="${escapeHtml(ui.modal.title)}" placeholder="例如：工作常用 / 參考資料" />
            </label>
            <div class="lpd-field">
              <span>圖標與顏色</span>
              <div class="lpd-color-row">
                ${Object.entries(TAB_GROUP_COLORS).map(([name, info]) => `
                  <button type="button" class="lpd-color-swatch ${ui.modal.color === name ? 'is-active' : ''}" data-pick-color="${name}" style="background:${info.hex};" title="${info.label}"></button>
                `).join('')}
              </div>
              <div class="lpd-emoji-grid" style="margin-top:4px;">
                ${EMOJI_ICON_PRESETS.slice(0, 8).map((em) => `
                  <button type="button" class="lpd-emoji-btn ${ui.modal.customIcon === em ? 'is-active' : ''}" data-pick-emoji="${escapeHtml(em)}">${em || '無'}</button>
                `).join('')}
              </div>
            </div>
            <div class="lpd-field">
              <span>收納方式</span>
              <select class="lpd-select" data-modal-field="mode">
                <option value="dockedKeep" ${ui.modal.mode === 'dockedKeep' ? 'selected' : ''}>常駐左側（保留頂部分頁供瀏覽）</option>
                <option value="dockedClean" ${ui.modal.mode === 'dockedClean' ? 'selected' : ''}>常駐左側並關閉頂部重複分頁（保持頂部清爽）</option>
                <option value="chromeGroup" ${ui.modal.mode === 'chromeGroup' ? 'selected' : ''}>建立 Chrome 原生分頁群組並釘選至左側</option>
              </select>
            </div>
            <div class="lpd-field">
              <span>從頂部分頁選取加入（${candidates.length} 個可用）</span>
              <div class="lpd-modal-list">
                ${candidates.length === 0 ? `<div style="padding:8px;color:var(--text-muted);font-size:11.5px;">目前沒有未分組的頂部分頁，將建立空白釘選群組</div>` : candidates.map((t) => `
                  <label class="lpd-check-item">
                    <input type="checkbox" data-pick-tab-id="${t.id}" ${t.active ? 'checked' : ''} />
                    <span>${escapeHtml(t.title || t.url || '分頁')}</span>
                  </label>
                `).join('')}
              </div>
            </div>
          </div>
          <div class="lpd-modal-footer">
            <button type="button" class="lpd-btn-secondary" data-action="close-modal">取消</button>
            <button type="button" class="lpd-btn-primary" data-action="confirm-create-group">建立群組</button>
          </div>
        </div>
      `;
    }

    el.modalBackdrop.hidden = false;
  }

  // Hover popover logic for Collapsed Zone
  function hideHoverPopover() {
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    el.hoverPopover.hidden = true;
    el.hoverPopover.innerHTML = '';
  }

  function showHoverPopoverForTab(cardEl) {
    if (!state.settings.hoverPreviewInCollapsed) return;
    const tabId = cardEl.dataset.tabId;
    const tabUrl = cardEl.dataset.tabUrl;
    const allTabs = [
      ...state.pinnedTabs,
      ...state.chromeGroups.flatMap((g) => g.tabs || []),
      ...state.dockedGroups.flatMap((g) => g.tabs || [])
    ];
    const tab = allTabs.find((t) => String(t.id) === String(tabId)) || { id: tabId, url: tabUrl, title: cardEl.title };
    const meta = getTabMetaEntry(tab);
    const preview = getPreviewEntry(tab);
    const fullTitle = meta.customTitle || tab.customTitle || tab.title || tabUrl || '分頁';
    const excerpt = preview?.excerpt || preview?.description || '';

    el.hoverPopover.innerHTML = `
      ${preview?.thumbnail ? `<img class="lpd-hover-popover-thumb" src="${escapeHtml(preview.thumbnail)}" alt="" />` : ''}
      <div class="lpd-hover-popover-title">${escapeHtml(fullTitle)}</div>
      <div class="lpd-hover-popover-url">${escapeHtml(formatDisplayUrl(tab.url || tabUrl))}</div>
      ${excerpt ? `<div class="lpd-hover-popover-excerpt">${escapeHtml(excerpt)}</div>` : ''}
    `;

    const rect = cardEl.getBoundingClientRect();
    const rootRect = el.root.getBoundingClientRect();
    const popW = 248;
    let left = Math.min(rootRect.right - popW - 8, Math.max(rootRect.left + 8, rect.left));
    let top = rect.bottom + 6;
    if (top + 170 > window.innerHeight) {
      top = Math.max(8, rect.top - 170);
    }
    el.hoverPopover.style.left = `${left}px`;
    el.hoverPopover.style.top = `${top}px`;
    el.hoverPopover.hidden = false;
  }

  // Event listeners
  el.splitter.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    isDraggingSplitter = true;
    el.splitter.classList.add('is-dragging');
    el.splitter.setPointerCapture?.(e.pointerId);
  });

  el.splitter.addEventListener('pointermove', (e) => {
    if (!isDraggingSplitter) return;
    const rect = el.workspace.getBoundingClientRect();
    const midH = getMiddleChromeHeight();
    const splitterH = el.splitter?.offsetHeight || 14;
    const usableHeight = Math.max(160, rect.height - midH);
    const offset = clamp(e.clientY - rect.top - splitterH / 2, 74, usableHeight - 74);
    const ratio = clamp(offset / usableHeight, 0.12, 0.88);
    state.settings.splitRatio = ratio;
    applySplitHeight(ratio);
  });

  const endSplitterDrag = (e) => {
    if (!isDraggingSplitter) return;
    isDraggingSplitter = false;
    el.splitter.classList.remove('is-dragging');
    try { el.splitter.releasePointerCapture?.(e.pointerId); } catch {}
    bridge.saveSettings({ splitRatio: state.settings.splitRatio }).catch(() => {});
  };
  el.splitter.addEventListener('pointerup', endSplitterDrag);
  el.splitter.addEventListener('pointercancel', endSplitterDrag);
  el.splitter.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return;
    commitSettingsPatch({ splitRatio: 0.5 }, { immediate: true });
  });
  el.splitter.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      commitSettingsPatch({ splitRatio: clamp(state.settings.splitRatio - 0.04, 0.12, 0.88) }, { immediate: true });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      commitSettingsPatch({ splitRatio: clamp(state.settings.splitRatio + 0.04, 0.12, 0.88) }, { immediate: true });
    }
  });

  // Search input
  el.searchInput.addEventListener('input', (e) => {
    ui.searchQuery = e.target.value;
    renderWorkspace();
  });

  // Hover popover delegation inside workspace
  el.workspace.addEventListener('mouseover', (e) => {
    const compactCard = e.target.closest('.lpd-compact-tab');
    if (!compactCard) return;
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => showHoverPopoverForTab(compactCard), 320);
  });

  el.workspace.addEventListener('mouseout', (e) => {
    const compactCard = e.target.closest('.lpd-compact-tab');
    if (compactCard && !compactCard.contains(e.relatedTarget)) {
      hideHoverPopover();
    }
  });

  // Drag & Drop between panes and reordering within groups
  el.workspace.addEventListener('dragstart', (e) => {
    hideHoverPopover();
    const tabEl = e.target.closest('[data-drag-kind="tab"]');
    const grpEl = e.target.closest('[data-drag-kind="group"]');
    const target = tabEl || grpEl;
    if (!target) return;

    target.classList.add('is-dragging-item');
    if (tabEl) {
      ui.dragPayload = {
        kind: 'tab',
        source: tabEl.dataset.tabSource,
        tabId: tabEl.dataset.tabId,
        groupId: tabEl.dataset.groupId,
        url: tabEl.dataset.tabUrl
      };
    } else {
      ui.dragPayload = {
        kind: 'group',
        source: grpEl.dataset.groupSource,
        groupId: grpEl.dataset.groupId,
        groupKey: grpEl.dataset.groupKey
      };
    }
    e.dataTransfer?.setData('text/plain', JSON.stringify(ui.dragPayload));
  });

  el.workspace.addEventListener('dragend', () => {
    ui.dragPayload = null;
    el.workspace.querySelectorAll('.is-dragging-item').forEach((n) => n.classList.remove('is-dragging-item'));
    el.workspace.querySelectorAll('.is-drop-target').forEach((n) => n.classList.remove('is-drop-target'));
  });

  el.workspace.addEventListener('dragover', (e) => {
    if (!ui.dragPayload) return;
    const dropPane = e.target.closest('[data-drop-pane]');
    if (!dropPane) return;
    e.preventDefault();
    el.workspace.querySelectorAll('.is-drop-target').forEach((n) => {
      if (n !== dropPane) n.classList.remove('is-drop-target');
    });
    dropPane.classList.add('is-drop-target');
  });

  el.workspace.addEventListener('drop', async (e) => {
    e.preventDefault();
    const payload = ui.dragPayload;
    ui.dragPayload = null;
    el.workspace.querySelectorAll('.is-drop-target').forEach((n) => n.classList.remove('is-drop-target'));
    if (!payload) return;

    // 1. Check if dropped on another tab in same group for reordering
    const targetTabEl = e.target.closest('[data-drag-kind="tab"]');
    if (payload.kind === 'tab' && targetTabEl && targetTabEl.dataset.tabId !== payload.tabId && targetTabEl.dataset.groupId && targetTabEl.dataset.groupId === payload.groupId) {
      const grpId = payload.source === 'chrome' ? Number(payload.groupId) : payload.groupId;
      if (payload.source === 'chrome') {
        const chromeGrp = state.chromeGroups.find((g) => g.id === grpId);
        const targetTab = chromeGrp?.tabs?.find((t) => String(t.id) === targetTabEl.dataset.tabId);
        if (targetTab && typeof targetTab.index === 'number') {
          await bridge.moveTabInGroup(Number(payload.tabId), targetTab.index);
        }
      } else {
        const dockedGrp = state.dockedGroups.find((g) => g.id === grpId);
        const toIndex = dockedGrp?.tabs?.findIndex((t) => t.id === targetTabEl.dataset.tabId) ?? -1;
        if (toIndex >= 0) {
          await bridge.reorderDockedTab(grpId, payload.tabId, toIndex);
        }
      }
      await refreshState();
      return;
    }

    // 2. Otherwise handle drop onto Collapsed vs Expanded pane
    const dropPane = e.target.closest('[data-drop-pane]');
    const targetZone = dropPane?.dataset.zoneRole;
    if (!targetZone) return;

    if (payload.kind === 'group') {
      if (state.settings.zoneMode === 'mirror' && targetZone === 'expanded') {
        ui.focusedGroupKey = payload.groupKey;
        renderWorkspace();
      } else {
        const gid = payload.source === 'chrome' ? Number(payload.groupId) : payload.groupId;
        await bridge.toggleGroupZone(payload.source, gid, targetZone);
        await refreshState();
      }
    } else if (payload.kind === 'tab' && !payload.groupId) {
      await bridge.setTabZone(Number(payload.tabId), payload.url, targetZone);
      await refreshState();
    }
  });

  // Unified click handler across rootEl
  el.root.addEventListener('click', async (e) => {
    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      hideHoverPopover();

      if (action === 'locate-active' || action === 'locate-active-preview') {
        triggerQuickLocate();
        return;
      }

      if (action === 'toggle-cycle-current-group') {
        commitSettingsPatch(
          { cycleCurrentGroupOnly: !state.settings.cycleCurrentGroupOnly },
          { renderSettings: true, immediate: true }
        );
        return;
      }

      if (action === 'prev-tab') {
        await bridge.cycleTab?.(-1, 'button', state.windowId ?? options.windowId ?? null);
        return;
      }

      if (action === 'next-tab') {
        await bridge.cycleTab?.(1, 'button', state.windowId ?? options.windowId ?? null);
        return;
      }

      if (action === 'open-shortcuts') {
        await bridge.openShortcutsPage?.();
        return;
      }

      if (action === 'toggle-search') {
        ui.searchOpen = !ui.searchOpen;
        el.searchWrap.hidden = !ui.searchOpen;
        applyRootCssVars();
        if (ui.searchOpen) el.searchInput.focus();
        else {
          ui.searchQuery = '';
          el.searchInput.value = '';
          renderWorkspace();
        }
        return;
      }

      if (action === 'clear-search') {
        ui.searchQuery = '';
        el.searchInput.value = '';
        renderWorkspace();
        el.searchInput.focus();
        return;
      }

      if (action === 'swap-panes') {
        const nextPos = state.settings.collapsedPosition === 'top' ? 'bottom' : 'top';
        commitSettingsPatch({ collapsedPosition: nextPos }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'toggle-drawer') {
        commitSettingsPatch({ inPageDrawerEnabled: !state.settings.inPageDrawerEnabled }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'toggle-settings') {
        ui.settingsOpen = !ui.settingsOpen;
        el.settingsDrawer.hidden = !ui.settingsOpen;
        applyRootCssVars();
        if (ui.settingsOpen) renderSettingsBody();
        return;
      }

      if (action === 'open-options') {
        bridge.openOptionsPage?.();
        return;
      }

      if (action === 'open-appearance') {
        bridge.openChromeAppearance?.();
        return;
      }

      if (action === 'enable-drawer-from-tip') {
        commitSettingsPatch({ inPageDrawerEnabled: true, layoutTipDismissed: true }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'dismiss-tip') {
        commitSettingsPatch({ layoutTipDismissed: true }, { immediate: true });
        return;
      }

      if (action === 'snap-top') {
        commitSettingsPatch({ splitRatio: 0.18 }, { immediate: true });
        return;
      }
      if (action === 'snap-mid') {
        commitSettingsPatch({ splitRatio: 0.5 }, { immediate: true });
        return;
      }
      if (action === 'snap-bottom') {
        commitSettingsPatch({ splitRatio: 0.82 }, { immediate: true });
        return;
      }

      if (action === 'cycle-collapsed-cols') {
        const order = [2, 1, 3, 'auto'];
        const next = order[(order.indexOf(state.settings.collapsedColumns) + 1) % order.length];
        commitSettingsPatch({ collapsedColumns: next }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'cycle-collapsed-chars') {
        const presets = [0, 4, 8, 12, 18];
        if (state.settings.collapsedUnlimited) {
          commitSettingsPatch({ collapsedUnlimited: false, collapsedMaxChars: 0 }, { renderSettings: true, immediate: true });
        } else {
          const cur = state.settings.collapsedMaxChars;
          const higher = presets.find((p) => p > cur);
          if (higher !== undefined) {
            commitSettingsPatch({ collapsedMaxChars: higher, collapsedUnlimited: false }, { renderSettings: true, immediate: true });
          } else {
            commitSettingsPatch({ collapsedUnlimited: true }, { renderSettings: true, immediate: true });
          }
        }
        return;
      }

      if (action === 'toggle-collapsed-lines') {
        const nextLines = state.settings.collapsedTextLines === 1 ? 2 : 1;
        commitSettingsPatch({ collapsedTextLines: nextLines }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'toggle-collapsed-icon') {
        commitSettingsPatch({ collapsedShowIcon: !state.settings.collapsedShowIcon }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'toggle-keep-top-collapsed') {
        commitSettingsPatch(
          { keepTopGroupsCollapsedWhenSidebarOpen: !state.settings.keepTopGroupsCollapsedWhenSidebarOpen },
          { renderSettings: true, immediate: true }
        );
        return;
      }

      if (action === 'toggle-expanded-cols') {
        const next = state.settings.expandedColumns === 1 ? 2 : 1;
        commitSettingsPatch({ expandedColumns: next }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'cycle-thumb-mode') {
        const order = ['side', 'banner', 'none'];
        const next = order[(order.indexOf(state.settings.previewThumbnailMode) + 1) % order.length];
        commitSettingsPatch({ previewThumbnailMode: next }, { renderSettings: true, immediate: true });
        return;
      }

      if (action === 'collapse-all-expanded') {
        const part = partitionLeftItems({
          pinnedTabs: state.pinnedTabs,
          chromeGroups: state.chromeGroups,
          dockedGroups: state.dockedGroups,
          pinnedGroupMeta: state.pinnedGroupMeta,
          tabMeta: state.tabMeta,
          settings: state.settings,
          focusedGroupKey: ui.focusedGroupKey,
          searchQuery: ui.searchQuery,
          leftSidebarVisible: state.leftSidebarVisible
        });
        for (const grp of part.expandedGroups) {
          await bridge.toggleGroupZone(grp.source, grp.id, 'collapsed');
        }
        await refreshState();
        return;
      }

      if (action === 'expand-group' || action === 'collapse-group') {
        e.stopPropagation();
        const source = actionEl.dataset.groupSource;
        const gid = source === 'chrome' ? Number(actionEl.dataset.groupId) : actionEl.dataset.groupId;
        const gKey = actionEl.dataset.groupKey;
        const targetZone = action === 'expand-group' ? 'expanded' : 'collapsed';

        if (state.settings.zoneMode === 'mirror' && targetZone === 'expanded' && gKey) {
          ui.focusedGroupKey = gKey;
          renderWorkspace();
          return;
        }
        await bridge.toggleGroupZone(source, gid, targetZone);
        await refreshState();
        return;
      }

      if (action === 'toggle-pin-group') {
        e.stopPropagation();
        const gid = Number(actionEl.dataset.groupId);
        const currentlyPinned = actionEl.dataset.pinned === 'true';
        await bridge.pinChromeGroup(gid, !currentlyPinned);
        await refreshState();
        return;
      }

      if (action === 'dock-group-left') {
        e.stopPropagation();
        const gid = Number(actionEl.dataset.groupId);
        await bridge.dockChromeGroupToLeft(gid, true);
        await refreshState();
        return;
      }

      if (action === 'restore-docked-group') {
        e.stopPropagation();
        await bridge.restoreDockedGroup(actionEl.dataset.groupId, { removeDocked: false, collapseOnTop: true });
        await refreshState();
        return;
      }

      if (action === 'delete-docked-group') {
        e.stopPropagation();
        await bridge.deleteDockedGroup(actionEl.dataset.groupId);
        await refreshState();
        return;
      }

      if (action === 'add-tab-to-group') {
        e.stopPropagation();
        const source = actionEl.dataset.groupSource;
        const gid = source === 'chrome' ? Number(actionEl.dataset.groupId) : actionEl.dataset.groupId;
        await bridge.createTabInGroup(source, gid);
        await refreshState();
        return;
      }

      if (action === 'move-tab-zone') {
        e.stopPropagation();
        const card = actionEl.closest('[data-drag-kind="tab"]');
        if (card) {
          await bridge.setTabZone(Number(card.dataset.tabId), card.dataset.tabUrl, actionEl.dataset.targetZone);
          await refreshState();
        }
        return;
      }

      if (action === 'capture-preview') {
        e.stopPropagation();
        const card = actionEl.closest('[data-drag-kind="tab"]');
        if (card) {
          await bridge.captureTabPreview(Number(card.dataset.tabId));
          await refreshState();
        }
        return;
      }

      if (action === 'close-tab') {
        e.stopPropagation();
        const card = actionEl.closest('[data-drag-kind="tab"]');
        if (!card) return;
        if (card.dataset.tabSource === 'docked') {
          await bridge.removeDockedTab(card.dataset.groupId, card.dataset.tabId);
        } else {
          await bridge.closeTab(Number(card.dataset.tabId));
        }
        await refreshState();
        return;
      }

      if (action === 'edit-tab-meta') {
        e.stopPropagation();
        const card = actionEl.closest('[data-drag-kind="tab"]');
        if (!card) return;
        const allTabs = [
          ...state.pinnedTabs,
          ...state.chromeGroups.flatMap((g) => g.tabs || []),
          ...state.dockedGroups.flatMap((g) => g.tabs || [])
        ];
        const tab = allTabs.find((t) => String(t.id) === card.dataset.tabId) || {
          id: card.dataset.tabId,
          url: card.dataset.tabUrl,
          title: card.title || ''
        };
        const meta = getTabMetaEntry(tab);
        openModal({
          type: 'editTab',
          tab,
          source: card.dataset.tabSource,
          groupId: card.dataset.groupId,
          customTitle: meta.customTitle || tab.customTitle || '',
          customIcon: meta.customIcon || tab.customIcon || ''
        });
        return;
      }

      if (action === 'edit-group-meta') {
        e.stopPropagation();
        const source = actionEl.dataset.groupSource;
        const gid = source === 'chrome' ? Number(actionEl.dataset.groupId) : actionEl.dataset.groupId;
        const group = source === 'chrome'
          ? state.chromeGroups.find((g) => g.id === gid)
          : state.dockedGroups.find((g) => g.id === gid);
        if (!group) return;
        const meta = source === 'chrome' ? (state.pinnedGroupMeta[`cg_${gid}`] || {}) : {};
        openModal({
          type: 'editGroup',
          group: { ...group, source },
          title: meta.customTitle || group.title || '',
          customIcon: meta.customIcon || group.customIcon || '',
          color: group.color || 'blue'
        });
        return;
      }

      if (action === 'open-create-group') {
        openModal({
          type: 'createGroup',
          title: '工作群組',
          color: 'blue',
          customIcon: '📌',
          mode: 'dockedKeep'
        });
        return;
      }

      if (action === 'close-modal') {
        closeModal();
        return;
      }

      if (action === 'save-edit-group' && ui.modal?.type === 'editGroup') {
        const title = el.modalBackdrop.querySelector('[data-modal-field="title"]')?.value.trim() ?? '';
        const customIcon = el.modalBackdrop.querySelector('[data-modal-field="customIcon"]')?.value.trim() ?? '';
        await bridge.saveGroupMeta({
          source: ui.modal.group.source,
          groupId: ui.modal.group.id,
          title,
          customIcon,
          color: ui.modal.color
        });
        closeModal();
        await refreshState();
        return;
      }

      if (action === 'save-edit-tab' && ui.modal?.type === 'editTab') {
        const customTitle = el.modalBackdrop.querySelector('[data-modal-field="customTitle"]')?.value.trim() ?? '';
        const customIcon = el.modalBackdrop.querySelector('[data-modal-field="customIcon"]')?.value.trim() ?? '';
        await bridge.saveTabMeta({
          source: ui.modal.source,
          groupId: ui.modal.groupId,
          tabId: ui.modal.tab.id,
          url: ui.modal.tab.url,
          customTitle,
          customIcon
        });
        closeModal();
        await refreshState();
        return;
      }

      if (action === 'confirm-create-group' && ui.modal?.type === 'createGroup') {
        const title = el.modalBackdrop.querySelector('[data-modal-field="title"]')?.value.trim() || '釘選群組';
        const customMode = el.modalBackdrop.querySelector('[data-modal-field="mode"]')?.value || 'dockedKeep';
        const checkedIds = Array.from(el.modalBackdrop.querySelectorAll('[data-pick-tab-id]:checked'))
          .map((cb) => Number(cb.dataset.pickTabId));

        await bridge.createDockedGroup({
          title,
          color: ui.modal.color,
          customIcon: ui.modal.customIcon,
          tabIds: checkedIds,
          mode: customMode === 'chromeGroup' ? 'chromeGroup' : 'docked',
          closeSourceTabs: customMode === 'dockedClean',
          collapsed: false
        });
        closeModal();
        await refreshState();
        return;
      }

      if (action === 'activate-tab') {
        persistScrollPositions(true);
        if (actionEl.dataset.tabSource === 'docked') {
          await bridge.openDockedTab(actionEl.dataset.tabUrl);
        } else {
          await bridge.activateTab(Number(actionEl.dataset.tabId));
        }
        return;
      }
    }

    // Settings segmented buttons
    const segBtn = e.target.closest('[data-set-key]');
    if (segBtn) {
      const key = segBtn.dataset.setKey;
      const val = segBtn.dataset.setType === 'num' ? Number(segBtn.dataset.setVal) : segBtn.dataset.setVal;
      commitSettingsPatch({ [key]: val }, { renderSettings: true, immediate: true });
      return;
    }

    // Modal emoji & color pickers
    const emojiBtn = e.target.closest('[data-pick-emoji]');
    if (emojiBtn && ui.modal) {
      ui.modal.customIcon = emojiBtn.dataset.pickEmoji;
      const input = el.modalBackdrop.querySelector('[data-modal-field="customIcon"]');
      if (input) input.value = ui.modal.customIcon;
      el.modalBackdrop.querySelectorAll('[data-pick-emoji]').forEach((b) => {
        b.classList.toggle('is-active', b === emojiBtn);
      });
      return;
    }

    const colorBtn = e.target.closest('[data-pick-color]');
    if (colorBtn && ui.modal) {
      ui.modal.color = colorBtn.dataset.pickColor;
      el.modalBackdrop.querySelectorAll('[data-pick-color]').forEach((b) => {
        b.classList.toggle('is-active', b === colorBtn);
      });
      return;
    }

    if (e.target === el.modalBackdrop) {
      closeModal();
    }
  });

  // Middle-click to close/remove tab
  el.workspace.addEventListener('auxclick', async (e) => {
    if (e.button !== 1) return;
    const card = e.target.closest('[data-drag-kind="tab"]');
    if (!card) return;
    e.preventDefault();
    if (card.dataset.tabSource === 'docked') {
      await bridge.removeDockedTab(card.dataset.groupId, card.dataset.tabId);
    } else {
      await bridge.closeTab(Number(card.dataset.tabId));
    }
    await refreshState();
  });

  // Persist user scroll positions across renders and page navigations
  for (const paneEl of [el.topScroll, el.bottomScroll]) {
    paneEl.addEventListener('scroll', () => persistScrollPositions(false), { passive: true });
    for (const evName of ['wheel', 'pointerdown', 'touchstart']) {
      paneEl.addEventListener(evName, () => {
        ui.pendingLocate = null;
      }, { passive: true });
    }
  }

  // Settings drawer live inputs (do NOT rebuild settings DOM during range drag!)
  el.settingsBody.addEventListener('input', (e) => {
    const target = e.target;
    if (target.dataset.rangeKey || target.dataset.numKey) {
      const key = target.dataset.rangeKey || target.dataset.numKey;
      const numVal = Number(target.value);
      if (Number.isNaN(numVal)) return;

      if (target.dataset.rangeKey) {
        const numPeer = el.settingsBody.querySelector(`[data-num-key="${key}"]`);
        if (numPeer) numPeer.value = String(numVal);
      } else {
        const rangePeer = el.settingsBody.querySelector(`[data-range-key="${key}"]`);
        if (rangePeer) rangePeer.value = String(numVal);
      }

      const valBadge = el.settingsBody.querySelector(`[data-val-for="${key}"]`);
      if (valBadge) valBadge.textContent = key === 'cycleTempExpandSeconds' ? `${numVal} 秒` : `${numVal}px`;

      const patch = { [key]: numVal };
      if (key === 'collapsedMaxChars') {
        patch.collapsedUnlimited = false;
        const cb = el.settingsBody.querySelector('[data-check-key="collapsedUnlimited"]');
        if (cb) cb.checked = false;
      } else if (key === 'expandedMaxChars') {
        patch.expandedUnlimited = false;
        const cb = el.settingsBody.querySelector('[data-check-key="expandedUnlimited"]');
        if (cb) cb.checked = false;
      }
      commitSettingsPatch(patch, { renderSettings: false });
    }
  });

  el.settingsBody.addEventListener('change', (e) => {
    const target = e.target;
    if (target.dataset.checkKey) {
      const key = target.dataset.checkKey;
      commitSettingsPatch({ [key]: target.checked }, { renderSettings: true, immediate: true });
    } else if (target.dataset.selectKey) {
      commitSettingsPatch({ [target.dataset.selectKey]: target.value }, { renderSettings: true, immediate: true });
    }
  });

  let commandsLoaded = false;

  async function refreshState() {
    try {
      const snap = await bridge.getState(options.windowId ?? null);
      if (!snap) return;
      state = {
        ...state,
        ...snap,
        settings: mergeSettings(snap.settings)
      };
      ui.hasInitialData = true;
      if (!commandsLoaded && bridge.getCommands) {
        commandsLoaded = true;
        const cmds = await bridge.getCommands().catch(() => []);
        if (Array.isArray(cmds)) ui.commands = cmds;
      }
      if (mode === 'sidepanel' && bridge.getSidePanelLayout) {
        const layout = await bridge.getSidePanelLayout().catch(() => null);
        if (layout?.side) ui.sidePanelSide = layout.side;
        else ui.sidePanelSide = 'unknown';
      }
      applyRootCssVars();
      renderWorkspace();
      if (ui.settingsOpen) renderSettingsBody();
    } catch {
      // ignore transient errors
    }
  }

  const handlePanelKeydown = (e) => {
    if (e.isComposing || e.defaultPrevented) return;
    const rawTarget = e.composedPath?.()?.[0] || e.target;
    const tag = rawTarget?.tagName;
    const isEditable =
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      Boolean(rawTarget?.isContentEditable);

    if (state.settings.cycleCollapsedGroupsShortcuts && bridge.cycleTab) {
      const isAltPg = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown');
      const isCtrlPg = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown');
      const isAltShiftArrow =
        !isEditable &&
        e.altKey &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown');

      if (isAltPg || isCtrlPg || isAltShiftArrow) {
        e.preventDefault();
        e.stopPropagation();
        const dir = e.key === 'PageUp' || e.key === 'ArrowUp' ? -1 : 1;
        bridge.cycleTab(dir, mode === 'demo' ? 'button' : 'inpage', state.windowId ?? options.windowId ?? null).catch(() => {});
        return;
      }
    }

    if (!isEditable && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if ((e.key === '[' || e.key === ']') && state.settings.cycleCollapsedGroupsShortcuts && bridge.cycleTab) {
        e.preventDefault();
        e.stopPropagation();
        bridge.cycleTab(e.key === '[' ? -1 : 1, 'button', state.windowId ?? options.windowId ?? null).catch(() => {});
      }
    }
  };

  const keyTarget = mode === 'sidepanel' || mode === 'demo' ? window : el.root;
  keyTarget.addEventListener('keydown', handlePanelKeydown, true);

  let activeBarObserver = null;
  if (typeof ResizeObserver === 'function' && el.activeBar) {
    activeBarObserver = new ResizeObserver(() => {
      applySplitHeight(state.settings.splitRatio);
    });
    activeBarObserver.observe(el.activeBar);
  }

  const unsubscribe = bridge.subscribe
    ? bridge.subscribe(() => refreshState(), () => triggerQuickLocate())
    : () => {};
  refreshState();

  return {
    refresh: refreshState,
    locateActive: (opts) => locateActiveTabInPanes(opts).located,
    destroy: () => {
      unsubscribe();
      activeBarObserver?.disconnect();
      keyTarget.removeEventListener('keydown', handlePanelKeydown, true);
      if (saveSettingsTimer) clearTimeout(saveSettingsTimer);
      if (saveScrollTimer) clearTimeout(saveScrollTimer);
      if (hoverTimer) clearTimeout(hoverTimer);
      if (locateNoticeTimer) clearTimeout(locateNoticeTimer);
    },
    getState: () => state
  };
}
