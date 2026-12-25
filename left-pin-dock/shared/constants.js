export const STORAGE_KEYS = {
  SETTINGS: 'lpd_settings',
  DOCKED_GROUPS: 'lpd_docked_groups',
  PINNED_GROUP_META: 'lpd_pinned_group_meta',
  TAB_META: 'lpd_tab_meta',
  PREVIEWS: 'lpd_previews'
};

export const TAB_GROUP_COLORS = {
  grey: { hex: '#5F6368', lightBg: 'rgba(95, 99, 104, 0.12)', darkBg: 'rgba(154, 160, 166, 0.16)', label: '灰' },
  blue: { hex: '#1A73E8', lightBg: 'rgba(26, 115, 232, 0.12)', darkBg: 'rgba(138, 180, 248, 0.18)', label: '藍' },
  red: { hex: '#D93025', lightBg: 'rgba(217, 48, 37, 0.12)', darkBg: 'rgba(242, 139, 130, 0.18)', label: '紅' },
  yellow: { hex: '#F9AB00', lightBg: 'rgba(249, 171, 0, 0.14)', darkBg: 'rgba(253, 214, 99, 0.18)', label: '黃' },
  green: { hex: '#1E8E3E', lightBg: 'rgba(30, 142, 62, 0.12)', darkBg: 'rgba(129, 201, 149, 0.18)', label: '綠' },
  pink: { hex: '#E52592', lightBg: 'rgba(229, 37, 146, 0.12)', darkBg: 'rgba(255, 139, 203, 0.18)', label: '粉' },
  purple: { hex: '#9334E6', lightBg: 'rgba(147, 52, 230, 0.12)', darkBg: 'rgba(197, 138, 249, 0.18)', label: '紫' },
  cyan: { hex: '#007B83', lightBg: 'rgba(0, 123, 131, 0.12)', darkBg: 'rgba(120, 217, 236, 0.18)', label: '青' },
  orange: { hex: '#FA903E', lightBg: 'rgba(250, 144, 62, 0.14)', darkBg: 'rgba(252, 173, 112, 0.18)', label: '橘' }
};

export const EMOJI_ICON_PRESETS = [
  '', '📌', '⭐', '💼', '🚀', '📚', '🧠', '💬',
  '🎨', '🛠️', '📊', '🔍', '🎵', '🛒', '⚡', '🔒'
];

export const DEFAULT_SETTINGS = {
  theme: 'auto', // 'auto' | 'light' | 'dark'
  collapsedPosition: 'top', // 'top' | 'bottom'
  splitRatio: 0.38, // 0.12 .. 0.88 (top pane height share)
  zoneMode: 'synced', // 'synced' | 'mirror' | 'manual'
  accordionExpand: false,

  includeAllTabGroups: true, // show Chrome native tabGroups + pinned tabs alongside docked groups
  keepTopGroupsCollapsedWhenSidebarOpen: true, // keep top Chrome pinned groups collapsed while left sidebar is visible
  autoScrollToActiveTab: true, // keep sidebar scroll anchored/located to current active tab
  cycleCollapsedGroupsShortcuts: true, // allow prev/next tab shortcuts to step through collapsed pinned groups
  cyclePinnedOnly: false, // false = cycle all window tabs without skipping collapsed groups; true = pinned/grouped tabs only
  cycleCurrentGroupOnly: false, // true = cycle only inside the current active tab's group without crossing into other groups
  cycleTempExpandSeconds: 10, // auto-expand collapsed top group when cycling into it, then re-collapse after N seconds (0 = keep collapsed)

  // Two-row / two-column layout ("兩行顯示")
  collapsedColumns: 2, // 1 | 2 | 3 | 'auto'
  collapsedTextLines: 1, // 1 | 2
  collapsedShowGroupTabs: true,
  expandedColumns: 1, // 1 | 2
  expandedTitleLines: 2, // 1 | 2 | 0 (unlimited)

  // Title character count limits
  collapsedMaxChars: 16, // 0 = icon only (when collapsedUnlimited is false)
  collapsedUnlimited: true, // maximize available space by default
  collapsedShowEllipsis: false, // do not waste space with "..." in collapsed zone
  expandedMaxChars: 60,
  expandedUnlimited: true,
  showEllipsis: true,

  // Icon customization
  collapsedShowIcon: true,
  collapsedIconSize: 16, // 12 .. 28
  collapsedIconPosition: 'left', // 'left' | 'top'
  expandedShowIcon: true,
  expandedIconSize: 20, // 14 .. 32
  iconStyle: 'rounded', // 'original' | 'rounded' | 'ring'

  // Expanded preview content
  previewShowDomain: true,
  previewShowExcerpt: true,
  previewExcerptLines: 2, // 1 | 2 | 3
  previewThumbnailMode: 'side', // 'none' | 'side' | 'banner'
  previewShowStatusBadges: true,
  autoCapturePreviews: true,
  hoverPreviewInCollapsed: true,

  // Optional in-page left-edge drawer (always on left without changing Chrome settings)
  inPageDrawerEnabled: false,
  inPageDrawerPinned: true,
  inPageDrawerWidth: 336,
  inPageDrawerPushPage: false,

  layoutTipDismissed: false
};

export const PREVIEW_CACHE_LIMIT = 100;
