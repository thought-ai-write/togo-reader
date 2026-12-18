"""Browser interaction smoke test for Technical PDF Mode, listening entry points,
reading queue and JSON backup/restore. Run via npm run test:browser.
Requires Python Playwright and Chromium.
"""
from pathlib import Path
import re
import shutil
import json
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / "public/index.html").read_text(encoding="utf-8")
CSS = (ROOT / "public/style.css").read_text(encoding="utf-8")
SCRIPTS = {name: (ROOT / "public" / name).read_text(encoding="utf-8") for name in [
    "technical-pdf.js", "listen-follow.js", "reading-queue.js", "backup-restore.js"
]}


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
        page.set_default_timeout(5000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_content(html, wait_until="domcontentloaded")
        page.add_style_tag(content=CSS)
        page.evaluate("""() => {
          const store = new Map();
          Object.defineProperty(window, 'localStorage', { configurable:true, value:{
            getItem:key=>store.has(key)?store.get(key):null,
            setItem:(key,value)=>store.set(key,String(value)), removeItem:key=>store.delete(key), clear:()=>store.clear(),
            key:index=>Array.from(store.keys())[index]??null, get length(){return store.size;}
          }});
          window.__store = store;
          window.__progressBooks = {
            'html:test':{id:'html:test',title:'Test Gutenberg Book',type:'html',progress:24,position:3,total:12,positionLabel:'Chapter 2',lastReadAt:Date.now(),secondsRead:300},
            'pdf:test':{id:'pdf:test',title:'Technical Paper',type:'pdf',progress:42,position:9,total:21,positionLabel:'Page 9',lastReadAt:Date.now(),secondsRead:500}
          };
          window.FolioProgress = {
            getSnapshot:()=>({books:window.__progressBooks,days:{},sessions:[],goalMinutes:20}),
            getCurrentBook:()=>window.__progressBooks['html:test'],
            formatDuration:s=>`${Math.floor((s||0)/60)} min`,
            dispatchResume:book=>window.__resumedBook=book.id
          };
          window.__speechCalls=[];
          window.FolioLanguageLearning={
            openListening:options=>window.__speechCalls.push(['open',options]), open:()=>window.__speechCalls.push(['fallback-open']),
            play:()=>window.__speechCalls.push(['play']), pause:()=>window.__speechCalls.push(['pause']),
            next:()=>window.__speechCalls.push(['next']), previous:()=>window.__speechCalls.push(['previous']), stop:()=>window.__speechCalls.push(['stop'])
          };
          
        }""")
        for script in ["technical-pdf.js", "listen-follow.js", "reading-queue.js", "backup-restore.js"]:
            page.add_script_tag(content=SCRIPTS[script])

        print("browser-phase14: booted app fixture", flush=True)
        # 1) Technical PDF analyzer and responsive compare stage render in the actual DOM.
        page.evaluate("""() => {
          const source=document.querySelector('#pdfTechnicalLayout'); source.hidden=false;
          document.querySelector('#pdfViewport').hidden=false;
          window.__proseAnalysis=window.FolioTechnicalPDF.analyze({layout:'prose',text:'A technical passage long enough to ensure the text can be reconstructed safely for reading. It has a normal paragraph structure and meaningful punctuation.',paragraphs:['A technical passage long enough to ensure the text can be reconstructed safely for reading.','It has a normal paragraph structure and meaningful punctuation.']});
          window.__tableAnalysis=window.FolioTechnicalPDF.analyze({layout:'table',text:'Variable Value Units Alpha 10 mg Beta 12 mg',paragraphs:['Variable Value Units','Alpha 10 mg','Beta 12 mg']});
        }""")
        assert page.evaluate("window.__proseAnalysis.tier") == "high"
        assert page.evaluate("window.__tableAnalysis.fallback") is True
        desktop_columns = page.locator("#pdfTechnicalLayout").evaluate("e=>({cols:getComputedStyle(e).gridTemplateColumns, display:getComputedStyle(e).display, width:e.clientWidth})")
        assert desktop_columns["cols"].count("minmax(") == 2, f"Expected side-by-side technical view on desktop: {desktop_columns}"
        page.set_viewport_size({"width":390,"height":844})
        mobile_columns = page.locator("#pdfTechnicalLayout").evaluate("e=>getComputedStyle(e).gridTemplateColumns")
        assert mobile_columns.count("minmax(") == 1, f"Expected stacked technical view on mobile, got {mobile_columns}"

        print("browser-phase14: technical view passed", flush=True)
        # 2) Expose the mobile feature tray in this isolated module fixture (app.js is not loaded here),
        # then verify Listen & Follow Along delegates to the existing speech engine.
        page.locator("#topFeatureMenu").evaluate("el => { el.classList.add('is-open'); el.setAttribute('aria-hidden', 'false'); }")
        page.locator("#listenFollowOpen").click()
        assert page.evaluate("window.__speechCalls[0][0]") == "open"
        page.evaluate("window.dispatchEvent(new CustomEvent('folio:listen-play'))")
        page.evaluate("window.dispatchEvent(new CustomEvent('folio:listen-next'))")
        assert page.evaluate("window.__speechCalls.map(x=>x[0]).join(',')") == "open,play,next"

        print("browser-phase14: listening controls passed", flush=True)
        # 3) Queue add/order/status/restore, page goal, weekly review.
        page.evaluate("document.querySelector('#modalBackdrop').hidden=false; document.querySelector('#progressModal').hidden=false")
        page.locator("#queueAddCurrent").click()
        assert "Test Gutenberg Book" in page.locator("#readingQueueList").inner_text()
        page.locator('[data-queue-action="add"][data-book-id="pdf:test"]').click()
        assert page.locator("#readingQueueList .reading-queue-item").count() == 2
        page.locator('[data-queue-action="down"][data-book-id="html:test"]').click()
        order = page.locator("#readingQueueList .reading-queue-item strong").all_inner_texts()
        assert order == ["Technical Paper", "Test Gutenberg Book"], order
        page.locator('[data-queue-action="complete"][data-book-id="pdf:test"]').click()
        assert page.locator("#readingCompletedList").get_by_text("Technical Paper").count() >= 1
        page.locator(".reading-status-details summary").click()
        page.locator('[data-queue-action="restore"][data-book-id="pdf:test"]').click()
        assert "reading" == page.evaluate("window.FolioReadingQueue.getSnapshot().statuses['pdf:test'].status")
        page.locator("#readingGoalMode").select_option("pages")
        page.locator("#readingGoalPages").fill("8")
        page.locator("#readingGoalPages").dispatch_event("change")
        page.evaluate("window.dispatchEvent(new CustomEvent('folio:progress-position',{detail:{book:{id:'pdf:test',type:'pdf'},position:9,changed:true}}))")
        page.evaluate("window.dispatchEvent(new CustomEvent('folio:progress-position',{detail:{book:{id:'pdf:test',type:'pdf'},position:10,changed:true}}))")
        assert page.evaluate("window.FolioReadingQueue.getSnapshot().goalMode") == "pages"
        assert page.locator("#weeklyActiveDays").inner_text().endswith("/ 7")

        print("browser-phase14: queue passed", flush=True)
        # 4) Actual export click -> Blob and import file -> validation preview -> merge.
        page.evaluate("""() => {
          window.__downloadName=''; window.__downloadBlob=null;
          URL.createObjectURL=blob=>{window.__downloadBlob=blob;return 'blob:phase14';}; URL.revokeObjectURL=()=>{};
          HTMLAnchorElement.prototype.click=function(){window.__downloadName=this.download;};
        }""")
        page.locator("#progressBackupExport").click()
        assert page.evaluate("window.__downloadName").endswith(".json")
        backup_text = page.evaluate("window.__downloadBlob.text()")
        backup = json.loads(backup_text)
        assert backup["product"] == "Folio Reader" and backup["schemaVersion"] == 1
        assert "folio-reading-management-v1" in backup["storage"]
        import_backup = {
            "product":"Folio Reader", "schemaVersion":1, "exportedAt":"2026-10-14T00:00:00.000Z",
            "storage":{
                "folio-reading-progress-v1":{"version":2,"books":{"html:restored":{"id":"html:restored","title":"Restored Book","type":"html","position":2,"total":8,"progress":25,"lastReadAt":123}},"days":{},"sessions":[]},
                "folio-last-pdf-id-v1":"pdf:restored",
                "folio-language-vocabulary-v1":[{"id":"vocab-1","word":"clarity","sentence":"A sentence about clarity."}]
            }
        }
        print("browser-phase14: backup export passed", flush=True)
        page.locator("#progressBackupFile").set_input_files({"name":"folio-backup.json","mimeType":"application/json","buffer":json.dumps(import_backup).encode()})
        page.wait_for_function("document.querySelector('#progressBackupPreview').hidden === false")
        assert "Validated" in page.locator("#progressBackupStatus").inner_text()
        print("browser-phase14: import preview passed", flush=True)
        page.locator("#progressBackupMerge").click()
        assert page.evaluate("JSON.parse(localStorage.getItem('folio-reading-progress-v1')).books['html:restored'].title") == "Restored Book"
        assert page.evaluate("localStorage.getItem('folio-last-pdf-id-v1')") == "pdf:restored"
        assert not errors, "Browser JavaScript errors: " + "; ".join(errors)
        print("PASS: technical compare layout/fallback, shared listen actions, queue reorder/status, page goals/weekly review, JSON export/import merge")
        browser.close()


if __name__ == "__main__":
    main()
