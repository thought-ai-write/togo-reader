"""Chromium UI tests for themes and ambience plus real audio HTTP range delivery.
Run via npm run test:browser. Requires Playwright and Chromium.
"""
from pathlib import Path
import base64
import re
import shutil
import sys
import time
import urllib.request
import subprocess
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PORT = 8876
BASE = f"http://127.0.0.1:{PORT}"
HTML = (ROOT / "public/index.html").read_text(encoding="utf-8")
CSS = (ROOT / "public/style.css").read_text(encoding="utf-8")
APP_JS = (ROOT / "public/app.js").read_text(encoding="utf-8")
AMBIENT_JS = (ROOT / "public/ambient-sound.js").read_text(encoding="utf-8")
LOFI_BYTES = (ROOT / "public/audio/folio-lofi-loop.mp3").read_bytes()


def wait_ready(process):
    for _ in range(100):
        if process.poll() is not None:
            raise RuntimeError("Folio preview server exited unexpectedly")
        try:
            with urllib.request.urlopen(BASE + "/api/health", timeout=0.5) as response:
                if response.status == 200:
                    return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError("Folio preview server did not start")


def main():
    process = subprocess.Popen([sys.executable, "server.py", "--port", str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        wait_ready(process)
        # Validate the actual local audio route including browser-style byte range requests.
        request = urllib.request.Request(BASE + "/audio/folio-lofi-loop.mp3", headers={"Range": "bytes=0-31"})
        with urllib.request.urlopen(request, timeout=3) as response:
            assert response.status == 206, f"Range request should be 206, got {response.status}"
            assert response.headers.get("Content-Range", "").startswith("bytes 0-31/"), "Missing Content-Range header"
            assert response.headers.get("Content-Type", "").startswith("audio/mpeg"), "Wrong audio MIME type"
            assert len(response.read()) == 32, "Range request returned wrong byte count"

        executable = shutil.which("chromium") or shutil.which("chromium-browser") or shutil.which("google-chrome")
        with sync_playwright() as playwright:
            launch = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"]}
            if executable and not Path(playwright.chromium.executable_path).is_file():
                launch["executable_path"] = executable
            browser = playwright.chromium.launch(**launch)
            page = browser.new_page(viewport={"width": 1365, "height": 900})
            page.set_default_timeout(6000)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            # The UI is mounted in a deterministic browser fixture. Embed the same bundled MP3 as a
            # data URL only for the media element so we can test playback despite loopback navigation
            # being blocked in some hosted test environments; the real HTTP range route is tested above.
            html = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", "", HTML, flags=re.I)
            html = re.sub(r"<link\b[^>]*>", "", html, flags=re.I)
            page.set_content(html, wait_until="domcontentloaded")
            page.add_style_tag(content=CSS)
            page.add_style_tag(content="*{transition:none!important;animation:none!important}")
            page.evaluate("""() => {
              const store = new Map();
              Object.defineProperty(window, 'localStorage', { configurable:true, value:{
                getItem:key=>store.has(key)?store.get(key):null,
                setItem:(key,value)=>store.set(key,String(value)),
                removeItem:key=>store.delete(key), clear:()=>store.clear(),
                key:index=>Array.from(store.keys())[index]??null, get length(){return store.size;}
              }});
              window.__themeAmbientStore = store;
            }""")
            page.add_script_tag(content=APP_JS)
            audio_data = "data:audio/mpeg;base64," + base64.b64encode(LOFI_BYTES).decode("ascii")
            ambient_script = AMBIENT_JS.replace("url: '/audio/folio-lofi-loop.mp3'", "url: '" + audio_data + "'")
            page.add_script_tag(content=ambient_script)
            page.wait_for_function("Boolean(window.FolioAmbient) && Boolean(window.FolioReaderStudyApi)")

            # Theme selection through the actual settings modal.
            page.locator("#settingsOpen").click()
            assert page.locator("#settingsModal").is_visible(), "Reading settings did not open"
            expected = {
                "washi": "rgb(243, 239, 229)",
                "xuan": "rgb(241, 231, 211)",
                "library": "rgb(238, 227, 204)",
                "zen": "rgb(240, 243, 238)",
                "moonlit": "rgb(27, 34, 37)",
            }
            for theme, expected_paper in expected.items():
                page.locator(f'[data-theme-choice="{theme}"]').click()
                assert page.locator("body").get_attribute("data-theme") == theme, f"Theme state did not update: {theme}"
                assert page.locator(f'[data-theme-choice="{theme}"]').get_attribute("aria-pressed") == "true"
                actual_paper = page.locator("body").evaluate("e => getComputedStyle(e).backgroundColor")
                assert actual_paper == expected_paper, f"Theme {theme} has wrong paper color: {actual_paper}"
            assert page.locator("#themeTrueBlackWrap").is_visible(), "Moonlit Ink should expose True Black"
            page.locator("#themeTrueBlack").check()
            assert page.locator("body").get_attribute("data-true-black") == "true"
            assert page.locator('meta[name="theme-color"]').get_attribute("content") == "#000000"
            page.locator(".settings-modal .modal-close").click()

            # Desktop Ambient Sound panel, URL validation/storage, and playback after an explicit click.
            page.locator("#ambientOpen").click()
            assert page.locator("#ambientPanel").is_visible(), "Ambient panel did not open on desktop"
            page.locator("#ambientAddTrack summary").click()
            page.locator("#ambientCustomName").fill("Test Stream")
            page.locator("#ambientCustomUrl").fill("http://example.com/lofi.mp3")
            page.locator("#ambientTestUrl").click()
            assert "HTTPS" in page.locator("#ambientStatus").inner_text(), "Non-HTTPS audio URL should be rejected"
            page.locator("#ambientCustomUrl").fill("https://example.com/lofi.mp3")
            page.locator("#ambientSaveUrl").click()
            assert page.locator('#ambientTrackSelect option').count() == 2, "Valid custom URL was not saved"
            assert page.locator("#ambientTrackSelect").input_value().startswith("custom-"), "Saved URL was not selected"
            page.locator("#ambientVolume").fill("12")
            assert page.locator("#ambientVolumeOutput").inner_text() == "12%"
            page.locator("#ambientTrackSelect").select_option("builtin-lofi")
            page.locator("#ambientPlay").click()
            page.wait_for_function("document.querySelector('#ambientAudio').currentSrc.startsWith('data:audio/mpeg;base64,')")
            page.wait_for_function("window.FolioAmbient.getState().playing === true")
            page.wait_for_function("document.querySelector('#ambientAudio').volume > 0")
            page.wait_for_function("document.querySelector('#ambientStatus').textContent.startsWith('Playing softly')", timeout=3000)
            page.locator("#ambientPlay").click()
            page.wait_for_function("document.querySelector('#ambientAudio').paused === true", timeout=3000)
            assert page.evaluate("window.FolioAmbient.getState().playing") is False
            page.locator("#ambientClose").click()
            assert page.locator("#ambientPanel").is_hidden()

            # Compact mobile dock and responsive display settings keep the reading viewport uncluttered.
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.locator(".mobile-dock button:not([hidden])").count() == 4, "Mobile dock should expose four core actions"
            page.locator("#dockType").click()
            assert page.locator("#settingsModal").is_visible(), "Display settings did not open from the mobile dock"
            page.locator('[data-reader-preset="kindle"]').click()
            page.locator("#wordSpacing").select_option("0.06em")
            page.locator("#letterSpacing").select_option("0.03em")
            page.locator('[data-font="palatino"]').click()
            display_state = page.evaluate("""() => ({
              settings: JSON.parse(localStorage.getItem('folio-settings-v1')),
              face: document.querySelector('#readingContent').style.getPropertyValue('--reader-font-family'),
              word: document.querySelector('#readingContent').style.getPropertyValue('--reader-word-spacing'),
              letter: document.querySelector('#readingContent').style.getPropertyValue('--reader-letter-spacing')
            })""")
            assert display_state["settings"]["font"] == "palatino", display_state
            assert display_state["word"] == "0.06em" and display_state["letter"] == "0.03em", display_state
            assert "Palatino" in display_state["face"], display_state
            page.locator("#settingsModal [data-close-modal]").click()
            assert page.locator("#settingsModal").is_hidden()
            # More reveals secondary feature actions without taking up permanent dock space.
            page.locator("#dockMore").click()
            assert page.locator("#topFeatureMenu").is_visible(), "Mobile feature menu did not open"
            page.locator("#ambientOpen").click()
            assert page.locator("#ambientPanel").is_visible(), "Ambient panel did not open from the compact mobile feature menu"
            assert page.locator("#topFeatureMenu").is_hidden(), "Feature menu should close after an action is chosen"
            panel = page.locator("#ambientPanel").bounding_box()
            assert panel and panel["width"] >= 380, f"Mobile ambient panel should use screen width: {panel}"
            assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Theme/audio controls cause horizontal overflow on mobile"
            page.locator("#ambientClose").click()
            assert not errors, "Browser JavaScript errors: " + "; ".join(errors)
            print("PASS: five themes, OLED mode, URL validation and storage, fade-in/out playback, real audio HTTP range, and responsive mobile ambience panel")
            browser.close()
    finally:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()


if __name__ == "__main__":
    main()
