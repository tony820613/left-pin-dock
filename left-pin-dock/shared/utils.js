import { DEFAULT_SETTINGS, PREVIEW_CACHE_LIMIT, TAB_GROUP_COLORS } from './constants.js';

/**
 * Clamp a number into [min, max].
 */
export function clamp(value, min, max) {
  const num = Number(value);
  if (Number.isNaN(num)) return min;
  return Math.min(max, Math.max(min, num));
}

/**
 * Merge stored settings safely with defaults.
 */
export function mergeSettings(raw) {
  const next = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  if (raw && raw.keepTopGroupsCollapsedWhenSidebarOpen === undefined && raw.autoCollapseInTopBar !== undefined) {
    next.keepTopGroupsCollapsedWhenSidebarOpen = Boolean(raw.autoCollapseInTopBar);
  } else {
    next.keepTopGroupsCollapsedWhenSidebarOpen = Boolean(next.keepTopGroupsCollapsedWhenSidebarOpen);
  }
  next.splitRatio = clamp(next.splitRatio, 0.12, 0.88);
  next.collapsedMaxChars = clamp(Math.round(next.collapsedMaxChars), 0, 60);
  next.expandedMaxChars = clamp(Math.round(next.expandedMaxChars), 4, 200);
  next.collapsedIconSize = clamp(Math.round(next.collapsedIconSize), 12, 32);
  next.expandedIconSize = clamp(Math.round(next.expandedIconSize), 12, 36);
  next.inPageDrawerWidth = clamp(Math.round(next.inPageDrawerWidth), 240, 520);
  if (![1, 2, 3, 'auto'].includes(next.collapsedColumns)) next.collapsedColumns = 2;
  if (![1, 2].includes(next.expandedColumns)) next.expandedColumns = 1;
  if (![1, 2].includes(next.collapsedTextLines)) next.collapsedTextLines = 1;
  if (![0, 1, 2].includes(next.expandedTitleLines)) next.expandedTitleLines = 2;
  if (![1, 2, 3].includes(next.previewExcerptLines)) next.previewExcerptLines = 2;
  if (!['top', 'bottom'].includes(next.collapsedPosition)) next.collapsedPosition = 'top';
  if (!['synced', 'mirror', 'manual'].includes(next.zoneMode)) next.zoneMode = 'synced';
  if (!['original', 'rounded', 'ring'].includes(next.iconStyle)) next.iconStyle = 'rounded';
  if (!['left', 'top'].includes(next.collapsedIconPosition)) next.collapsedIconPosition = 'left';
  if (!['none', 'side', 'banner'].includes(next.previewThumbnailMode)) next.previewThumbnailMode = 'side';
  if (!['auto', 'light', 'dark'].includes(next.theme)) next.theme = 'auto';
  next.collapsedUnlimited = Boolean(next.collapsedUnlimited);
  next.collapsedShowEllipsis = Boolean(next.collapsedShowEllipsis);
  next.autoScrollToActiveTab = Boolean(next.autoScrollToActiveTab);
  next.cycleCollapsedGroupsShortcuts = true;
  next.cyclePinnedOnly = Boolean(next.cyclePinnedOnly);
  return next;
}

/**
 * Unicode-safe character truncation (preserves CJK & emoji code points).
 */
export function truncateByChars(text, maxChars, unlimited = false, showEllipsis = true) {
  const clean = String(text ?? '').trim();
  if (!clean) return '';
  if (unlimited) return clean;
  const limit = Math.max(0, Math.round(Number(maxChars) || 0));
  if (limit === 0) return '';
  const chars = Array.from(clean);
  if (chars.length <= limit) return clean;
  const sliced = chars.slice(0, limit).join('');
  return showEllipsis ? `${sliced}…` : sliced;
}

/**
 * Normalize URL for metadata & preview cache keys (ignores hash to share previews across anchors).
 */
export function normalizeUrlKey(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      parsed.hash = '';
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return String(rawUrl);
  }
}

/**
 * Format URL cleanly for human recognition (domain + short path).
 */
export function formatDisplayUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      const host = u.hostname.replace(/^www\./, '');
      const path = u.pathname === '/' ? '' : u.pathname;
      const full = `${host}${path}${u.search ? u.search : ''}`;
      return full.length > 64 ? `${full.slice(0, 62)}…` : full;
    }
    return rawUrl.length > 56 ? `${rawUrl.slice(0, 54)}…` : rawUrl;
  } catch {
    return String(rawUrl);
  }
}

/**
 * Format relative timestamp in Traditional Chinese.
 */
