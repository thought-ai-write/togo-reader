"""End-to-end reading regression on the built application and installed PDF.js.
Run npm run build:imports, npm run benchmark:pdf, then this file.
Requires Python Playwright and Chromium. No remote PDF.js CDN is needed.
"""
import sys
import hashlib
import io
import zipfile
import base64
import json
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

def epub_fixture(encrypted=False):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        files = {
            "META-INF/container.xml": '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
            "OPS/book.opf": '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">fixture-1</dc:identifier><dc:title>EPUB reader fixture</dc:title><dc:creator>Test author</dc:creator></metadata><manifest><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="art" href="images/pixel.png" media-type="image/png"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>',
            "OPS/one.xhtml": '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>First section</title></head><body><h1>First section</h1><p>Opening <strong>bold phrase</strong>.</p><figure><img src="images/pixel.png" alt="Local illustration"/><figcaption>Local caption</figcaption></figure><img src="https://example.invalid/no-fetch.png" alt="Remote image"/><script>window.epubScriptRan=true;</script></body></html>',
            "OPS/two.xhtml": '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Second section</title></head><body><h1>Second section</h1><p>Closing text from the second spine item.</p></body></html>',
            "OPS/images/pixel.png": base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP2kAAAAASUVORK5CYII=")
        }
        if encrypted:
            files["META-INF/encryption.xml"] = "<encryption/>"
        for name, value in files.items():
            archive.writestr(name, value, compress_type=zipfile.ZIP_DEFLATED)
    return data.getvalue()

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
                # Local structured conversion import, followed by a jump to the
                # SHA-256-matched original PDF already in this profile's library.
                source_hash = hashlib.sha256((fixtures / "image-only-0.pdf").read_bytes()).hexdigest()
                package = {
                    "format": "folio-docling-v1", "sourceSha256": source_hash,
                    "document": {"schema_name": "DoclingDocument", "version": "1.7.0",
                    "name": "Structured reader fixture", "body": {"children": [
                        {"$ref": "#/texts/0"}, {"$ref": "#/tables/0"}, {"$ref": "#/pictures/0"}, {"$ref": "#/texts/1"}]},
                    "texts": [{"label": "title", "text": "Structured heading", "prov": [{"page_no": 1}]},
                              {"label": "footnote", "text": "Source note text.", "prov": [{"page_no": 1}]}],
                    "tables": [{"prov": [{"page_no": 1}], "data": {"num_rows": 1, "num_cols": 2, "table_cells": [
                        {"start_row_offset_idx": 0, "end_row_offset_idx": 1, "start_col_offset_idx": 0,
                         "end_col_offset_idx": 2, "column_header": True, "text": "Merged table header"}]}}],
                    "pictures": [{"prov": [{"page_no": 1}], "image": {"uri": "https://example.invalid/no-fetch.png"}}]}}
                page.locator("#unifiedFile").set_input_files({
                    "name": "structured-fixture.docling.json", "mimeType": "application/json",
                    "buffer": json.dumps(package).encode("utf-8")})
                page.wait_for_selector("#readingContent .imported-table th[colspan='2']", state="visible")
                assert "Merged table header" in page.locator("#readingContent .imported-table").inner_text()
                assert page.locator("#readingContent .converted-conversion-note").count() == 1
                assert page.locator("#readingContent .converted-footnote").count() == 1
                assert page.locator("#readingContent img[src*='example.invalid']").count() == 0
                page.locator("#readingContent .converted-source-link").first.click()
                page.wait_for_function("document.body.classList.contains('pdf-mode') && document.querySelector('#pdfViewMode').value==='scroll' && document.querySelector('#pdfDocumentTitle').textContent.includes('image-only-0')")
                # Exercise a distant original-page jump and recycling on a multi-page PDF.
                window_hash = hashlib.sha256((fixtures / "book-window.pdf").read_bytes()).hexdigest()
                assert page.evaluate("(id) => window.FolioPDFLibrary.openSource(id, 1)", "pdf-" + window_hash)
                page.wait_for_selector('#pdfPages .pdf-page-frame[data-page="1"].is-rendered canvas', state="attached")
                page.locator("#pdfPageInput").fill("7")
                page.locator("#pdfPageInput").press("Enter")
                page.wait_for_selector('#pdfPages .pdf-page-frame[data-page="7"].is-rendered canvas', state="attached")
                page.wait_for_function("""() => !document.querySelector('#pdfPages .pdf-page-frame[data-page="1"] canvas')""")
                assert page.locator("#pdfPages .pdf-page-frame.is-rendering").count() <= 2
                # Keyboard focus moves to search when opening the optional shelf.
                page.locator("#pdfReaderShell [data-library-toggle]").first.click()
                page.wait_for_function("document.activeElement?.id === 'unifiedSearch'")
                page.locator("#unifiedSearch").fill("book-window")
                page.wait_for_function("""() => document.querySelector('#unifiedLibraryList').textContent.includes('book-window')""")
                page.locator("#unifiedClose").click()
                page.wait_for_selector("#unifiedLibrary", state="hidden")
                # Import real compressed EPUB bytes, preserving spine order and local art.
                page.locator("#unifiedFile").set_input_files({"name": "fixture.epub", "mimeType": "application/epub+zip", "buffer": epub_fixture()})
                page.wait_for_selector("#readingContent h1:has-text('Second section')", state="visible")
                assert page.locator("#unifiedHtmlTitle").inner_text() == "EPUB reader fixture"
                assert page.locator("#readingContent h1").all_text_contents() == ["First section", "Second section"]
                assert page.locator("#readingContent strong").inner_text() == "bold phrase"
                assert page.locator("#readingContent img[src^='data:image/png;base64,']").count() == 1
                assert page.locator("#readingContent img[src*='example.invalid']").count() == 0
                assert page.locator("#readingContent").inner_text().find("Local caption") >= 0
                assert page.evaluate("window.epubScriptRan === undefined")
                page.reload(wait_until="domcontentloaded")
                page.wait_for_selector("#readingContent h1:has-text('Second section')", state="visible")
                assert page.locator("#unifiedHtmlTitle").inner_text() == "EPUB reader fixture"
                page.locator("#unifiedFile").set_input_files({"name": "encrypted.epub", "mimeType": "application/epub+zip", "buffer": epub_fixture(True)})
                page.wait_for_function("document.querySelector('#unifiedLibraryStatus').textContent.includes('Encrypted or font-obfuscated')")
                assert page.locator("#unifiedHtmlTitle").inner_text() == "EPUB reader fixture"
                # The same imported-content reader supports actual viewport columns.
                long_text = "\\n\\n".join(f"Passage {i:03d}. " + "This sentence preserves the reading position across the page boundary. " * 7 for i in range(1, 55)).replace("\\n", "\n")
                page.locator("#unifiedFile").set_input_files({"name": "long-reading.txt", "mimeType": "text/plain", "buffer": long_text.encode("utf-8")})
                page.wait_for_function("document.querySelector('#unifiedHtmlTitle').textContent==='long-reading' && document.querySelector('#readingContent').getAttribute('aria-busy')==='false'")
                page.locator(".unified-html-toolbar details summary").click()
                page.locator("#htmlBookToggle").click()
                page.wait_for_function("""() => {const v=document.querySelector('#htmlBookViewport');return document.body.classList.contains('html-book-mode')&&v.getAttribute('aria-busy')==='false'&&v.scrollWidth>v.clientWidth*2;}""")
                def text_page_snapshot():
                    return page.evaluate("""() => {const v=document.querySelector('#htmlBookViewport');const id=localStorage.getItem('folio-last-html-id-v1');const p=JSON.parse(localStorage.getItem('folio-positions-v1')||'{}')[id];return {left:v.scrollLeft,width:v.clientWidth,height:v.clientHeight,extent:v.scrollWidth,busy:v.getAttribute('aria-busy'),counter:document.querySelector('#htmlBookCounter').textContent,previousDisabled:document.querySelector('#htmlBookPrev').disabled,windowWidth:innerWidth,layoutWidth:document.querySelector('.layout').clientWidth,mainWidth:document.querySelector('.reader-main').clientWidth,bodyClass:document.body.className,savedLayout:p?.textBookPosition?.layout,savedColumn:p?.textBookPosition?.column,anchor:p?.textAnchor?.blockId};}""")
                print("Text book initial:", text_page_snapshot(), flush=True)
                assert text_page_snapshot()["left"] < 2, "New text book did not start at first column"
                assert text_page_snapshot()["width"] >= size["width"] * .9, "Book viewport shrank to content instead of the available screen"
                page.locator("#htmlBookNext").click()
                page.wait_for_function("document.querySelector('#htmlBookViewport').scrollLeft>100")
                page.wait_for_function("""() => {const u=localStorage.getItem('folio-last-html-id-v1');const p=JSON.parse(localStorage.getItem('folio-positions-v1')||'{}')[u];return p?.readingLayout==='book'&&p.textAnchor?.blockId;}""")
                page.wait_for_function("""() => {const v=document.querySelector('#htmlBookViewport');const u=localStorage.getItem('folio-last-html-id-v1');const p=JSON.parse(localStorage.getItem('folio-positions-v1')||'{}')[u];return v.getAttribute('aria-busy')==='false'&&Math.round(v.scrollLeft/v.clientWidth)===1&&p?.textBookPosition?.column===1;}""")
                saved_column = page.locator("#htmlBookViewport").evaluate("(v)=>Math.round(v.scrollLeft/v.clientWidth)")
                print("Text book before reload:", text_page_snapshot(), flush=True)
                page.reload(wait_until="domcontentloaded")
                try:
                    page.wait_for_function("""() => {const v=document.querySelector('#htmlBookViewport');return document.body.classList.contains('html-book-mode')&&v.getAttribute('aria-busy')==='false'&&v.scrollLeft>100;}""")
                    print("Text book after reload:", text_page_snapshot(), flush=True)
                    assert page.locator("#htmlBookViewport").evaluate("(v)=>Math.round(v.scrollLeft/v.clientWidth)") == saved_column
                    assert text_page_snapshot()["width"] >= size["width"] * .9, "Restored viewport shrank to content"
                except Exception:
                    print("Text book reload failure:", text_page_snapshot(), "page errors:", errors, flush=True)
                    raise
                try:
                    page.locator("#htmlBookPrev").click()
                    page.wait_for_function("document.querySelector('#htmlBookViewport').scrollLeft<2")
                    page.wait_for_function("""() => {const v=document.querySelector('#htmlBookViewport');const u=localStorage.getItem('folio-last-html-id-v1');const p=JSON.parse(localStorage.getItem('folio-positions-v1')||'{}')[u];return v.getAttribute('aria-busy')==='false'&&v.scrollLeft<2&&p?.textBookPosition?.column===0;}""")
                except Exception:
                    print("Text book previous-page failure:", text_page_snapshot(), "page errors:", errors, flush=True)
                    raise
                # A viewport resize and repeated observer-style notifications
                # must not strand the reader in an unfinished layout.
                page.set_viewport_size({"width": size["width"] - 24, "height": size["height"] - 32})
                page.evaluate("""async () => {
                    for(let i=0;i<16;i++){
                        window.dispatchEvent(new Event('resize'));
                        await new Promise(r=>requestAnimationFrame(r));
                    }
                }""")
                page.wait_for_function("""() => {
                    const v=document.querySelector('#htmlBookViewport');
                    const u=localStorage.getItem('folio-last-html-id-v1');
                    const p=JSON.parse(localStorage.getItem('folio-positions-v1')||'{}')[u];
                    const layout=JSON.parse(p?.textBookPosition?.layout||'[]');
                    return v.getAttribute('aria-busy')==='false' && !document.querySelector('#htmlBookNext').disabled
                        && v.scrollLeft<2 && p?.textBookPosition?.column===0
                        && layout[0]===v.clientWidth && layout[1]===v.clientHeight;
                }""")
                page.locator("#htmlBookNext").click()
                page.wait_for_function("document.querySelector('#htmlBookViewport').scrollLeft>100")
                page.locator("#htmlBookPrev").click()
                page.wait_for_function("document.querySelector('#htmlBookViewport').scrollLeft<2")
                page.set_viewport_size(size)
                page.wait_for_function("""() => {
                    const v=document.querySelector('#htmlBookViewport');
                    return v.getAttribute('aria-busy')==='false' && v.scrollLeft<2;
                }""")
                page.locator(".unified-html-toolbar details summary").click()
                page.locator("#htmlEnterImmersive").click()
                page.wait_for_function("document.body.classList.contains('html-reader-immersive')")
                assert page.locator("#htmlExitImmersive").is_visible()
                page.locator("#htmlExitImmersive").click()
                page.wait_for_function("!document.body.classList.contains('html-reader-immersive') && document.querySelector('#htmlBookViewport').getAttribute('aria-busy')==='false'")
                page.locator(".unified-html-toolbar details summary").click()
                page.locator("#htmlBookToggle").click()
                page.wait_for_function("!document.body.classList.contains('html-book-mode') && document.querySelector('#htmlBookViewport').getAttribute('aria-busy')==='false'")
                assert page.locator("#readingContent p").count() == 54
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
