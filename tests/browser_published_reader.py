"""Published seed end-to-end route and full-page pixel preservation regression.

Use only hash-pinned public seed PDFs. No app page contents or images are uploaded.
Runs against same-origin test HTTP server and the pinned PDF.js browser bundle.
"""
import hashlib
import json
import re
import threading
import unicodedata
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright
from browser_reader_quality import LocalPdfHandler, open_pdf, ROOT

CORPUS = ROOT / "benchmarks" / "published"
ENTRIES = json.loads((CORPUS / "seed-manifest.json").read_text())
SOURCES = {e["id"]: CORPUS / e["file"] for e in ENTRIES}
CASES = {
    "alice": [(25, "source"), (26, "source")],
    "atlas-map": [(3, "source")],
    "nist": [(4, "prose"), (16, "source")],
    "income": [(9, "source")],
    "fed": [(34, "source"), (43, "source")],
    "speech": [(22, "prose")],
}
MOBILE_CASES = {"atlas-map": [(3, "source")], "income": [(9, "source")],
                "nist": [(4, "prose")], "speech": [(22, "prose")]}

class SeedHandler(LocalPdfHandler):
    def do_GET(self):
        match = re.fullmatch(r"/__published/([a-z0-9-]+)\.pdf", urlparse(self.path).path)
        if match and match[1] in SOURCES:
            self._send(200, SOURCES[match[1]].read_bytes(), "application/pdf")
            return
        super().do_GET()

def norm(text):
    return " ".join(unicodedata.normalize("NFC", text).split())

def verify_sources():
    for e in ENTRIES:
        path = SOURCES[e["id"]]
        with path.open("rb") as handle:
            assert hashlib.file_digest(handle, "sha256").hexdigest() == e["sha256"], e["id"]
        assert path.stat().st_size == e["bytes"], e["id"]

def target_section(page, number):
    page.locator("#pdfPageInput").fill(str(number))
    page.locator("#pdfPageInput").press("Enter")
    section = page.locator(f'#pdfReflowContent .pdf-reflow-page[data-page="{number}"][data-rendered="true"]')
    # Lazy extraction can replace a section between locating it and scrolling
    # it. Poll fresh DOM state atomically; never keep a detached ElementHandle.
    page.wait_for_function("""number => {
        const viewport=document.querySelector('#pdfViewport');
        const section=document.querySelector('#pdfReflowContent .pdf-reflow-page[data-page="'+number+'"]');
        if(!viewport||!section)return false;
        // Rendered prose wrappers use display:contents; their visible
        // descendant, not the zero-sized wrapper, is the reading anchor.
        const anchor=section.dataset.flow==='prose'?section.querySelector('.pdf-reflow-paragraph'):section;
        if(!anchor)return false;
        const r=anchor.getBoundingClientRect(),v=viewport.getBoundingClientRect();
        const within=r.height>0&&r.bottom>v.top&&r.top<v.bottom;
        if(within&&section.dataset.rendered==='true')return true;
        if(!within&&r.height>0)viewport.scrollTop+=r.top-v.top-12;
        return false;
    }""", arg=number)
    section.wait_for(state="attached")
    return section

def verify_prose(section, id, number):
    # Omit only UI source-reference buttons, and allow redundant running
    # headers/folios to be suppressed by the existing running-matter logic.
    paragraphs = section.locator(".pdf-reflow-paragraph").evaluate_all("""els => els.map(el => {
        const clone=el.cloneNode(true); clone.querySelectorAll('button').forEach(b=>b.remove());
        return clone.textContent;
    })""")
    actual = [norm(p) for p in paragraphs]
    reference = (CORPUS / "references" / f"{id}-p{number}.txt").read_text()
    expected = [norm(p) for p in re.split(r"\n\s*\n", reference.strip())]
    body = expected[1:] if id == "speech" else expected[2:8] + [expected[-1]]
    indices = [actual.index(p) for p in body]
    assert indices == sorted(set(indices)), (id, number, "wrong order")
    assert all(actual.count(p) == 1 for p in body), (id, number, "duplicated block")
    assert section.locator(".pdf-smart-fallback,.pdf-reading-figure").count() == 0
    if id == "nist":
        note = section.locator(".pdf-reflow-margin-note")
        assert note.count() == 1 and expected[-1] in norm(note.inner_text())
    return {"bodyBlocks": len(body), "exactBodyBlocks": len(body)}

