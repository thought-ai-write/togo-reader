"""End-to-end reading regression on the built application and installed PDF.js.
Run npm run build:imports, npm run benchmark:pdf, then this file.
Requires Python Playwright and Chromium. No remote PDF.js CDN is needed.
"""
import sys
import threading
from pathlib import Path
from http.server import ThreadingHTTPServer
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server import ReaderHandler

class LocalPdfHandler(ReaderHandler):
    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/vendor/pdfjs/pdf.mjs", "/vendor/pdfjs/pdf.worker.mjs"):
            asset = ROOT / "node_modules" / "pdfjs-dist" / "build" / path.rsplit("/", 1)[-1]
            self._send(200, asset.read_bytes(), "text/javascript; charset=utf-8")
            return
        super().do_GET()

def open_pdf(page, file):
    page.locator("#pdfFileInput").set_input_files(str(file))
    page.wait_for_function("!document.querySelector('#pdfViewport').hidden && !document.querySelector('#pdfReaderShell').hidden")
    page.wait_for_function("document.querySelector('#pdfDocumentTitle').textContent.includes(" + repr(file.stem) + ")")
    page.locator("#pdfViewMode").evaluate("(el) => {el.value='reflow';el.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.wait_for_selector('#pdfReflowContent .pdf-reflow-page[data-rendered="true"]', state="attached")
    page.wait_for_function("!document.querySelector('#pdfReflowContent').hidden")

def main():
    fixtures = ROOT / "benchmarks/generated"
    if not (fixtures / "prose-0.pdf").exists():
        raise RuntimeError("Generate benchmark fixtures before running browser tests.")
    server = ThreadingHTTPServer(("127.0.0.1", 0), LocalPdfHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}/"
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            for size in [{"width": 1365, "height": 900}, {"width": 390, "height": 844}]:
                context = browser.new_context(viewport=size, service_workers="block")
                page = context.new_page()
                page.set_default_timeout(30000)
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(url, wait_until="domcontentloaded")
                page.wait_for_function("Boolean(window.FolioPDFLibrary && window.FolioImport)")
                # Unconfigured cloud accounts never block local reading.
                page.route("**/vendor/imports/sync-config.json", lambda route: route.fulfill(json={}))
                page.locator('[data-sync-open]').first.evaluate("(el) => el.click()")
                page.wait_for_selector("#syncDisabled", state="visible")
                page.locator("[data-sync-close]").click()
                page.wait_for_selector("#readerSyncDialog", state="hidden")
                open_pdf(page, fixtures / "prose-0.pdf")
                page.wait_for_function("document.querySelector('#pdfReflowContent').textContent.includes('important patterns.')")
                assert page.locator("#pdfReaderShell .reader-first-toolbar").count() == 1
                assert page.locator("#pdfViewport").bounding_box()["height"] >= size["height"] * .75
                # Verify the rendered page really contains extracted, selectable text.
                text = page.locator("#pdfReflowContent .pdf-reflow-paragraph").all_text_contents()
                assert any("The study of trade reveals important patterns." in p for p in text), text
                open_pdf(page, fixtures / "styled-prose.pdf")
                page.wait_for_function("document.querySelector('#pdfReflowContent').textContent.includes('An italic sentence.')")
                assert "A bold sentence." in " ".join(page.locator("#pdfReflowContent .pdf-reflow-paragraph strong").all_text_contents())
                assert "An italic sentence." in " ".join(page.locator("#pdfReflowContent .pdf-reflow-paragraph em").all_text_contents())
                open_pdf(page, fixtures / "navigation-long.pdf")
                page.wait_for_function("document.querySelector('#pdfReflowContent').textContent.includes('Reading line 44')")
                page.wait_for_function("document.querySelector('#pdfViewport').scrollHeight > document.querySelector('#pdfViewport').clientHeight + 100")
                page.locator("#pdfViewport").evaluate("(el) => {el.scrollTop=0;}")
                page.locator("#pdfNextPage").click()
                page.wait_for_function("document.querySelector('#pdfViewport').scrollTop > 100")
                page.locator("#pdfPreviousPage").click()
                page.wait_for_function("document.querySelector('#pdfViewport').scrollTop < 100")
                # Book layout is opt-in and uses the same source anchors.
                page.locator('[data-pdf-panel="settings"]').first.click()
                page.locator("#pdfBookLayout").select_option("book")
                page.locator("#pdfPanelClose").click()
                page.wait_for_function("document.querySelector('#pdfViewport').classList.contains('pdf-book-active') && document.querySelector('#pdfViewport').getAttribute('aria-busy') !== 'true' && document.querySelector('#pdfViewport').scrollWidth > document.querySelector('#pdfViewport').clientWidth + 100")
                page.locator("#pdfViewport").evaluate("(el) => {el.scrollLeft=0;}")
                page.locator("#pdfNextPage").click()
                page.wait_for_function("document.querySelector('#pdfViewport').scrollLeft > 100")
                page.wait_for_function("""() => {const id=localStorage.getItem('folio-last-pdf-id-v1');const state=JSON.parse(localStorage.getItem('folio-pdf-states-v1')||'{}')[id];return state?.readingAnchor?.kind==='text' && state.readingAnchor.offset>0;}""")
                saved_column = page.locator("#pdfViewport").evaluate("(el) => Math.round(el.scrollLeft/el.clientWidth)")
                page.wait_for_function("""() => {const id=localStorage.getItem('folio-last-pdf-id-v1');const state=JSON.parse(localStorage.getItem('folio-pdf-states-v1')||'{}')[id];return state?.readingAnchor?.bookPosition?.column>0;}""")
                def resume_snapshot():
                    return page.evaluate("""() => {const v=document.querySelector('#pdfViewport');const id=localStorage.getItem('folio-last-pdf-id-v1');const state=JSON.parse(localStorage.getItem('folio-pdf-states-v1')||'{}')[id];return {mode:state?.viewMode,book:state?.settings?.bookLayout,anchor:state?.readingAnchor,active:v.classList.contains('pdf-book-active'),busy:v.getAttribute('aria-busy'),left:v.scrollLeft,width:v.clientWidth,scrollWidth:v.scrollWidth,rendered:document.querySelectorAll('#pdfReflowContent [data-rendered="true"]').length};}""")
                print("Resume before reload:", resume_snapshot(), flush=True)
                page.reload(wait_until="domcontentloaded")
                try:
                    page.wait_for_function("document.querySelector('#pdfViewport').classList.contains('pdf-book-active') && document.querySelector('#pdfViewport').getAttribute('aria-busy') !== 'true' && document.querySelector('#pdfViewport').scrollLeft > 100")
                except Exception:
                    print("Resume after failed reload:", resume_snapshot(), "page errors:", errors, flush=True)
                    raise
                assert page.locator("#pdfViewport").evaluate("(el) => Math.round(el.scrollLeft/el.clientWidth)") == saved_column
                page.locator("#pdfPreviousPage").click()
                page.wait_for_function("document.querySelector('#pdfViewport').scrollLeft < 100")
                page.locator("#readerFirstMenu summary").click()
                page.locator("#readerEnterImmersive").click()
                assert page.locator("#pdfReaderShell .reader-first-toolbar").is_hidden()
                assert page.locator("#readerExitImmersive").is_visible()
                page.locator("#readerExitImmersive").click()
                assert page.locator("#pdfReaderShell .reader-first-toolbar").is_visible()
                page.locator('[data-pdf-panel="settings"]').first.click()
                page.locator("#pdfBookLayout").select_option("continuous")
                page.locator("#pdfPanelClose").click()
                page.wait_for_function("!document.querySelector('#pdfViewport').classList.contains('pdf-book-active')")
                open_pdf(page, fixtures / "book-window.pdf")
                page.wait_for_function("document.querySelector('#pdfReflowContent').textContent.includes('Source page 1 contains')")
                page.locator('[data-pdf-panel="settings"]').first.click()
                page.locator("#pdfBookLayout").select_option("book")
                page.locator("#pdfPanelClose").click()
                page.wait_for_function("document.querySelector('#pdfViewport').classList.contains('pdf-book-active') && document.querySelector('#pdfViewport').getAttribute('aria-busy') !== 'true'")
                assert page.locator("#pdfReflowContent .pdf-reflow-page:not([data-book-outside])").count() == 6
                page.locator("#pdfPageInput").fill("7")
                page.locator("#pdfPageInput").press("Enter")
                page.wait_for_function("""() => document.querySelector('#pdfViewport').getAttribute('aria-busy') !== 'true' && document.querySelector('#pdfReflowContent .pdf-reflow-page[data-page="7"]:not([data-book-outside])')?.textContent.includes('Source page 7 contains')""")
                assert page.locator("#pdfReflowContent .pdf-reflow-page:not([data-book-outside])").count() == 1
                page.locator("#pdfPreviousPage").click()
                page.wait_for_function("document.querySelector('#pdfViewport').getAttribute('aria-busy') !== 'true' && document.querySelectorAll('#pdfReflowContent .pdf-reflow-page:not([data-book-outside])').length === 6")
                page.locator('[data-pdf-panel="settings"]').first.click()
                page.locator("#pdfBookLayout").select_option("continuous")
                page.locator("#pdfPanelClose").click()
                page.wait_for_function("!document.querySelector('#pdfViewport').classList.contains('pdf-book-active')")
                open_pdf(page, fixtures / "columns-0.pdf")
                page.wait_for_selector("#pdfReflowContent .pdf-reading-figure canvas", state="visible")
                assert page.locator("#pdfReflowContent .pdf-smart-fallback").count() > 0
                open_pdf(page, fixtures / "image-only-0.pdf")
                page.wait_for_selector("#pdfReflowContent .pdf-reading-figure canvas", state="visible")
                assert page.locator("#pdfReflowContent [data-pdf-ocr-page]").count() > 0
                assert not errors, errors
                print(f"Browser smoke passed: {size['width']}x{size['height']}", flush=True)
                context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join()

if __name__ == "__main__":
    main()
