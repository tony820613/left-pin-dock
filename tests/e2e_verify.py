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

        # Wait for MV3 service worker
        sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker", timeout=10000)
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
        sp_page.screenshot(path=str(SCRATCH_DIR / "real_sidepanel.png"))

        # Open Options page and enable In-Page Left Drawer
        opt_page = context.new_page()
        opt_page.on("pageerror", lambda err: errors.append(f"options pageerror: {err}"))
        opt_page.goto(f"chrome-extension://{ext_id}/options/options.html", wait_until="networkidle")
        assert "LeftPin Dock" in opt_page.title()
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
