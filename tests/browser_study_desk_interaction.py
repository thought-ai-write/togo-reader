"""Browser-level Study Desk regression. Run: python tests/browser_study_desk_interaction.py
Requires Python Playwright and a Chromium executable (uses /usr/bin/chromium when present).
The reader scripts execute in a real DOM; only the reader bridge and browser storage are isolated.
"""
from pathlib import Path
import re
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / "public/index.html").read_text(encoding="utf-8")
CSS = (ROOT / "public/style.css").read_text(encoding="utf-8")
APP_JS = (ROOT / "public/app.js").read_text(encoding="utf-8")
STUDY_JS = (ROOT / "public/study-desk.js").read_text(encoding="utf-8")


def main():
    html = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", "", HTML, flags=re.I)
    html = re.sub(r"<link\b[^>]*>", "", html, flags=re.I)
    executable = shutil.which("chromium") or shutil.which("chromium-browser") or shutil.which("google-chrome")
    with sync_playwright() as playwright:
        launch = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage"]}
        if executable and not Path(playwright.chromium.executable_path).is_file():
            launch["executable_path"] = executable
        browser = playwright.chromium.launch(**launch)
        page = browser.new_page(viewport={"width": 1365, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_content(html, wait_until="domcontentloaded")
        page.add_style_tag(content=CSS)
        page.evaluate("""() => {
          const store = new Map();
          Object.defineProperty(window, 'localStorage', { configurable: true, value: {
            getItem: key => store.has(key) ? store.get(key) : null,
            setItem: (key, value) => store.set(key, String(value)),
            removeItem: key => store.delete(key), clear: () => store.clear()
          }});
          window.__studyStorage = store;
        }""")
        # Execute the real app controller so the primary toolbar button, modal manager,
        # reader bridge, and Study Desk are exercised together in Chromium.
        page.add_script_tag(content=APP_JS)
        page.wait_for_timeout(80)
        page.evaluate("""() => {
          window.__testDoc = { key:'html:https://www.gutenberg.org/files/77416/77416-h/77416-h.htm', type:'html', title:'Test Book', author:'Test Author', sourceUrl:'https://www.gutenberg.org/files/77416/77416-h/77416-h.htm', section:'Chapter 1' };
          const original = window.FolioReaderStudyApi || {};
          window.FolioReaderStudyApi = { ...original,
            getCurrentDocument: () => window.__testDoc,
            // Simulate stale reader code which doesn't actually open the modal.
            openStudyDesk: () => undefined,
            getSectionForBlock: () => 'Chapter 1',
            navigateToStudyEntry: () => true
          };
        }""")
        page.add_script_tag(content=STUDY_JS)

        # 1. Opening/closing works even when the reader bridge silently does nothing.
        page.locator("#studyDeskOpen").click()
        assert page.locator("#studyDeskModal").is_visible(), "Study Desk stays hidden if the bridge does not open it"
        assert "Test Book" in page.locator("#studyDocumentTitle").inner_text()
        page.locator("#studyDeskModal [data-close-modal]").click()
        assert not page.locator("#studyDeskModal").is_visible(), "Study Desk close control should close the modal"

        # 2. Real Selection API -> floating Save button -> composer with selected quotation.
        page.evaluate("""() => {
          const content = document.querySelector('#readingContent'); content.hidden = false;
          content.innerHTML = '<p data-block-id="passage-1">A selected passage should be collected reliably for research and study.</p>';
          const text = content.querySelector('p').firstChild;
          const range = document.createRange(); range.setStart(text, 2); range.setEnd(text, text.length - 1);
          const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
          content.querySelector('p').dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
        }""")
        page.wait_for_timeout(100)
        assert not page.locator("#htmlStudySelectionToolbar").is_hidden(), "Text selection toolbar did not appear"
        quote = page.locator("#htmlStudySelectionToolbar").get_attribute("data-quote")
        assert "selected passage" in quote, f"Wrong captured selection: {quote!r}"
        page.locator("#htmlStudySavePassage").click()
        page.wait_for_timeout(80)
        assert page.locator("#studyDeskModal").is_visible(), "Selecting Add to study desk did not open the workspace"
        assert not page.locator("#studyComposer").is_hidden(), "Selection was not handed into the note composer"
        assert "selected passage" in page.locator("#studyComposerQuote").inner_text()

        # 3. Each color choice visibly changes state and is saved with the passage.
        page.locator('[data-study-color="green"]').click()
        assert page.locator('[data-study-color="green"]').get_attribute("aria-checked") == "true"
        assert "color-green" in (page.locator("#studyComposerQuote").get_attribute("class") or "")
        page.locator("#studyNoteTitle").fill("Key idea")
        page.locator("#studyNoteBody").fill("Follow up on this argument.")
        page.locator("#studyComposerSave").click()
        saved = page.evaluate("JSON.parse(window.localStorage.getItem('folio-study-workspaces-v1'))")
        key = "html:https://www.gutenberg.org/files/77416/77416-h/77416-h.htm"
        assert saved[key][0]["color"] == "green", f"Green passage color was not persisted: {saved[key][0]}"
        assert page.locator(".study-entry-color-green").count() == 1, "Saved passage should retain its green color"
        assert "rgb(91, 155, 112)" in page.locator(".study-entry .study-kind-dot").first.evaluate("e => getComputedStyle(e).backgroundColor")

        # 4. Edit a pre-existing PDF annotation and persist a new color through the PDF bridge.
        page.locator("#studyDeskModal [data-close-modal]").click()
        page.evaluate("""() => {
          document.body.classList.add('pdf-mode');
          window.__pdfDoc = { key:'pdf:sample-1', id:'sample-1', type:'pdf', title:'Sample PDF', author:'', sourceUrl:'', currentPage:4, pageCount:20,
            annotations:[{id:'ann-existing', page:4, quote:'Existing PDF passage', note:'Old note', color:'yellow', createdAt:1}] };
          window.FolioPDFStudy = {
            getCurrentDocument: () => window.__pdfDoc,
            updateAnnotationNote: (id, note, label, color) => {
              const item = window.__pdfDoc.annotations.find(annotation => annotation.id === id);
              if (!item) return false;
              item.note = note; item.label = label; item.color = color; return true;
            },
            openAnnotation: () => true, navigateToPage: () => true, deleteAnnotation: () => true
          };
        }""")
        page.evaluate("window.FolioStudyDesk.open()")
        assert page.locator("#studyDocumentTitle").inner_text() == "Sample PDF"
        annotation = page.locator('[data-study-item="ann-existing"]')
        assert "study-entry-color-yellow" in (annotation.get_attribute("class") or "")
        annotation.locator('[data-study-edit="ann-existing"]').click()
        page.locator('[data-study-color="blue"]').click()
        page.locator("#studyComposerSave").click()
        assert page.evaluate("window.__pdfDoc.annotations[0].color") == "blue", "PDF annotation color change did not reach the PDF state"
        annotation = page.locator('[data-study-item="ann-existing"]')
        assert "study-entry-color-blue" in (annotation.get_attribute("class") or ""), "PDF annotation still renders in its old color"

        # 5. Export action remains functional after notes are saved.
        page.evaluate("""() => {
          window.__downloadName = ''; window.__downloadBlob = null;
          URL.createObjectURL = blob => { window.__downloadBlob = blob; return 'blob:study-test'; };
          URL.revokeObjectURL = () => {};
          HTMLAnchorElement.prototype.click = function() { window.__downloadName = this.download; };
        }""")
        page.locator("#studyExportMarkdown").click()
        assert page.evaluate("window.__downloadName").endswith("-research.md"), "Markdown export button did not initiate a download"
        assert not errors, "Browser JavaScript errors: " + "; ".join(errors)
        print("PASS: modal open/close, selected passage handoff, color selection/persistence, PDF annotation recoloring, and Markdown export")
        browser.close()


if __name__ == "__main__":
    main()
