import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clamp,
  createFallbackMonogramUrl,
  findSkippedCollapsedGroupTabs,
  formatDisplayUrl,
  mergeSettings,
  normalizeUrlKey,
  partitionLeftItems,
  prunePreviewCache,
  resolveNextCycleTab,
  truncateByChars
} from '../left-pin-dock/shared/utils.js';

test('truncateByChars handles CJK, emojis, zero-char icon mode, and unlimited', () => {
  assert.equal(truncateByChars('GitHub 專案總覽 🚀', 0, false, true), '');
  assert.equal(truncateByChars('GitHub 專案總覽 🚀', 8, false, true), 'GitHub 專…');
  assert.equal(truncateByChars('🚀🎉🔥✅', 2, false, true), '🚀🎉…');
  assert.equal(truncateByChars('🚀🎉🔥✅', 2, false, false), '🚀🎉');
  assert.equal(truncateByChars('短標題', 10, false, true), '短標題');
  assert.equal(truncateByChars('這是一個非常長的標題', 4, true, true), '這是一個非常長的標題');
});

test('mergeSettings clamps invalid numeric bounds and falls back invalid enums', () => {
  const s = mergeSettings({
    splitRatio: 0.99,
    collapsedMaxChars: -5,
    collapsedIconSize: 99,
    collapsedPosition: 'middle',
    collapsedColumns: 99
  });
  assert.equal(s.splitRatio, 0.88);
  assert.equal(s.collapsedMaxChars, 0);
  assert.equal(s.collapsedIconSize, 32);
  assert.equal(s.collapsedPosition, 'top');
  assert.equal(s.collapsedColumns, 2);
  assert.equal(s.collapsedUnlimited, true);
  assert.equal(s.collapsedShowEllipsis, false);
  assert.equal(s.autoScrollToActiveTab, true);
  assert.equal(mergeSettings({ autoScrollToActiveTab: false }).autoScrollToActiveTab, false);
  assert.equal(s.cycleCollapsedGroupsShortcuts, true);
  assert.equal(s.cyclePinnedOnly, false);
  const migrated = mergeSettings({ cycleCollapsedGroupsShortcuts: false, cyclePinnedOnly: true });
  assert.equal(migrated.cycleCollapsedGroupsShortcuts, true);
  assert.equal(migrated.cyclePinnedOnly, true);
});

test('partitionLeftItems excludes regular ungrouped tabs and routes groups by mode', () => {
  const baseData = {
    pinnedTabs: [
      { id: 1, title: 'Gmail', url: 'https://mail.google.com', pinned: true, groupId: -1 },
      { id: 2, title: 'Calendar', url: 'https://calendar.google.com', pinned: true, groupId: -1 }
    ],
    chromeGroups: [
      {
        id: 10,
        title: 'AI 工具',
        color: 'blue',
        collapsed: true,
        tabs: [{ id: 11, title: 'Claude', url: 'https://claude.ai', groupId: 10 }]
      },
      {
        id: 20,
        title: '工作開發',
        color: 'green',
        collapsed: false,
        tabs: [{ id: 21, title: 'PR Review', url: 'https://github.com/pulls', groupId: 20 }]
      }
    ],
    dockedGroups: [
      {
        id: 'dg_1',
        title: '設計參考',
        color: 'purple',
        collapsed: true,
        tabs: [{ id: 'dt_1', title: 'Linear Design', url: 'https://linear.app' }]
      }
    ],
    pinnedGroupMeta: { cg_10: { pinned: true }, cg_20: { pinned: false, zoneOverride: 'collapsed' } },
    tabMeta: { 'https://calendar.google.com/': { zoneOverride: 'expanded' } }
  };

  // Synced mode: follows collapsed flag strictly
  const synced = partitionLeftItems({
    ...baseData,
    settings: mergeSettings({ zoneMode: 'synced', includeAllTabGroups: true })
  });
  assert.equal(synced.collapsedPinnedTabs.length, 1);
  assert.equal(synced.expandedPinnedTabs.length, 1);
  assert.deepEqual(synced.collapsedGroups.map((g) => g.title), ['AI 工具', '設計參考']);
  assert.deepEqual(synced.expandedGroups.map((g) => g.title), ['工作開發']);

  // Only explicitly pinned groups
  const pinnedOnly = partitionLeftItems({
    ...baseData,
    settings: mergeSettings({ zoneMode: 'synced', includeAllTabGroups: false })
  });
  assert.deepEqual(pinnedOnly.collapsedGroups.map((g) => g.title), ['AI 工具', '設計參考']);
  assert.equal(pinnedOnly.expandedGroups.length, 0);

  // Manual mode honors zoneOverride
  const manual = partitionLeftItems({
    ...baseData,
    settings: mergeSettings({ zoneMode: 'manual', includeAllTabGroups: true })
  });
  assert.deepEqual(manual.collapsedGroups.map((g) => g.title), ['AI 工具', '工作開發', '設計參考']);

  // Search filter narrows across groups & tabs
  const searched = partitionLeftItems({
    ...baseData,
    settings: mergeSettings({ zoneMode: 'synced', includeAllTabGroups: true }),
    searchQuery: 'linear'
  });
  assert.equal(searched.collapsedPinnedTabs.length, 0);
  assert.deepEqual(searched.collapsedGroups.map((g) => g.title), ['設計參考']);

  // When left sidebar is visible and keepTopGroupsCollapsedWhenSidebarOpen is true,
  // a Chrome group that is collapsed on top (collapsed: true) can still expand in left sidebar via leftZone!
  const independentLeft = partitionLeftItems({
    ...baseData,
    chromeGroups: [
      {
        id: 10,
        title: 'AI 工具',
        color: 'blue',
        collapsed: true,
        tabs: [{ id: 11, title: 'Claude', url: 'https://claude.ai', groupId: 10 }]
      }
    ],
    dockedGroups: [],
    pinnedGroupMeta: { cg_10: { pinned: true, leftZone: 'expanded' } },
    settings: mergeSettings({ zoneMode: 'synced', keepTopGroupsCollapsedWhenSidebarOpen: true }),
    leftSidebarVisible: true
  });
  assert.equal(independentLeft.collapsedGroups.length, 0);
  assert.deepEqual(independentLeft.expandedGroups.map((g) => g.title), ['AI 工具']);

  // Legacy autoCollapseInTopBar migration
  assert.equal(mergeSettings({ autoCollapseInTopBar: false }).keepTopGroupsCollapsedWhenSidebarOpen, false);
});