def verify_source(section, id, number):
    assert section.locator(".pdf-smart-fallback").count() == 1
    assert section.locator(".pdf-reading-figure").count() == 1
    canvas = section.locator(f'canvas[aria-label="Original PDF page {number}"]')
    canvas.wait_for(state="visible", timeout=60000)
    # Compare downsampled full-page pixels with an independently rendered
    # source page at the same PDF.js viewport. This catches cropping, empty
    # canvases, and wrong-page rendering; it is not human visual grading.
    stats = canvas.evaluate("""async (actual, {id, number}) => {
        const sample = c => {
            const s=document.createElement('canvas');s.width=128;s.height=128;
            const ctx=s.getContext('2d',{willReadFrequently:true});ctx.drawImage(c,0,0,128,128);
            return ctx.getImageData(0,0,128,128).data;
        };
        const actualPixels=sample(actual), actualWidth=actual.width, actualHeight=actual.height;
        const pdfjs=await import('/vendor/pdfjs/pdf.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/pdf.worker.mjs';
        const response=await fetch('/__published/'+id+'.pdf');
        if(!response.ok)throw Error('Source request failed');
        const task=pdfjs.getDocument({data:new Uint8Array(await response.arrayBuffer()),isEvalSupported:false,useSystemFonts:true,fontExtraProperties:true,maxImageSize:40000000,stopAtErrors:false,verbosity:0});
        try{
            const doc=await task.promise, p=await doc.getPage(number),base=p.getViewport({scale:1});
            const scale=Math.min(2,1400/Math.max(1,base.width),Math.sqrt(5000000/Math.max(1,base.width*base.height)));
            const viewport=p.getViewport({scale}), expected=document.createElement('canvas');
            expected.width=Math.max(1,Math.ceil(viewport.width));expected.height=Math.max(1,Math.ceil(viewport.height));
            await p.render({canvas:expected,canvasContext:expected.getContext('2d'),viewport,transform:[1,0,0,1,0,0]}).promise;
            const reference=sample(expected);
            let equal=0, nonwhite=0;
            for(let i=0;i<reference.length;i+=4){
                if(Math.max(...[0,1,2,3].map(j=>Math.abs(reference[i+j]-actualPixels[i+j])))<=2)equal++;
                if(Math.min(actualPixels[i],actualPixels[i+1],actualPixels[i+2])<245&&actualPixels[i+3]>0)nonwhite++;
            }
            return {similarity:equal/(reference.length/4),nonwhite,actualWidth,actualHeight,expectedWidth:expected.width,expectedHeight:expected.height};
        }finally{await task.destroy();}
    }""", {"id": id, "number": number})
    assert stats["actualWidth"] == stats["expectedWidth"] and stats["actualHeight"] == stats["expectedHeight"], stats
    assert stats["nonwhite"] > 20, (id, number, stats)
    assert stats["similarity"] >= .995, (id, number, stats)
    return stats

def main():
    verify_sources()
    server = ThreadingHTTPServer(("127.0.0.1", 0), SeedHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    report = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            for viewport, cases in [({"width":1365,"height":900}, CASES), ({"width":390,"height":844}, MOBILE_CASES)]:
                for id, pages in cases.items():
                    context = browser.new_context(viewport=viewport, service_workers="block")
                    try:
                        page = context.new_page()
                        page.set_default_timeout(90000)
                        page.goto(f"http://127.0.0.1:{server.server_port}/", wait_until="domcontentloaded")
                        page.wait_for_function("Boolean(window.FolioPDFLibrary && window.FolioImport)")
                        open_pdf(page, SOURCES[id])
                        for number, route in pages:
                            print(f"Checking {id} PDF page {number} at {viewport['width']} px",flush=True)
                            section=target_section(page, number)
                            evidence=verify_prose(section,id,number) if route=="prose" else verify_source(section,id,number)
                            row={"id":id,"page":number,"viewport":viewport,"route":route,**evidence}
                            print(json.dumps(row),flush=True)
                            report.append(row)
                    finally:
                        context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        (CORPUS / "browser-probe-report.json").write_text(json.dumps({"scope":"Published seed browser routes; provisional exact body blocks and same-renderer full-page pixel checks, not human certification","results":report},indent=2)+"\n")
    assert len(report)==13, len(report)

if __name__ == "__main__":
    main()
