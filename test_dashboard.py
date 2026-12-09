"""Browser checks: python -m unittest -v test_dashboard

Requires Playwright for Python and Microsoft Edge (or Playwright Chromium).
The app itself has no third-party dependencies.
"""

import os
import threading
import unittest
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parent
REVIEW_TIME = datetime(2026, 12, 9, 22, 8, tzinfo=timezone.utc)


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


class DashboardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT))
        )
        cls.server_thread = threading.Thread(target=cls.server.serve_forever)
        cls.server_thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}"
        cls.playwright = sync_playwright().start()
        edge = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
        options = {"executable_path": str(edge)} if edge.exists() else {}
        cls.browser = cls.playwright.chromium.launch(headless=True, **options)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()
        cls.server_thread.join()

    def setUp(self):
        self.context = self.browser.new_context(
            viewport={"width": 1440, "height": 1100}
        )
        self.page = self.context.new_page()
        self.page.clock.install(time=REVIEW_TIME)
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.goto(self.url)
        self.page.wait_for_selector(".conference-card")

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [], "Unexpected JavaScript error")

    def count(self):
        return self.page.locator(".conference-card").count()

    def test_collection_sources_and_unknown_dates(self):
        self.assertEqual(self.count(), 18)
        self.assertEqual(self.page.locator("#stat-open").inner_text(), "3")
        self.assertEqual(self.page.locator("#stat-soon").inner_text(), "1")
        self.assertTrue(self.page.evaluate("""() => {
            const ids = data.map(c => c.id);
            return new Set(ids).size === 18 && data.every(c =>
                c.sources.length && c.sources.every(s => new URL(s.url).protocol === 'https:') &&
                (!c.deadline || c.deadlineDate === c.deadline.slice(0, 10)) &&
                ((!c.start && !c.end) || c.start <= c.end) &&
                new Intl.DateTimeFormat('en', {timeZone: c.timezone})
            );
        }"""))
        self.page.locator('[data-status="unverified"]').click()
        self.assertEqual(self.count(), 9)
        self.page.locator('[data-detail="hip-us"]').first.click()
        self.assertIn("Frankfurt", self.page.locator("#detail-content").inner_text())
        self.assertIn("Next dates not announced", self.page.locator("#detail-content").inner_text())

    def test_filters_search_sort_and_empty_states(self):
        self.page.locator("#microsoft-filter").check()
        self.assertEqual(self.count(), 6)
        self.page.locator("#topic").select_option("Identity")
        self.assertEqual(self.count(), 3)
        self.page.locator("#search").fill("The Experts")
        self.assertEqual(self.count(), 1)
        self.page.locator("#clear-filters").click()
        self.page.locator('[data-status="open"]').click()
        self.assertEqual(self.count(), 3)
        self.page.locator('[data-status="upcoming"]').click()
        self.assertEqual(self.count(), 2)
        self.page.locator('[data-status="closed"]').click()
        self.assertEqual(self.count(), 4)
        self.page.locator("#clear-filters").click()
        self.page.locator("#sort").select_option("event")
        self.assertEqual(
            self.page.locator(".conference-card").first.get_attribute("data-id"),
            "bsidesseattle-2027",
        )
        self.page.locator("#sort").select_option("name")
        titles = self.page.locator(".card-title").all_inner_texts()
        self.assertEqual(titles, sorted(titles, key=str.casefold))
        self.page.locator("#search").fill("no-such-conference")
        self.assertEqual(self.count(), 0)
        self.assertTrue(self.page.locator("#empty-state").is_visible())
        self.page.locator("#empty-reset").click()
        self.assertEqual(self.count(), 18)
        self.page.locator("#search").fill("CloudSec Next")
        self.assertEqual(self.count(), 1)
        self.page.locator("#clear-filters").click()
        self.page.locator('[data-focus="Identity"]').click()
        self.assertEqual(self.page.locator("#topic").input_value(), "Identity")
        self.assertGreater(self.count(), 0)

    def test_bookmarks_notes_and_progress_survive_reload(self):
        self.page.locator('[data-save="bluehat-2027"]').click()
        self.page.locator('[data-page="saved"]').click()
        self.assertEqual(self.count(), 1)
        self.page.locator('[data-detail="bluehat-2027"]').first.click()
        self.page.locator("#proposal-progress").select_option("Drafting")
        note = '<img src=x onerror="alert(1)">\nEntra talk & a co-speaker'
        self.page.locator("#proposal-notes").fill(note)
        self.page.locator('#tracking-form button[type="submit"]').click()
        self.page.keyboard.press("Escape")
        self.page.reload()
        self.page.locator('[data-page="saved"]').click()
        self.assertEqual(self.count(), 1)
        self.assertIn("Drafting", self.page.locator(".card-footer").inner_text())
        self.page.locator('[data-detail="bluehat-2027"]').first.click()
        self.assertEqual(self.page.locator("#proposal-notes").input_value(), note)
        self.assertEqual(self.page.locator("#detail-content img").count(), 0)
        self.page.keyboard.press("Escape")
        self.page.locator('[data-save="bluehat-2027"]').click()
        self.assertTrue(self.page.locator("#empty-state").is_visible())
        self.page.locator("#empty-reset").click()
        self.assertEqual(self.count(), 18)

    def test_calendar_export_filters_deadlines_and_timezones(self):
        with self.page.expect_download() as download:
            self.page.locator("#export-button").click()
        downloaded = download.value
        text = Path(downloaded.path()).read_text(encoding="utf-8")
        self.assertEqual(downloaded.suggested_filename, "security-conference-cfps.ics")
        self.assertEqual(text.count("BEGIN:VEVENT"), 2)
        self.assertIn("DTSTART:20261215T075900Z", text)
        self.assertIn("DTSTART;VALUE=DATE:20270111", text)
        self.assertIn("DTEND;VALUE=DATE:20270112", text)
        self.assertNotIn("SUMMARY:CFP deadline: Microsoft BlueHat", text)
        self.assertEqual(text.count("BEGIN:VALARM"), 2)
        self.page.locator("#microsoft-filter").check()
        result = self.page.evaluate("buildCalendar(visibleConferences)")
        self.assertEqual(result["count"], 1)
        self.page.locator("#search").fill("BlueHat")
        self.page.locator("#export-button").click()
        self.assertIn("No known future", self.page.locator("#toast").inner_text())
        self.assertTrue(self.page.evaluate("""() => {
            const c = { ...data[0], name: 'Research, AI; café ' + '🔐'.repeat(50) };
            const result = buildCalendar([c]);
            return result.text.split('\\r\\n').every(l => new TextEncoder().encode(l).length <= 75)
                && result.text.includes('Research\\\\, AI\\\\;');
        }"""))

    def test_automatic_deadlines_and_staleness(self):
        result = self.page.evaluate("""() => {
            const item = id => data.find(c => c.id === id);
            return [
                getStatus(item('techmentor-2027'), new Date('2026-12-15T07:58:59Z')),
                getStatus(item('techmentor-2027'), new Date('2026-12-15T08:00:00Z')),
                getStatus(item('identiverse-2027'), new Date('2027-01-12T07:59:59Z')),
                getStatus(item('identiverse-2027'), new Date('2027-01-12T08:00:00Z')),
                getStatus(item('bluehat-2027'), new Date('2027-01-10T12:00:00Z')),
                getStatus(item('bluehat-2027'), new Date('2027-05-01T08:00:00Z')),
                getStatus(item('blackhat-2027'), new Date('2027-03-01T12:00:00Z')),
                getStatus(item('hip-us'), new Date('2028-01-01T00:00:00Z')),
                daysLeft(item('techmentor-2027'), new Date('2026-12-15T07:30:00Z'))
            ];
        }""")
        self.assertEqual(result, ["open", "closed", "open", "closed", "recheck", "past", "recheck", "unknown", 0])
        self.page.clock.set_system_time(datetime(2027, 1, 13, 12, tzinfo=timezone.utc))
        self.page.reload()
        self.assertEqual(self.page.locator("#stat-open").inner_text(), "0")
        self.page.locator('[data-status="unverified"]').click()
        self.assertIn("Recheck CFP", self.page.locator("#conference-grid").inner_text())

    def test_navigation_keyboard_responsiveness_and_dialogs(self):
        self.page.keyboard.press("/")
        self.assertTrue(self.page.locator("#search").evaluate("el => el === document.activeElement"))
        self.page.locator("#list-view").click()
        self.assertTrue(self.page.locator("#conference-grid").evaluate("el => el.classList.contains('list')"))
        self.page.locator('[data-page="deadlines"]').click()
        self.assertTrue(self.page.locator(".planner-intro").is_visible())
        self.page.locator("#grid-view").click()
        self.assertEqual(self.page.locator("#breadcrumb").inner_text(), "Discover")
        self.page.locator("#about-button").click()
        self.assertTrue(self.page.locator("#about-dialog").is_visible())
        self.page.keyboard.press("Escape")
        for width in [1920, 1440, 1024, 768, 390, 320]:
            self.page.set_viewport_size({"width": width, "height": 1000})
            self.assertTrue(self.page.evaluate(
                "document.documentElement.scrollWidth <= window.innerWidth"
            ), f"Horizontal overflow at width {width}")
        self.page.locator('[data-detail="techmentor-2027"]').first.click()
        self.assertTrue(self.page.locator("#detail-dialog").is_visible())
        self.assertTrue(self.page.evaluate(
            "document.documentElement.scrollWidth <= window.innerWidth"
        ))
        self.page.keyboard.press("Escape")
        if os.environ.get("CFP_SCREENSHOT_DIR"):
            directory = Path(os.environ["CFP_SCREENSHOT_DIR"])
            directory.mkdir(parents=True, exist_ok=True)
            self.page.set_viewport_size({"width": 1440, "height": 1100})
            self.page.screenshot(path=str(directory / "desktop.png"), full_page=True)
            self.page.set_viewport_size({"width": 390, "height": 844})
            self.page.screenshot(path=str(directory / "mobile.png"), full_page=True)

    def test_corrupt_storage_is_not_overwritten(self):
        self.page.evaluate("localStorage.setItem(STORAGE_KEY, '{broken')")
        self.page.reload()
        self.assertTrue(self.page.locator("#storage-warning").is_visible())
        self.page.locator('[data-save="bluehat-2027"]').click()
        self.assertEqual(self.page.evaluate("localStorage.getItem(STORAGE_KEY)"), "{broken")
        self.assertEqual(self.page.locator("#nav-saved").inner_text(), "0")

    def test_storage_write_errors_do_not_claim_success(self):
        self.page.evaluate("""() => {
            Storage.prototype.setItem = () => { throw new DOMException('Denied', 'SecurityError'); };
        }""")
        self.page.locator('[data-save="bluehat-2027"]').click()
        self.assertTrue(self.page.locator("#storage-warning").is_visible())
        self.assertIn("Could not save", self.page.locator("#toast").inner_text())
        self.assertEqual(self.page.locator("#nav-saved").inner_text(), "0")


if __name__ == "__main__":
    unittest.main()