test('normalizeUrlKey, formatDisplayUrl, prunePreviewCache, and fallback monogram work cleanly', () => {
  assert.equal(normalizeUrlKey('https://example.com/docs/a#section'), 'https://example.com/docs/a');
  assert.equal(formatDisplayUrl('https://www.github.com/anthropics/skills'), 'github.com/anthropics/skills');

  const pruned = prunePreviewCache(
    {
      a: { capturedAt: 10 },
      b: { capturedAt: 30 },
      c: { capturedAt: 20 }
    },
    2
  );
  assert.deepEqual(Object.keys(pruned).sort(), ['b', 'c']);

  const svg = createFallbackMonogramUrl('Notion 筆記', 'https://notion.so', '#2563EB');
  assert.ok(svg.startsWith('data:image/svg+xml'));
});

test('resolveNextCycleTab steps inside collapsed tab groups without skipping and supports pinnedOnly', () => {
  const tabs = [
    { id: 1, index: 0, pinned: true, groupId: -1, active: false },
    { id: 2, index: 1, pinned: false, groupId: 10, active: true },
    { id: 3, index: 2, pinned: false, groupId: 10, active: false },
    { id: 4, index: 3, pinned: false, groupId: 20, active: false },
    { id: 5, index: 4, pinned: false, groupId: -1, active: false }
  ];

  // Forward through collapsed groups without skipping
  assert.equal(resolveNextCycleTab(tabs, 1, 1)?.id, 2);
  assert.equal(resolveNextCycleTab(tabs, 2, 1)?.id, 3);
  assert.equal(resolveNextCycleTab(tabs, 3, 1)?.id, 4);
  assert.equal(resolveNextCycleTab(tabs, 4, 1)?.id, 5);
  assert.equal(resolveNextCycleTab(tabs, 5, 1)?.id, 1);

  // Backward wrap-around and backward inside collapsed groups
  assert.equal(resolveNextCycleTab(tabs, 1, -1)?.id, 5);
  assert.equal(resolveNextCycleTab(tabs, 4, -1)?.id, 3);
  assert.equal(resolveNextCycleTab(tabs, 3, -1)?.id, 2);

  // pinnedOnly skips regular ungrouped tab (id 5) while stepping inside groups
  assert.equal(resolveNextCycleTab(tabs, 4, 1, { pinnedOnly: true })?.id, 1);
  assert.equal(resolveNextCycleTab(tabs, 1, -1, { pinnedOnly: true })?.id, 4);
  assert.equal(resolveNextCycleTab(tabs, 5, 1, { pinnedOnly: true })?.id, 1);
  assert.equal(resolveNextCycleTab(tabs, 5, -1, { pinnedOnly: true })?.id, 4);

  assert.equal(resolveNextCycleTab([], null, 1), null);
});

test('findSkippedCollapsedGroupTabs recovers skipped collapsed group tabs and leaves normal jumps intact', () => {
  const tabs = [
    { id: 1, index: 0, pinned: true, groupId: -1 },
    { id: 2, index: 1, pinned: false, groupId: 10 },
    { id: 3, index: 2, pinned: false, groupId: 10 },
    { id: 4, index: 3, pinned: false, groupId: 20 },
    { id: 5, index: 4, pinned: false, groupId: -1 }
  ];
  const collapsed = new Set([10, 20]);

  // Forward skip over collapsed groups (Ctrl+Tab): 1 -> 5 lands on 2; inside 2 -> 5 lands on 3
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 1, 5, collapsed, 1)?.id, 2);
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 2, 5, collapsed, 1)?.id, 3);
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 3, 5, collapsed, 1)?.id, 4);
  // Exiting collapsed group at boundary (4 -> 5) should stay on 5
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 4, 5, collapsed, 1), null);

  // Backward skip over collapsed groups (Ctrl+Shift+Tab): 5 -> 1 lands on 4; inside 4 -> 1 lands on 3
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 5, 1, collapsed, -1)?.id, 4);
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 4, 1, collapsed, -1)?.id, 3);
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 3, 1, collapsed, -1)?.id, 2);
  // Exiting collapsed group backward (2 -> 1) should stay on 1
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 2, 1, collapsed, -1), null);

  // Ambiguous direction (dirHint = 0): resolves unambiguous collapsed arc
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 1, 5, collapsed, 0)?.id, 2);
  assert.equal(findSkippedCollapsedGroupTabs(tabs, 5, 1, collapsed, 0)?.id, 4);

  // If an uncollapsed regular tab lies between prev and next, do NOT redirect
  const mixedTabs = [
    { id: 1, index: 0, pinned: true, groupId: -1 },
    { id: 2, index: 1, pinned: false, groupId: 10 },
    { id: 6, index: 2, pinned: false, groupId: -1 },
    { id: 5, index: 3, pinned: false, groupId: -1 }
  ];
  assert.equal(findSkippedCollapsedGroupTabs(mixedTabs, 1, 5, collapsed, 1), null);
});