export function formatRelativeTime(timestamp) {
  if (!timestamp) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(timestamp)) / 1000));
  if (diffSec < 30) return '剛剛';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小時前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} 天前`;
}

/**
 * Escape HTML special characters safely.
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Resolve Chrome Tab Group color token to palette object.
 */
export function getGroupColorInfo(colorName) {
  return TAB_GROUP_COLORS[colorName] || TAB_GROUP_COLORS.blue;
}

/**
 * Generate a crisp fallback SVG monogram data URI when a favicon cannot load.
 */
export function createFallbackMonogramUrl(title, url, accentHex = '#2563EB') {
  const source = (title || formatDisplayUrl(url) || '?').trim();
  const firstChar = Array.from(source)[0]?.toUpperCase() || '?';
  const safeChar = escapeHtml(firstChar);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${accentHex}" fill-opacity="0.16"/><text x="16" y="21" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="16" font-weight="700" fill="${accentHex}">${safeChar}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Trim preview cache to PREVIEW_CACHE_LIMIT using most-recently-captured timestamp.
 */
export function prunePreviewCache(cache, limit = PREVIEW_CACHE_LIMIT) {
  if (!cache || typeof cache !== 'object') return {};
  const entries = Object.entries(cache);
  if (entries.length <= limit) return cache;
  entries.sort((a, b) => (b[1]?.capturedAt || 0) - (a[1]?.capturedAt || 0));
  return Object.fromEntries(entries.slice(0, limit));
}

/**
 * Classify items into Collapsed Zone & Expanded Zone based on settings + item states.
 *
 * Returns { collapsedGroups, expandedGroups, collapsedPinnedTabs, expandedPinnedTabs }
 */
export function partitionLeftItems({
  pinnedTabs = [],
  chromeGroups = [],
  dockedGroups = [],
  pinnedGroupMeta = {},
  tabMeta = {},
  settings,
  focusedGroupKey = null,
  searchQuery = '',
  leftSidebarVisible = false
}) {
  const q = String(searchQuery || '').trim().toLowerCase();
  const matchesQuery = (tab, groupTitle = '') => {
    if (!q) return true;
    const customTitle = tabMeta[normalizeUrlKey(tab.url)]?.customTitle || tab.customTitle || '';
    const hay = `${tab.title || ''} ${customTitle} ${tab.url || ''} ${groupTitle}`.toLowerCase();
    return hay.includes(q);
  };

  // Build normalized group models
  const groupModels = [];

  for (const cg of chromeGroups) {
    const key = `cg_${cg.id}`;
    const meta = pinnedGroupMeta[key] || pinnedGroupMeta[`title_${cg.title || ''}`] || {};
    const isPinnedGroup = Boolean(meta.pinned);
    if (!settings.includeAllTabGroups && !isPinnedGroup) continue;

    const tabs = (cg.tabs || []).filter((t) => matchesQuery(t, cg.title || ''));
    if (q && tabs.length === 0 && !(cg.title || '').toLowerCase().includes(q)) continue;

    groupModels.push({
      key,
      source: 'chrome',
      id: cg.id,
      title: meta.customTitle || cg.title || '未命名群組',
      rawTitle: cg.title || '',
      color: cg.color || 'blue',
      collapsed: Boolean(cg.collapsed),
      pinned: isPinnedGroup,
      customIcon: meta.customIcon || '',
      zoneOverride: meta.zoneOverride || null,
      leftZone: meta.leftZone || null,
      tabs
    });
  }

  for (const dg of dockedGroups) {
    const key = `dg_${dg.id}`;
    const tabs = (dg.tabs || []).filter((t) => matchesQuery(t, dg.title || ''));
    if (q && tabs.length === 0 && !(dg.title || '').toLowerCase().includes(q)) continue;

    groupModels.push({
      key,
      source: 'docked',
      id: dg.id,
      title: dg.title || '常駐釘選群組',
      rawTitle: dg.title || '',
      color: dg.color || 'purple',
      collapsed: dg.collapsed !== false,
      pinned: true,
      customIcon: dg.customIcon || '📌',
      zoneOverride: dg.zoneOverride || null,
      leftZone: null,
      tabs
    });
  }

  // Pinned tabs (Chrome native pinned strip)
  const filteredPinnedTabs = pinnedTabs.filter((t) => matchesQuery(t, '釘選分頁'));
  const collapsedPinnedTabs = [];
  const expandedPinnedTabs = [];

  for (const t of filteredPinnedTabs) {
    const meta = tabMeta[normalizeUrlKey(t.url)] || tabMeta[`tab_${t.id}`] || {};
    const zoneOverride = meta.zoneOverride || null;
    if (settings.zoneMode === 'mirror') {
      collapsedPinnedTabs.push(t);
      if (t.active) expandedPinnedTabs.push(t);
    } else if (zoneOverride === 'expanded') {
      expandedPinnedTabs.push(t);
    } else {
      collapsedPinnedTabs.push(t);
    }
  }

  const collapsedGroups = [];
  const expandedGroups = [];

  for (const grp of groupModels) {
    if (settings.zoneMode === 'mirror') {
      collapsedGroups.push(grp);
      const hasActiveTab = grp.tabs.some((t) => t.active);
      if (focusedGroupKey ? grp.key === focusedGroupKey : (hasActiveTab || !grp.collapsed)) {
        expandedGroups.push(grp);
      }
    } else if (settings.zoneMode === 'manual') {
      const target = grp.zoneOverride || grp.leftZone || (grp.collapsed ? 'collapsed' : 'expanded');
      if (target === 'expanded') expandedGroups.push(grp);
      else collapsedGroups.push(grp);
    } else if (grp.source === 'chrome' && settings.keepTopGroupsCollapsedWhenSidebarOpen && leftSidebarVisible) {
      // Top Chrome strip keeps groups collapsed while left sidebar is open;
      // leftZone tracks collapsed vs expanded display inside LeftPin Dock independently.
      const target = grp.leftZone || (grp.collapsed ? 'collapsed' : 'expanded');
      if (target === 'expanded') expandedGroups.push(grp);
      else collapsedGroups.push(grp);
    } else {
      // 'synced' default when not forcing top collapsed: strictly mirror collapsed state
      if (grp.collapsed) {
        collapsedGroups.push(grp);
      } else {
        expandedGroups.push(grp);
      }
    }
  }

  return {
    collapsedGroups,
    expandedGroups,
    collapsedPinnedTabs,
    expandedPinnedTabs
  };
}

/**
 * Resolve the next or previous tab for cycling without skipping collapsed tab groups.
 */
export function resolveNextCycleTab(tabs = [], activeTabId = null, direction = 1, { pinnedOnly = false } = {}) {
  const sorted = [...(Array.isArray(tabs) ? tabs : [])].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
  if (sorted.length === 0) return null;

  const dir = direction < 0 ? -1 : 1;
  let candidates = pinnedOnly
    ? sorted.filter((t) => Boolean(t?.pinned) || (t?.groupId != null && t.groupId !== -1))
    : sorted;
  if (candidates.length === 0) candidates = sorted;

  const activeTab = sorted.find((t) => t?.id === activeTabId) || sorted.find((t) => t?.active) || null;
  if (!activeTab) return dir > 0 ? candidates[0] : candidates[candidates.length - 1];

  const candidateIdx = candidates.findIndex((t) => t?.id === activeTab.id);
  if (candidateIdx !== -1) {
    if (candidates.length === 1) return candidates[0];
    return candidates[(candidateIdx + dir + candidates.length) % candidates.length];
  }

  // Active tab was excluded by pinnedOnly filter: jump cleanly to adjacent candidate by strip index
  const activeIdx = activeTab.index ?? 0;
  if (dir > 0) {
    return candidates.find((t) => (t?.index ?? 0) > activeIdx) || candidates[0];
  }
  for (let i = candidates.length - 1; i >= 0; i--) {
    if ((candidates[i]?.index ?? 0) < activeIdx) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

/**
 * Given a native Chrome tab switch (prevTabId -> nextTabId), return the first
 * skipped tab inside a collapsed Chrome Tab Group if all intermediate tabs along
 * that navigation direction belong to collapsed groups; otherwise return null.
 */
export function findSkippedCollapsedGroupTabs(
  tabs = [],
  prevTabId = null,
  nextTabId = null,
  collapsedGroupIds = new Set(),
  dirHint = 0
) {
  const sorted = [...(Array.isArray(tabs) ? tabs : [])].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
  const n = sorted.length;
  if (n < 3 || prevTabId == null || nextTabId == null || prevTabId === nextTabId) return null;

  const collapsedSet = collapsedGroupIds instanceof Set ? collapsedGroupIds : new Set(collapsedGroupIds || []);
  if (collapsedSet.size === 0) return null;

  const prevIdx = sorted.findIndex((t) => t?.id === prevTabId);
  const nextIdx = sorted.findIndex((t) => t?.id === nextTabId);
  if (prevIdx === -1 || nextIdx === -1 || prevIdx === nextIdx) return null;

  const isCollapsedTab = (t) => !t?.pinned && t?.groupId != null && t.groupId !== -1 && collapsedSet.has(t.groupId);
  const collectArc = (step) => {
    const arr = [];
    for (let offset = 1; offset < n; offset++) {
      const idx = (prevIdx + step * offset + n) % n;
      if (idx === nextIdx) break;
      arr.push(sorted[idx]);
    }
    return arr;
  };

  const fwd = collectArc(1);
  const bwd = collectArc(-1);
  const fwdOk = fwd.length > 0 && fwd.every(isCollapsedTab);
  const bwdOk = bwd.length > 0 && bwd.every(isCollapsedTab);

  if (dirHint > 0) return fwdOk ? fwd[0] : null;
  if (dirHint < 0) return bwdOk ? bwd[0] : null;

  if (fwdOk && !bwdOk) return fwd[0];
  if (bwdOk && !fwdOk) return bwd[0];
  if (fwdOk && bwdOk) return fwd.length <= bwd.length ? fwd[0] : bwd[0];
  return null;
}

/**
 * Generate a lightweight unique ID.
 */
export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
