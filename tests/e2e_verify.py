import os
import tempfile
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
EXT_DIR = ROOT / "left-pin-dock"
SCRATCH_DIR = Path(os.environ.get("LPD_TEST_OUT") or tempfile.mkdtemp(prefix="lpd_verify_"))
SCRATCH_DIR.mkdir(parents=True, exist_ok=True)


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server():
    handler = partial(QuietHandler, directory=str(ROOT))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, server.server_address[1]


def verify_demo_ui(port: int):
    print("1) Verifying interactive UI simulator (demo.html)...")
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 820})
        page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
        page.on("console", lambda msg: errors.append(f"console.error: {msg.text}") if msg.type == "error" else None)

        page.goto(f"http://127.0.0.1:{port}/tests/demo.html", wait_until="networkidle")
        page.wait_for_selector(".lpd-root")

        # 1. Verify top tab strip stays present & ungrouped tabs are NOT inside left panel
        top_tabs = page.locator("#sim-tabstrip .sim-top-tab").all_inner_texts()
        assert any("一般分頁：新聞頭條" in t for t in top_tabs), f"Expected regular tab in top bar, got {top_tabs}"
        left_text = page.locator("#sim-left-mount").inner_text()
        assert "一般分頁：新聞頭條" not in left_text, "Regular ungrouped tab should NOT appear in left panel"

        # 2. Verify 2-column grid ("兩行顯示") in Collapsed Zone with NO ellipsis ("...") & maximized width
        assert page.locator('[data-zone-role="collapsed"] .lpd-grid-cols-2').count() >= 1
        assert page.locator('[data-zone-role="expanded"] .lpd-expanded-tab').count() >= 3
        collapsed_titles = page.locator('[data-zone-role="collapsed"] .lpd-compact-tab-title').all_inner_texts()
        assert collapsed_titles and all("…" not in t and "..." not in t for t in collapsed_titles), f"Unexpected ellipsis in collapsed titles: {collapsed_titles}"
        computed_overflow = page.locator('[data-zone-role="collapsed"] .lpd-compact-tab-title').first.evaluate(
            "el => getComputedStyle(el).textOverflow"
        )
        assert computed_overflow == "clip", f"Expected text-overflow: clip in collapsed zone, got {computed_overflow!r}"
        page.screenshot(path=str(SCRATCH_DIR / "demo_light_default.png"))

        # 3. Drag splitter bar down and verify top pane grows smoothly
        top_pane = page.locator('[data-pane="top"]')
        before_h = top_pane.bounding_box()["height"]
        splitter_box = page.locator('[data-role="splitter"]').bounding_box()
        sx = splitter_box["x"] + splitter_box["width"] / 2
        sy = splitter_box["y"] + splitter_box["height"] / 2
        page.mouse.move(sx, sy)
        page.mouse.down()
        page.mouse.move(sx, sy + 110, steps=10)
        page.mouse.up()
        after_h = top_pane.bounding_box()["height"]
        assert after_h > before_h + 70, f"Splitter drag failed: before={before_h}, after={after_h}"

        # 4. Swap top and bottom zones
        page.click('[data-action="swap-panes"]')
        assert page.locator('[data-role="top-scroll"]').get_attribute("data-zone-role") == "expanded"
        assert page.locator('[data-role="bottom-scroll"]').get_attribute("data-zone-role") == "collapsed"
        page.screenshot(path=str(SCRATCH_DIR / "demo_swapped.png"))

        # Swap back
        page.click('[data-action="swap-panes"]')
        assert page.locator('[data-role="top-scroll"]').get_attribute("data-zone-role") == "collapsed"

        # 5. Open live WYSIWYG settings drawer, adjust char limit & icon style & dark theme
        page.click('[data-action="toggle-settings"]')
        page.wait_for_selector('[data-role="settings-drawer"]:not([hidden])')

        # Set collapsedMaxChars = 0 -> icon-only mode!
        page.locator('[data-num-key="collapsedMaxChars"]').fill("0")
        page.locator('[data-num-key="collapsedMaxChars"]').dispatch_event("input")
        assert page.locator('[data-zone-role="collapsed"] .lpd-compact-tab.icon-only').count() >= 4

        # Set collapsedMaxChars = 4 -> exact <=4 chars with NO ellipsis
        page.locator('[data-num-key="collapsedMaxChars"]').fill("4")
        page.locator('[data-num-key="collapsedMaxChars"]').dispatch_event("input")
        first_title = page.locator('[data-zone-role="collapsed"] .lpd-compact-tab-title').first.inner_text()
        assert len(first_title) <= 4 and "…" not in first_title, f"Expected <=4 chars without ellipsis, got {first_title!r}"

        # Switch icon style to ring and dark theme
        page.click('[data-set-key="iconStyle"][data-set-val="ring"]')
        page.click('[data-set-key="theme"][data-set-val="dark"]')
        assert page.locator(".lpd-root").get_attribute("data-theme") == "dark"
        assert page.locator(".lpd-tab-icon-wrap.style-ring").count() >= 4
        page.screenshot(path=str(SCRATCH_DIR / "demo_settings_dark.png"))

        # Close settings
        page.locator('.lpd-settings-header [data-action="toggle-settings"]').click()

        # 6. Expand a collapsed group ("AI 工具箱") into Expanded Zone while top bar stays collapsed!
        page.locator('[data-zone-role="collapsed"] button[data-action="expand-group"]').first.click()
        expanded_text = page.locator('[data-zone-role="expanded"]').inner_text()
        assert "AI 工具箱" in expanded_text, "Clicking collapsed group should expand it into Expanded Zone"
        top_pills_text = " ".join(page.locator("#sim-tabstrip .sim-top-group-pill").all_inner_texts())
        assert "AI 工具箱 (已摺疊)" in top_pills_text, f"Top group should stay collapsed while sidebar is open, got {top_pills_text!r}"

        # 7. Dock a Chrome group to Left Only ("📥") -> keeps on left, frees top bar
        top_before = page.locator("#sim-tabstrip .sim-top-group-pill").count()
        page.locator('[data-action="dock-group-left"]').first.click()
        top_after = page.locator("#sim-tabstrip .sim-top-group-pill").count()
        assert top_after == top_before - 1, f"Expected top group pill count to decrease: {top_before} -> {top_after}"
        assert "常駐左側" in page.locator('[data-zone-role="expanded"]').inner_text()

        # 8. Scroll preservation & auto-locate active tab in demo simulator
        page.evaluate("""() => {
            const { mockStore, emit } = window.__lpdSim;
            mockStore.groups.push({ id: 999, title: 'ScrollDemoGroup', color: 'cyan', collapsed: true });
            mockStore.pinnedGroupMeta['cg_999'] = { leftZone: 'expanded' };
            for (let i = 1; i <= 15; i++) {
                mockStore.tabs.push({
                    id: 9000 + i,
                    groupId: 999,
                    pinned: false,
                    active: false,
                    title: `Scroll Demo Tab ${i}`,
                    url: `https://example.com/scroll-demo/${i}`
                });
            }
            emit();
        }""")
        page.wait_for_timeout(150)

        preserved = page.evaluate("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll')) : null;
            pane.scrollTop = 140;
            return pane.scrollTop;
        }""")
        assert preserved >= 100, f"Expected expanded pane to be scrollable, got scrollTop={preserved}"

        page.evaluate("() => window.__lpdSim.emit()")
        page.wait_for_timeout(150)
        after_rerender_scroll = page.evaluate("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll')) : null;
            return pane ? pane.scrollTop : -1;
        }""")
        assert abs(after_rerender_scroll - preserved) <= 2, (
            f"Expected scrollTop to survive DOM re-render without resetting: {preserved} -> {after_rerender_scroll}"
        )

        # Switch active tab to last tab (9015) off-screen at the bottom -> pane auto-scrolls to keep it visible
        page.evaluate("""() => {
            const { mockStore, emit } = window.__lpdSim;
            for (const t of mockStore.tabs) {
                t.active = (t.id === 9015);
            }
            emit();
        }""")
        page.wait_for_function("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll')) : null;
            const activeEl = pane ? pane.querySelector('.lpd-expanded-tab.is-active[data-tab-id="9015"]') : null;
            if (!pane || !activeEl) return false;
            const pRect = pane.getBoundingClientRect();
            const aRect = activeEl.getBoundingClientRect();
            return pane.scrollTop > 0 && aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4;
        }""", timeout=3000)

        auto_located = page.evaluate("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll')) : null;
            const activeEl = pane ? pane.querySelector('.lpd-expanded-tab.is-active') : null;
            const activeGroup = activeEl ? activeEl.closest('.lpd-expanded-group.has-active') : null;
            const pRect = pane ? pane.getBoundingClientRect() : null;
            const aRect = activeEl ? activeEl.getBoundingClientRect() : null;
            return {
                scrollTop: pane ? pane.scrollTop : -1,
                hasActiveEl: Boolean(activeEl),
                hasActiveGroup: Boolean(activeGroup),
                tabId: activeEl?.getAttribute('data-tab-id'),
                windowScrollY: window.scrollY,
                inView: Boolean(pRect && aRect && aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4)
            };
        }""")
        assert auto_located["hasActiveEl"] and auto_located["tabId"] == "9015", f"Expected tab 9015 active: {auto_located}"
        assert auto_located["hasActiveGroup"], f"Expected parent group highlighted with .has-active: {auto_located}"
        assert auto_located["scrollTop"] > 0 and auto_located["inView"], f"Expected auto-scroll to keep tab 9015 in view: {auto_located}"
        assert auto_located["windowScrollY"] == 0, f"Expected host viewport not to scroll: {auto_located}"

        # Scroll back to top, then click header locate-active button -> snaps back to active tab
        page.evaluate("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll')) : null;
            pane.scrollTop = 0;
        }""")
        page.wait_for_timeout(80)
        page.locator('[data-action="locate-active"]').click()
        page.wait_for_function("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll')) : null;
            const activeEl = pane ? pane.querySelector('.lpd-expanded-tab.is-active[data-tab-id="9015"]') : null;
            if (!pane || !activeEl) return false;
            const pRect = pane.getBoundingClientRect();
            const aRect = activeEl.getBoundingClientRect();
            return pane.scrollTop > 0 && aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4;
        }""", timeout=3000)
        relocated = page.evaluate("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll')) : null;
            const activeEl = pane ? pane.querySelector('.lpd-expanded-tab.is-active') : null;
            const pRect = pane.getBoundingClientRect();
            const aRect = activeEl.getBoundingClientRect();
            return {
                scrollTop: pane.scrollTop,
                inView: aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4
            };
        }""")
        assert relocated["scrollTop"] > 0 and relocated["inView"], f"Expected locate-active button to jump to active tab: {relocated}"
        assert "定位目前分頁" in page.locator('[data-action="locate-active"]').inner_text()

        # 9. Prev/Next tab buttons and shortcuts step inside collapsed Chrome group 20 without skipping it
        page.evaluate("""() => {
            const { mockStore, emit } = window.__lpdSim;
            mockStore.tabs.forEach((t) => { t.active = (t.id === 201); });
            emit();
        }""")
        page.wait_for_timeout(120)
        assert "已收合群組" in page.locator('[data-role="active-badge"]').inner_text()

        page.keyboard.press("Alt+PageDown")
        page.wait_for_timeout(120)
        cur_after_pgdn = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_pgdn == 202, f"Expected Alt+PageDown to step inside collapsed group to 202, got {cur_after_pgdn}"

        page.locator('[data-action="next-tab"]').click()
        page.wait_for_timeout(120)
        cur_after_btn = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_btn == 203, f"Expected next-tab button to step to 203, got {cur_after_btn}"

        page.keyboard.press("Alt+Shift+ArrowUp")
        page.wait_for_timeout(120)
        cur_after_altshift = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_altshift == 202, f"Expected Alt+Shift+ArrowUp to step back to 202, got {cur_after_altshift}"

        page.locator('[data-action="prev-tab"]').click()
        page.wait_for_timeout(120)
        cur_after_prev = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_prev == 201, f"Expected prev-tab button to step back to 201, got {cur_after_prev}"

        page.keyboard.press("Control+Tab")
        page.wait_for_timeout(120)
        cur_after_ctrl_tab = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_ctrl_tab == 202, f"Expected Control+Tab to step to 202 inside collapsed group, got {cur_after_ctrl_tab}"

        page.keyboard.press("Control+Shift+Tab")
        page.wait_for_timeout(120)
        cur_after_ctrl_shift_tab = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_ctrl_shift_tab == 201, f"Expected Control+Shift+Tab to step back to 201, got {cur_after_ctrl_shift_tab}"
        assert "擴充功能開發 (已摺疊)" in page.locator("#sim-tabstrip").inner_text()

        assert not errors, f"Console/page errors detected: {errors}"
        browser.close()
    print("   -> demo.html E2E passed with 0 errors!")


def verify_real_extension(port: int):
    print("2) Verifying real unpacked MV3 Chrome extension in Chromium...")
    user_data_dir = SCRATCH_DIR / f"chrome_ext_profile_{int(time.time())}"
    errors = []

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            str(user_data_dir),
            channel="chromium",
            headless=True,
            args=[
                f"--disable-extensions-except={EXT_DIR}",
                f"--load-extension={EXT_DIR}",
                "--no-sandbox"
            ]
        )

        # Wait for MV3 service worker (race-safe polling + wait_for_event)
        sw = context.service_workers[0] if context.service_workers else None
        if not sw:
            try:
                sw = context.wait_for_event("serviceworker", timeout=15000)
            except Exception:
                if context.service_workers:
                    sw = context.service_workers[0]
                else:
                    raise
        ext_id = sw.url.split("/")[2]
        print(f"   -> Loaded extension ID: {ext_id}")

        # Open Side Panel page directly in extension context (connects lpd-sidepanel-view port!)
        sp_page = context.new_page()
        sp_page.set_viewport_size({"width": 360, "height": 800})
        sp_page.on("pageerror", lambda err: errors.append(f"sidepanel pageerror: {err}"))
        sp_page.goto(f"chrome-extension://{ext_id}/sidepanel/sidepanel.html", wait_until="networkidle")
        sp_page.wait_for_selector(".lpd-root")
        sp_page.wait_for_selector('[data-role="splitter"]')

        # Verify creating an expanded Chrome Tab Group automatically collapses on top while Side Panel is open,
        # stays collapsed even after activating a tab inside it, and can still expand in LeftPin Dock!
        collapse_check = sp_page.evaluate("""async () => {
          const t1 = await chrome.tabs.create({ url: 'https://example.com', active: false });
          const t2 = await chrome.tabs.create({ url: 'https://example.org', active: false });
          const gid = await chrome.tabs.group({ tabIds: [t1.id, t2.id] });
          await chrome.tabGroups.update(gid, { title: 'PinnedTopTest', color: 'blue', collapsed: false });
          await new Promise((r) => setTimeout(r, 300));
          const afterCreate = await chrome.tabGroups.get(gid);

          // Activate tab t2 via extension message (which Chrome normally auto-expands)
          await new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'ACTIVATE_TAB', tabId: t2.id }, resolve);
          });
          await new Promise((r) => setTimeout(r, 300));
          const afterActivate = await chrome.tabGroups.get(gid);

          // Expand inside Left Panel -> top Chrome group MUST remain collapsed!
          await new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'TOGGLE_GROUP_ZONE', source: 'chrome', groupId: gid, targetZone: 'expanded' }, resolve);
          });
          await new Promise((r) => setTimeout(r, 200));
          const afterLeftExpand = await chrome.tabGroups.get(gid);

          return {
            gid,
            afterCreateCollapsed: afterCreate.collapsed,
            afterActivateCollapsed: afterActivate.collapsed,
            afterLeftExpandCollapsed: afterLeftExpand.collapsed
          };
        }""")
        assert collapse_check["afterCreateCollapsed"] is True, f"Expected top group auto-collapsed on create: {collapse_check}"
        assert collapse_check["afterActivateCollapsed"] is True, f"Expected top group to stay collapsed after tab activation: {collapse_check}"
        assert collapse_check["afterLeftExpandCollapsed"] is True, f"Expected top group to stay collapsed when expanded in Left Panel: {collapse_check}"

        sp_page.wait_for_timeout(200)
        assert "PinnedTopTest" in sp_page.locator('[data-zone-role="expanded"]').inner_text()

        # Verify active tab auto-scroll + session scroll persistence across sidepanel reload in real Chromium
        real_scroll_target = sp_page.evaluate("""async () => {
            const groups = await chrome.tabGroups.query({ title: 'PinnedTopTest' });
            const group = groups[0];
            if (!group) throw new Error('PinnedTopTest group not found');
            const createdIds = [];
            for (let i = 1; i <= 12; i++) {
                const t = await chrome.tabs.create({
                    windowId: group.windowId,
                    url: `data:text/html,<title>RealScroll-${i}</title>`,
                    active: false
                });
                createdIds.push(t.id);
            }
            await chrome.tabs.group({ groupId: group.id, tabIds: createdIds });
            const lastTabId = createdIds[createdIds.length - 1];
            await chrome.tabs.update(lastTabId, { active: true });
            return { groupId: group.id, lastTabId };
        }""")
        last_tab_id = str(real_scroll_target["lastTabId"])
        try:
            sp_page.wait_for_function("""(targetId) => {
                const z = document.querySelector('[data-zone-role="expanded"]');
                const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll') || z.parentElement?.querySelector('.lpd-pane-scroll')) : null;
                const activeEl = pane ? pane.querySelector(`.lpd-expanded-tab.is-active[data-tab-id="${targetId}"]`) : null;
                if (!pane || !activeEl) return false;
                const pRect = pane.getBoundingClientRect();
                const aRect = activeEl.getBoundingClientRect();
                return pane.scrollTop > 0 && aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4;
            }""", arg=last_tab_id, timeout=5000)
        except Exception as exc:
            diag = sp_page.evaluate("""async (targetId) => {
                const z = document.querySelector('[data-zone-role="expanded"]');
                const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll') || z.parentElement?.querySelector('.lpd-pane-scroll')) : null;
                const anyActive = document.querySelector('.is-active');
                const targetEl = document.querySelector(`[data-tab-id="${targetId}"]`);
                const stateResp = await new Promise((resolve) => chrome.runtime.sendMessage({ type: 'GET_STATE' }, resolve));
                return {
                    hidden: document.hidden,
                    zRole: z?.getAttribute('data-zone-role'),
                    paneScrollTop: pane?.scrollTop,
                    paneScrollHeight: pane?.scrollHeight,
                    paneClientHeight: pane?.clientHeight,
                    activeTabIds: Array.from(document.querySelectorAll('.is-active')).map((n) => n.getAttribute('data-tab-id')),
                    targetExists: Boolean(targetEl),
                    targetClass: targetEl?.className,
                    stateActiveTabId: stateResp?.data?.activeTabId ?? stateResp?.activeTabId,
                    stateTabCount: (stateResp?.data?.chromeGroups || stateResp?.chromeGroups || []).flatMap((g) => g.tabs || []).length
                };
            }""", last_tab_id)
            raise AssertionError(f"Timeout waiting for real_sidepanel auto-scroll to {last_tab_id}: {diag}") from exc

        real_located = sp_page.evaluate("""async ({ groupId, lastTabId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll') || z.parentElement?.querySelector('.lpd-pane-scroll')) : null;
            const activeEl = pane ? pane.querySelector('.lpd-expanded-tab.is-active') : null;
            const activeGroup = activeEl ? activeEl.closest('.lpd-expanded-group.has-active') : null;
            const pRect = pane ? pane.getBoundingClientRect() : null;
            const aRect = activeEl ? activeEl.getBoundingClientRect() : null;
            return {
                groupCollapsed: grp.collapsed,
                scrollTop: pane ? pane.scrollTop : -1,
                activeTabId: activeEl ? activeEl.getAttribute('data-tab-id') : null,
                hasActiveGroup: Boolean(activeGroup),
                inView: Boolean(pRect && aRect && aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4)
            };
        }""", {"groupId": real_scroll_target["groupId"], "lastTabId": last_tab_id})
        assert real_located["groupCollapsed"] is True, f"Expected top group still collapsed with 12+ tabs: {real_located}"
        assert real_located["activeTabId"] == last_tab_id, f"Expected active tab {last_tab_id}: {real_located}"
        assert real_located["hasActiveGroup"] is True, f"Expected active group highlight in real sidepanel: {real_located}"
        assert real_located["scrollTop"] > 0 and real_located["inView"], f"Expected real sidepanel to auto-scroll to tab {last_tab_id}: {real_located}"

        sp_page.wait_for_timeout(300)
        sp_page.screenshot(path=str(SCRATCH_DIR / "real_sidepanel.png"))

        # Reload Side Panel and confirm position stays on active tab immediately
        sp_page.reload(wait_until="networkidle")
        try:
            sp_page.wait_for_function("""(targetId) => {
                const z = document.querySelector('[data-zone-role="expanded"]');
                const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll') || z.parentElement?.querySelector('.lpd-pane-scroll')) : null;
                const activeEl = pane ? pane.querySelector(`.lpd-expanded-tab.is-active[data-tab-id="${targetId}"]`) : null;
                if (!pane || !activeEl) return false;
                const pRect = pane.getBoundingClientRect();
                const aRect = activeEl.getBoundingClientRect();
                return pane.scrollTop > 0 && aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4;
            }""", arg=last_tab_id, timeout=5000)
        except Exception as exc:
            diag = sp_page.evaluate("""async (targetId) => {
                const z = document.querySelector('[data-zone-role="expanded"]');
                const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll') || z.parentElement?.querySelector('.lpd-pane-scroll')) : null;
                const targetEl = document.querySelector(`[data-tab-id="${targetId}"]`);
                const stateResp = await new Promise((resolve) => chrome.runtime.sendMessage({ type: 'GET_STATE' }, resolve));
                return {
                    hidden: document.hidden,
                    paneScrollTop: pane?.scrollTop,
                    paneScrollHeight: pane?.scrollHeight,
                    paneClientHeight: pane?.clientHeight,
                    pRect: pane?.getBoundingClientRect().toJSON(),
                    aRect: targetEl?.getBoundingClientRect().toJSON(),
                    activeTabIds: Array.from(document.querySelectorAll('.is-active')).map((n) => n.getAttribute('data-tab-id')),
                    targetClass: targetEl?.className,
                    stateActiveTabId: stateResp?.data?.activeTabId ?? stateResp?.activeTabId,
                    scrollState: stateResp?.data?.scrollState ?? stateResp?.scrollState
                };
            }""", last_tab_id)
            raise AssertionError(f"Timeout after sp_page.reload waiting for {last_tab_id}: {diag}") from exc
        after_reload = sp_page.evaluate("""() => {
            const z = document.querySelector('[data-zone-role="expanded"]');
            const pane = z ? (z.closest('.lpd-pane-scroll') || z.querySelector('.lpd-pane-scroll') || z.parentElement?.querySelector('.lpd-pane-scroll')) : null;
            const activeEl = pane ? pane.querySelector('.lpd-expanded-tab.is-active') : null;
            const pRect = pane ? pane.getBoundingClientRect() : null;
            const aRect = activeEl ? activeEl.getBoundingClientRect() : null;
            return {
                scrollTop: pane ? pane.scrollTop : -1,
                activeTabId: activeEl ? activeEl.getAttribute('data-tab-id') : null,
                inView: Boolean(pRect && aRect && aRect.top >= pRect.top - 4 && aRect.bottom <= pRect.bottom + 4)
            };
        }""")
        assert after_reload["activeTabId"] == last_tab_id, f"Expected active tab {last_tab_id} after reload: {after_reload}"
        assert after_reload["scrollTop"] > 0 and after_reload["inView"], f"Expected reload to stay positioned on active tab: {after_reload}"
        assert "定位目前分頁" in sp_page.locator('[data-action="locate-active"]').inner_text()

        # Verify commands registered and prev/next tab cycling works INSIDE collapsed PinnedTopTest group
        registered_cmds = sp_page.evaluate("""async () => {
            const cmds = await chrome.commands.getAll();
            return cmds.map((c) => ({ name: c.name, shortcut: c.shortcut || '' }));
        }""")
        cmd_names = {c["name"] for c in registered_cmds}
        assert {"prev-tab", "next-tab", "locate-active-tab"}.issubset(cmd_names), f"Missing commands: {registered_cmds}"

        cycle_prep = sp_page.evaluate("""async () => {
            const groups = await chrome.tabGroups.query({ title: 'PinnedTopTest' });
            const group = groups[0];
            const grpTabs = (await chrome.tabs.query({ groupId: group.id })).sort((a, b) => a.index - b.index);
            const firstGrpTab = grpTabs[0];
            const secondGrpTab = grpTabs[1];
            await chrome.tabs.update(firstGrpTab.id, { active: true });
            return { groupId: group.id, firstId: firstGrpTab.id, secondId: secondGrpTab.id, lastId: grpTabs[grpTabs.length - 1].id };
        }""")
        sp_page.wait_for_timeout(350)

        sp_page.locator('[data-action="next-tab"]').click()
        sp_page.wait_for_timeout(450)
        after_next = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_next["activeId"] == cycle_prep["secondId"], f"Expected next-tab to step inside collapsed group to {cycle_prep['secondId']}: {after_next}"
        assert after_next["collapsed"] is True, f"Expected collapsed top group to remain collapsed after cycling next: {after_next}"

        sp_page.locator('[data-action="prev-tab"]').click()
        sp_page.wait_for_timeout(450)
        after_prev = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_prev["activeId"] == cycle_prep["firstId"], f"Expected prev-tab to step back to {cycle_prep['firstId']}: {after_prev}"
        assert after_prev["collapsed"] is True, f"Expected collapsed top group to remain collapsed after cycling prev: {after_prev}"

        # Open Options page and enable In-Page Left Drawer
        opt_page = context.new_page()
        opt_page.on("pageerror", lambda err: errors.append(f"options pageerror: {err}"))
        opt_page.goto(f"chrome-extension://{ext_id}/options/options.html", wait_until="networkidle")
        assert "LeftPin Dock" in opt_page.title()
        assert opt_page.locator("#open-shortcuts-btn").is_visible()
        opt_page.click("#toggle-drawer-btn")
        opt_page.wait_for_timeout(300)
        assert "關閉網頁左側內嵌欄" in opt_page.locator("#toggle-drawer-btn").inner_text()

        # Open a real HTTP page and verify Content Script Shadow-DOM Left Drawer mounts on the left!
        web_page = context.new_page()
        web_page.set_viewport_size({"width": 1280, "height": 760})
        web_page.on("pageerror", lambda err: errors.append(f"webpage pageerror: {err}"))
        web_page.goto(f"http://127.0.0.1:{port}/tests/demo.html", wait_until="networkidle")
        web_page.wait_for_selector("#left-pin-dock-shadow-host", state="attached", timeout=8000)
        web_page.wait_for_function(
            "() => Boolean(document.getElementById('left-pin-dock-shadow-host')?.shadowRoot?.querySelector('.lpd-root'))"
        )
        web_page.wait_for_timeout(350)

        # Verify Shadow DOM left panel bounding box is positioned at x=0 (left edge!)
        drawer_box = web_page.evaluate("""() => {
          const host = document.getElementById('left-pin-dock-shadow-host');
          const panel = host?.shadowRoot?.querySelector('.lpd-drawer-panel');
          if (!panel) return null;
          const r = panel.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height, hasRoot: Boolean(host.shadowRoot.querySelector('.lpd-root')) };
        }""")
        assert drawer_box is not None and drawer_box["hasRoot"], "Shadow DOM drawer failed to mount"
        assert drawer_box["x"] == 0 and drawer_box["width"] >= 300 and drawer_box["height"] >= 500, f"Unexpected drawer geometry: {drawer_box}"
        web_page.screenshot(path=str(SCRATCH_DIR / "real_inpage_drawer.png"))

        # Verify webpage keyboard shortcut Alt+PageUp cycles backward straight into collapsed group without skipping
        plain_page = context.new_page()
        plain_page.on("pageerror", lambda err: errors.append(f"plain pageerror: {err}"))
        plain_page.goto(f"http://127.0.0.1:{port}/README.md", wait_until="networkidle")
        plain_page.wait_for_selector("#left-pin-dock-shadow-host", state="attached", timeout=8000)
        plain_page.wait_for_timeout(200)

        web_tab_info = sp_page.evaluate("""async ({ groupId }) => {
            const grpTabs = (await chrome.tabs.query({ groupId })).sort((a, b) => a.index - b.index);
            const lastGrpTab = grpTabs[grpTabs.length - 1];
            const allTabs = await chrome.tabs.query({ windowId: lastGrpTab.windowId });
            const plainTab = allTabs.find((t) => (t.url || '').includes('/README.md'));
            if (plainTab) {
                await chrome.tabs.move(plainTab.id, { index: lastGrpTab.index + 1 });
                await chrome.tabs.update(plainTab.id, { active: true });
            }
            return { plainTabId: plainTab?.id ?? null, lastGrpTabId: lastGrpTab.id };
        }""", {"groupId": cycle_prep["groupId"]})
        plain_page.bring_to_front()
        plain_page.wait_for_timeout(150)
        plain_page.keyboard.press("Alt+PageUp")
        plain_page.wait_for_timeout(500)
        after_web_shortcut = opt_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id, activeGroupId: active?.groupId };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_web_shortcut["activeId"] == web_tab_info["lastGrpTabId"], f"Expected Alt+PageUp from webpage to enter collapsed group tab {web_tab_info['lastGrpTabId']}: {after_web_shortcut}"
        assert after_web_shortcut["collapsed"] is True, f"Expected collapsed top group to remain collapsed on webpage shortcut: {after_web_shortcut}"

        # Verify Ctrl+Tab / Ctrl+Shift+Tab native collapsed-group skip override (vs mouse click without Control)
        skip_setup = sp_page.evaluate("""async ({ groupId }) => {
            const grpTabs = (await chrome.tabs.query({ groupId })).sort((a, b) => a.index - b.index);
            const firstGrpTab = grpTabs[0];
            const lastGrpTab = grpTabs[grpTabs.length - 1];
            const allTabs = await chrome.tabs.query({ windowId: firstGrpTab.windowId });
            const plainTab = allTabs.find((t) => (t.url || '').includes('/README.md'));
            const optTab = allTabs.find((t) => (t.url || '').includes('/options/options.html'));
            // Position plainTab right BEFORE collapsed group and optTab right AFTER collapsed group
            await chrome.tabs.move(plainTab.id, { index: firstGrpTab.index });
            const refreshedGrp = (await chrome.tabs.query({ groupId })).sort((a, b) => a.index - b.index);
            await chrome.tabs.move(optTab.id, { index: refreshedGrp[refreshedGrp.length - 1].index + 1 });
            await chrome.tabs.update(plainTab.id, { active: true });
            return {
                windowId: firstGrpTab.windowId,
                plainTabId: plainTab.id,
                optTabId: optTab.id,
                firstGrpTabId: refreshedGrp[0].id,
                lastGrpTabId: refreshedGrp[refreshedGrp.length - 1].id
            };
        }""", {"groupId": cycle_prep["groupId"]})
        plain_page.bring_to_front()
        plain_page.wait_for_timeout(200)

        # 1) Direct jump WITHOUT Control modifier (mouse click simulation) MUST NOT hijack into collapsed group
        sp_page.evaluate("async ({ id }) => { await chrome.tabs.update(id, { active: true }); }", {"id": skip_setup["optTabId"]})
        plain_page.wait_for_timeout(300)
        no_ctrl_active = opt_page.evaluate("""async ({ windowId }) => {
            const tabs = await chrome.tabs.query({ windowId });
            const active = tabs.find((t) => t.active);
            return { activeId: active?.id, tabs: tabs.map((t) => ({ id: t.id, index: t.index, groupId: t.groupId, title: t.title, active: t.active })) };
        }""", {"windowId": skip_setup["windowId"]})
        assert no_ctrl_active["activeId"] == skip_setup["optTabId"], f"Expected non-Ctrl jump to stay on optTab {skip_setup['optTabId']} (skip_setup={skip_setup}), got {no_ctrl_active}"

        # 2) Forward Ctrl+Tab skip simulation (Control down on plain_page + Chrome jumps plainTab -> optTab skipping PinnedTopTest)
        sp_page.evaluate("async ({ id }) => { await chrome.tabs.update(id, { active: true }); }", {"id": skip_setup["plainTabId"]})
        plain_page.bring_to_front()
        plain_page.wait_for_timeout(200)
        plain_page.keyboard.down("Control")
        plain_page.wait_for_timeout(80)
        sp_page.evaluate("async ({ id }) => { await chrome.tabs.update(id, { active: true }); }", {"id": skip_setup["optTabId"]})
        plain_page.wait_for_timeout(80)
        plain_page.keyboard.up("Control")
        plain_page.wait_for_timeout(450)
        after_ctrl_skip = opt_page.evaluate("""async ({ groupId, windowId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"], "windowId": skip_setup["windowId"]})
        assert after_ctrl_skip["activeId"] == skip_setup["firstGrpTabId"], f"Expected Ctrl+Tab skip recovery to enter collapsed first tab {skip_setup['firstGrpTabId']}: {after_ctrl_skip}"
        assert after_ctrl_skip["collapsed"] is True, f"Expected collapsed top group to remain collapsed after Ctrl+Tab skip recovery: {after_ctrl_skip}"

        # 3) Backward Ctrl+Shift+Tab skip simulation (Shift+Control hint + Chrome jumps optTab -> plainTab skipping PinnedTopTest)
        sp_page.evaluate("async ({ id }) => { await chrome.tabs.update(id, { active: true }); }", {"id": skip_setup["optTabId"]})
        opt_page.bring_to_front()
        opt_page.wait_for_timeout(200)
        opt_page.evaluate("() => chrome.runtime.sendMessage({ type: 'NATIVE_NAV_HINT', held: true, dirHint: -1 })")
        opt_page.wait_for_timeout(60)
        sp_page.evaluate("async ({ id }) => { await chrome.tabs.update(id, { active: true }); }", {"id": skip_setup["plainTabId"]})
        opt_page.wait_for_timeout(450)
        after_ctrl_shift_skip = opt_page.evaluate("""async ({ groupId, windowId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"], "windowId": skip_setup["windowId"]})
        assert after_ctrl_shift_skip["activeId"] == skip_setup["lastGrpTabId"], f"Expected Ctrl+Shift+Tab backward skip recovery to enter last tab {skip_setup['lastGrpTabId']}: {after_ctrl_shift_skip}"
        assert after_ctrl_shift_skip["collapsed"] is True, f"Expected collapsed top group to remain collapsed after Ctrl+Shift+Tab skip recovery: {after_ctrl_shift_skip}"

        assert not errors, f"Real extension errors detected: {errors}"
        context.close()
    print("   -> Real unpacked MV3 extension verification passed with 0 errors!")


if __name__ == "__main__":
    srv, port = start_server()
    try:
        verify_demo_ui(port)
        verify_real_extension(port)
    finally:
        srv.shutdown()
    print("ALL E2E CHECKS PASSED!")
