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

        mid_nav_geom = page.evaluate("""() => {
            const top = document.querySelector('[data-pane="top"]')?.getBoundingClientRect();
            const bar = document.querySelector('[data-role="active-bar"]')?.getBoundingClientRect();
            const bot = document.querySelector('[data-pane="bottom"]')?.getBoundingClientRect();
            const scopeBtn = document.querySelector('[data-action="toggle-cycle-current-group"]')?.getBoundingClientRect();
            const prevBtn = document.querySelector('[data-action="prev-tab"]')?.getBoundingClientRect();
            const nextBtn = document.querySelector('[data-action="next-tab"]')?.getBoundingClientRect();
            const locateBtn = document.querySelector('[data-action="locate-active"]')?.getBoundingClientRect();
            return { top, bar, bot, scopeBtn, prevBtn, nextBtn, locateBtn };
        }""")
        assert mid_nav_geom["top"]["bottom"] <= mid_nav_geom["bar"]["top"] + 1, f"Expected active-bar below top pane: {mid_nav_geom}"
        assert mid_nav_geom["bar"]["bottom"] <= mid_nav_geom["bot"]["top"] + 1, f"Expected active-bar above bottom pane: {mid_nav_geom}"
        for btn_name in ("scopeBtn", "prevBtn", "nextBtn", "locateBtn"):
            b = mid_nav_geom[btn_name]
            assert b["height"] >= 42, f"Expected doubled button height >= 42px for {btn_name}: {b}"
            assert b["right"] <= mid_nav_geom["bar"]["right"] + 1, f"Expected {btn_name} to fit inside bar: {b} vs {mid_nav_geom['bar']}"
        assert mid_nav_geom["prevBtn"]["width"] >= 42 and mid_nav_geom["nextBtn"]["width"] >= 42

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

        # 9. Prev/Next tab buttons and shortcuts step inside collapsed Chrome group 20, auto-expand on top bar, and auto-collapse after timeout
        page.evaluate("""() => {
            const { mockStore, emit } = window.__lpdSim;
            mockStore.pinnedGroupMeta['cg_20'] = { ...(mockStore.pinnedGroupMeta['cg_20'] || {}), leftZone: 'collapsed' };
            mockStore.tabs.forEach((t) => { t.active = (t.id === 201); });
            emit();
        }""")
        page.wait_for_timeout(120)
        assert "已收合群組" in page.locator('[data-role="active-badge"]').inner_text()
        assert "擴充功能開發 (已摺疊)" in page.locator("#sim-tabstrip").inner_text()
        assert "擴充功能" in page.locator('[data-zone-role="collapsed"]').inner_text()

        page.keyboard.press("Alt+PageDown")
        page.wait_for_timeout(120)
        cur_after_pgdn = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_pgdn == 202, f"Expected Alt+PageDown to step inside collapsed group to 202, got {cur_after_pgdn}"
        sim_strip_text = page.locator("#sim-tabstrip").inner_text()
        assert "擴充功能開發 (已摺疊)" not in sim_strip_text and "擴充功能開發" in sim_strip_text, (
            f"Expected cycling into group 20 to auto-expand top strip: {sim_strip_text!r}"
        )
        cg20_zone = page.evaluate("() => window.__lpdSim.mockStore.pinnedGroupMeta['cg_20']?.leftZone")
        assert cg20_zone == "collapsed" and "擴充功能" in page.locator('[data-zone-role="collapsed"]').inner_text(), (
            f"Expected Left Sidebar collapsed zone assignment to stay preserved during top temp expand, got {cg20_zone!r}"
        )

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
        assert "擴充功能開發 (已摺疊)" not in page.locator("#sim-tabstrip").inner_text()

        # Toggle "只在目前群組內巡迴" ON via active-bar switch and verify wrapping strictly inside group 20
        scope_btn = page.locator('[data-action="toggle-cycle-current-group"]')
        assert scope_btn.get_attribute("aria-pressed") == "false"
        scope_btn.click()
        page.wait_for_timeout(100)
        assert scope_btn.get_attribute("aria-pressed") == "true"

        page.locator('[data-action="prev-tab"]').click()
        page.wait_for_timeout(120)
        cur_group_wrap_back = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_group_wrap_back == 203, f"Expected currentGroupOnly prev from 201 to wrap to 203 inside group 20, got {cur_group_wrap_back}"

        page.locator('[data-action="next-tab"]').click()
        page.wait_for_timeout(120)
        cur_group_wrap_fwd = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_group_wrap_fwd == 201, f"Expected currentGroupOnly next from 203 to wrap to 201 inside group 20, got {cur_group_wrap_fwd}"

        # Sync check with settings drawer switch: turn OFF currentGroupOnly and confirm cycling can exit group 20 again
        page.click('[data-action="toggle-settings"]')
        page.wait_for_selector('[data-role="settings-drawer"]:not([hidden])')
        assert page.locator('[data-check-key="cycleCurrentGroupOnly"]').is_checked()
        group_switch = page.locator('.lpd-switch:has([data-check-key="cycleCurrentGroupOnly"])')
        group_switch.scroll_into_view_if_needed()
        group_switch.click()
        page.wait_for_timeout(100)
        assert not page.locator('[data-check-key="cycleCurrentGroupOnly"]').is_checked()
        assert scope_btn.get_attribute("aria-pressed") == "false"

        assert "10 秒" in page.locator('[data-val-for="cycleTempExpandSeconds"]').inner_text()
        page.locator('[data-num-key="cycleTempExpandSeconds"]').fill("1")
        page.locator('[data-num-key="cycleTempExpandSeconds"]').dispatch_event("input")
        assert "1 秒" in page.locator('[data-val-for="cycleTempExpandSeconds"]').inner_text()
        page.locator('.lpd-settings-header [data-action="toggle-settings"]').click()

        page.locator('[data-action="prev-tab"]').click()
        page.wait_for_timeout(120)
        cur_after_cross = page.evaluate("() => window.__lpdSim.mockStore.tabs.find((t) => t.active)?.id")
        assert cur_after_cross == 4, f"Expected multi-group prev from 201 to exit group 20 to 4, got {cur_after_cross}"

        # Restore tab 201 and test auto-collapse after 1s timeout
        page.locator('[data-action="next-tab"]').click()
        page.wait_for_timeout(150)
        assert "擴充功能開發 (已摺疊)" not in page.locator("#sim-tabstrip").inner_text()
        page.wait_for_timeout(1300)
        assert "擴充功能開發 (已摺疊)" in page.locator("#sim-tabstrip").inner_text(), (
            "Expected top group to auto-collapse back after 1s timeout in demo"
        )
        assert "擴充功能" in page.locator('[data-zone-role="collapsed"]').inner_text()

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

        real_mid_geom = sp_page.evaluate("""() => {
            const top = document.querySelector('[data-pane="top"]')?.getBoundingClientRect();
            const bar = document.querySelector('[data-role="active-bar"]')?.getBoundingClientRect();
            const bot = document.querySelector('[data-pane="bottom"]')?.getBoundingClientRect();
            const prevBtn = document.querySelector('[data-action="prev-tab"]')?.getBoundingClientRect();
            const nextBtn = document.querySelector('[data-action="next-tab"]')?.getBoundingClientRect();
            const locateBtn = document.querySelector('[data-action="locate-active"]')?.getBoundingClientRect();
            return { top, bar, bot, prevBtn, nextBtn, locateBtn };
        }""")
        assert real_mid_geom["top"]["bottom"] <= real_mid_geom["bar"]["top"] + 1
        assert real_mid_geom["bar"]["bottom"] <= real_mid_geom["bot"]["top"] + 1
        assert real_mid_geom["prevBtn"]["height"] >= 42 and real_mid_geom["nextBtn"]["height"] >= 42 and real_mid_geom["locateBtn"]["height"] >= 42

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
        before_cycle = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            return { collapsed: grp.collapsed };
        }""", {"groupId": cycle_prep["groupId"]})
        assert before_cycle["collapsed"] is True, f"Expected direct activation without cycling to keep top group collapsed: {before_cycle}"

        sp_page.locator('[data-action="next-tab"]').click()
        sp_page.wait_for_timeout(450)
        after_next = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_next["activeId"] == cycle_prep["secondId"], f"Expected next-tab to step inside collapsed group to {cycle_prep['secondId']}: {after_next}"
        assert after_next["collapsed"] is False, f"Expected next-tab to auto-expand top group: {after_next}"

        sp_page.locator('[data-action="prev-tab"]').click()
        sp_page.wait_for_timeout(450)
        after_prev = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_prev["activeId"] == cycle_prep["firstId"], f"Expected prev-tab to step back to {cycle_prep['firstId']}: {after_prev}"
        assert after_prev["collapsed"] is False, f"Expected prev-tab to keep top group auto-expanded: {after_prev}"

        # Enable "只在目前群組內巡迴" in real Side Panel and verify wrapping within PinnedTopTest only
        real_scope_btn = sp_page.locator('[data-action="toggle-cycle-current-group"]')
        assert real_scope_btn.get_attribute("aria-pressed") == "false"
        real_scope_btn.click()
        sp_page.wait_for_timeout(150)
        assert real_scope_btn.get_attribute("aria-pressed") == "true"

        sp_page.locator('[data-action="prev-tab"]').click()
        sp_page.wait_for_timeout(450)
        after_group_wrap_back = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_group_wrap_back["activeId"] == cycle_prep["lastId"], (
            f"Expected currentGroupOnly prev from first tab to wrap to lastId {cycle_prep['lastId']}: {after_group_wrap_back}"
        )
        assert after_group_wrap_back["collapsed"] is False

        sp_page.locator('[data-action="next-tab"]').click()
        sp_page.wait_for_timeout(450)
        after_group_wrap_fwd = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_group_wrap_fwd["activeId"] == cycle_prep["firstId"], (
            f"Expected currentGroupOnly next from last tab to wrap to firstId {cycle_prep['firstId']}: {after_group_wrap_fwd}"
        )

        # Turn OFF via settings switch inside real Side Panel and confirm scope button syncs
        sp_page.click('[data-action="toggle-settings"]')
        sp_page.wait_for_selector('[data-role="settings-drawer"]:not([hidden])')
        assert sp_page.locator('[data-check-key="cycleCurrentGroupOnly"]').is_checked()
        real_group_switch = sp_page.locator('.lpd-switch:has([data-check-key="cycleCurrentGroupOnly"])')
        real_group_switch.scroll_into_view_if_needed()
        real_group_switch.click()
        sp_page.wait_for_timeout(150)
        assert not sp_page.locator('[data-check-key="cycleCurrentGroupOnly"]').is_checked()
        assert real_scope_btn.get_attribute("aria-pressed") == "false"

        assert "10 秒" in sp_page.locator('[data-val-for="cycleTempExpandSeconds"]').inner_text()
        sp_page.locator('[data-num-key="cycleTempExpandSeconds"]').fill("1")
        sp_page.locator('[data-num-key="cycleTempExpandSeconds"]').dispatch_event("input")
        sp_page.wait_for_timeout(150)
        assert "1 秒" in sp_page.locator('[data-val-for="cycleTempExpandSeconds"]').inner_text()
        sp_page.locator('.lpd-settings-header [data-action="toggle-settings"]').click()

        sp_page.locator('[data-action="next-tab"]').click()
        sp_page.wait_for_timeout(450)
        mid_cycle = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            return { collapsed: grp.collapsed };
        }""", {"groupId": cycle_prep["groupId"]})
        assert mid_cycle["collapsed"] is False, f"Expected group still expanded within 1s window: {mid_cycle}"

        # Switching to another tab inside the temp-expanded group resets the 1s countdown
        sp_page.evaluate("""async ({ firstId }) => {
            await chrome.tabs.update(firstId, { active: true });
        }""", {"firstId": cycle_prep["firstId"]})
        sp_page.wait_for_timeout(750)
        after_refresh = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            return { collapsed: grp.collapsed };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_refresh["collapsed"] is False, f"Expected inner tab activation to refresh countdown before expiry: {after_refresh}"

        # After 1s inactivity expires, Chrome top group must auto-collapse back
        sp_page.wait_for_timeout(700)
        after_expire = sp_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            return { collapsed: grp.collapsed };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_expire["collapsed"] is True, f"Expected top group to auto-collapse after 1s timeout: {after_expire}"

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

        # Verify webpage keyboard shortcut Alt+PageUp cycles backward straight into collapsed group, auto-expands, then auto-collapses after 1s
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
        plain_page.wait_for_timeout(450)
        after_web_shortcut = opt_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            const [active] = await chrome.tabs.query({ windowId: grp.windowId, active: true });
            return { collapsed: grp.collapsed, activeId: active?.id, activeGroupId: active?.groupId };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_web_shortcut["activeId"] == web_tab_info["lastGrpTabId"], f"Expected Alt+PageUp from webpage to enter collapsed group tab {web_tab_info['lastGrpTabId']}: {after_web_shortcut}"
        assert after_web_shortcut["collapsed"] is False, f"Expected webpage shortcut to auto-expand group on top: {after_web_shortcut}"

        plain_page.wait_for_timeout(950)
        after_web_expire = opt_page.evaluate("""async ({ groupId }) => {
            const grp = await chrome.tabGroups.get(groupId);
            return { collapsed: grp.collapsed };
        }""", {"groupId": cycle_prep["groupId"]})
        assert after_web_expire["collapsed"] is True, f"Expected top group to auto-collapse after 1s webpage shortcut timeout: {after_web_expire}"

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
