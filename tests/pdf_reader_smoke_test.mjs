import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile } from 'node:fs/promises';

const [html, reader, css, serviceWorker, netlify, engine] = await Promise.all([
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/pdf-reader.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/style.css', import.meta.url), 'utf8'),
  readFile(new URL('../public/sw.js', import.meta.url), 'utf8'),
  readFile(new URL('../netlify.toml', import.meta.url), 'utf8'),
  readFile(new URL('../public/document-engine.mjs', import.meta.url), 'utf8')
]);

test('PDF import and reader controls are integrated into the existing Folio page', () => {
  for (const id of ['pdfOpenButton', 'pdfReaderShell', 'pdfFileInput', 'pdfViewport', 'pdfPages', 'pdfReflowContent', 'pdfPanelBackdrop', 'pdfViewMode', 'pdfPageInput']) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `missing PDF UI element: ${id}`);
  }
  assert.match(reader, /id="pdfSearchResults"/, 'search results panel is generated with the reader panels');
  assert.match(html, /id="importForm"/);
  assert.match(html, /src="\/app\.js"/);
  assert.match(html, /type="module" src="\/pdf-reader\.js"/);
});

test('PDF.js remains lazy-loaded and worker configuration follows the selected source', () => {
  assert.match(reader, /import\(`\$\{source\.base\}pdf\.mjs`\)/, 'loads the PDF engine from each configured source');
  assert.match(reader, /GlobalWorkerOptions\.workerSrc = `\$\{source\.base\}pdf\.worker\.mjs`/, 'worker URL matches the successful module source');
  assert.match(reader, /PDFJS_CDN_BASES = \[\s*[\s\S]*?cdn\.jsdelivr\.net[\s\S]*?unpkg\.com/, 'provides version-pinned CDN fallbacks when the Netlify proxy fails');
  assert.doesNotMatch(reader, /showLoading\(/, 'stale undefined loading helper must not return');
  assert.doesNotMatch(reader, /const naturalViewport = page\.getViewport/, 'page-frame creation must not refer to an undefined page variable');
});

test('PDF local storage, reading state, and mobile controls are present', () => {
  for (const feature of ['indexedDB.open(PDF_DB_NAME', 'cachePdfRecord(record)', 'persistPdfState()', 'function saveBookmark(', 'searchPdf(query)', 'buildReflowText()', 'IntersectionObserver']) {
    assert.ok(reader.includes(feature), `missing PDF feature: ${feature}`);
  }
  assert.match(css, /@media \(max-width: 520px\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.pdf-mobile-dock/);
});

test('service worker caches the PDF engine after use rather than precaching it for every reader', () => {
  assertCurrentShellCache(serviceWorker);
  assert.match(serviceWorker, /\/pdf-reader\.js/);
  assert.match(serviceWorker, /\/vendor\/pdfjs\/pdf\.mjs/);
  assert.match(serviceWorker, /\/vendor\/pdfjs\/pdf\.worker\.mjs/);
  assert.doesNotMatch(serviceWorker.split('self.addEventListener(\'install\'')[1]?.split('self.addEventListener(\'activate\'')[0] || '', /pdf\.worker\.mjs/, 'the heavy worker should not be precached at install');
});

test('Netlify and local server include the same-origin PDF.js endpoint', () => {
  assert.match(netlify, /from = "\/vendor\/pdfjs\/:asset"/);
  assert.match(netlify, /\.netlify\/functions\/pdfjs\?asset=:asset/);
});


test('PDF reader includes Smart Reading, extended font presets, and per-document formatting', () => {
  assert.match(html, /value="smart">Smart Reading/);
  assert.match(html, /data-pdf-panel="notes">Notes/);
  for (const font of ['literary', 'georgia', 'palatino', 'baskerville', 'garamond', 'times', 'charter', 'system', 'arial', 'verdana', 'tahoma', 'trebuchet', 'bookman', 'noto-serif', 'roboto', 'mono', 'dyslexic']) {
    assert.ok(reader.includes(`value: '${font}'`), `missing font preset ${font}`);
  }
  assert.match(reader, /settings: \{ \.\.\.pdfSettings \}/);
  assert.match(reader, /cachePdfText\(currentRecord\.id, textBlocks\)/);
});

test('PDF reader includes layout fallback, source-page links, selectable highlights, notes, and optional page OCR', () => {
  assert.match(reader, /Multi-column layout detected/);
  assert.match(reader, /data-pdf-show-original-page/);
  assert.match(reader, /data-pdf-annotation-action="highlight"/);
  assert.match(reader, /data-pdf-annotation-action="highlight-green"/);
  assert.match(reader, /data-pdf-annotation-action="highlight-blue"/);
  assert.match(reader, /pdfAnnotationForm/);
  assert.match(reader, /runOcrPage\(Number\(ocrButton\.dataset\.pdfOcrPage\)\)/);
  assert.match(reader, /Tesseract\.createWorker\('eng'/);
  assert.match(reader, /PDF_TEXT_STORE/);
  assert.match(reader, /function ensureReflowPage\(pageNumber\)/, 'reflow extraction should be viewport-driven');
  assert.match(reader, /rootMargin: '1000px 0px'/, 'nearby pages should be prepared lazily');
  assert.match(reader, /paragraphKinds/, 'extracted heading structure should be retained');
  assert.match(reader, /detectRepeatedRunningMatter/, 'repeated running headers/footers should be detected conservatively');
  assert.match(reader, /schemaVersion: 10/, 'stale text caches should be rebuilt when extraction behavior changes');
  assert.match(css, /pdf-reflow-page-pending/, 'pending pages need lightweight placeholders');
});


test('PDF text-reader shortcut reflows the currently open PDF instead of returning to the default Gutenberg book', () => {
  assert.match(html, /id="pdfReturnText"[^>]*>Read as text<\/button>/);
  const start = reader.indexOf("$('#pdfReturnText').addEventListener('click'");
  assert.notEqual(start, -1, 'the read-as-text shortcut has a click handler');
  const end = reader.indexOf("document.addEventListener('click'", start);
  const handler = reader.slice(start, end);
  assert.match(handler, /updateViewMode\('reflow'\)/, 'the shortcut must switch the active PDF to reflow mode');
  assert.doesNotMatch(handler, /setPdfMode\(false\)|\.reader-inner'\)\.hidden\s*=\s*false/, 'the shortcut must not exit PDF mode and expose the default HTML book');
});


test('Reflow joins safe PDF page continuations and removes page-sized visual interruptions', () => {
  assert.match(reader, /function shouldJoinPageBoundary\(previous, next\)/, 'page-edge text is checked before stitching');
  assert.match(reader, /pdf-continuation-before/);
  assert.match(reader, /pdf-continuation-after/);
  assert.match(reader, /pdf-inline-page-ref/, 'source-page links become quiet inline references');
  assert.match(css, /\.pdf-reflow-page\[data-flow="prose"\]\[data-rendered="true"\]\s*\{\s*display:\s*contents;/, 'ordinary PDF prose flows across original page wrappers');
  assert.match(css, /\.pdf-reflow-paragraph\.pdf-continuation-after::after\s*\{\s*content:\s*" ";/, 'a space is preserved at joined page boundaries');
  assert.match(css, /margin:\s*0 0 var\(--pdf-paragraph-gap,[^)]+\)/, 'paragraph separation is book-like rather than page-sized');
  assert.match(reader, /currentStartX = line\.x/, 'paragraph detection tracks each paragraph indent');
});

test('PDF.js proxy cap stays below buffered Netlify function limits after base64 encoding', async () => {
  const fn = await readFile(new URL('../netlify/functions/pdfjs.mjs', import.meta.url), 'utf8');
  assert.match(fn, /MAX_ASSET_BYTES = 4 \* 1024 \* 1024/);
  assert.doesNotMatch(fn, /Content-Length': String\(bytes\.byteLength\)/, 'let Netlify calculate the decoded response length');
});

test('PDF.js loader tries fallback origins and reports useful failure details', () => {
  assert.match(reader, /same-origin function/);
  assert.match(reader, /jsDelivr CDN/);
  assert.match(reader, /unpkg CDN/);
  assert.match(reader, /All PDF rendering engine sources failed/);
});

test('reflow v2 keeps embedded artwork and handles unreliable text without inventing characters', () => {
  assert.match(reader, /getOperatorList\(\)/);
  assert.match(reader, /inspectPageVisuals\(await page\.getOperatorList\(\),pdfjs\.OPS/);
  assert.match(engine, /ops\.paintImageXObject/);
  assert.match(reader, /appendReadingFigure\(section,block\.page,region/);
  assert.match(reader, /block\.corruptText/);
  assert.match(reader, /block\.vectorHeavy/);
  assert.match(reader, /usableCachedPdfPage\(block,cached\.schemaVersion,anchoredPages\)/);
  assert.match(engine, /anchoredPages\.has\(block\.page\)/);
  assert.match(reader, /block\.ocr/);
});

test('figure renderer uses a collection, not a single DOM node, to find the last paragraph',()=>assert.ok(reader.includes("const lastParagraph = $$('.pdf-reflow-paragraph:not(.pdf-figure-caption)', section).at(-1)")));

test('screen navigation and persistent anchors share the existing toolbar',()=>{assert.match(reader,/function turnReadingScreen\(direction\)/);assert.match(reader,/readingAnchor: readingAnchor/);assert.match(reader,/function restoreReadingAnchor/);assert.match(html,/id="readerFirstHistory"/);assert.match(serviceWorker,/reading-navigation\.mjs/);});

test('optional book mode uses bounded windows and a single existing reading surface',()=>{assert.match(reader,/function prepareBookWindow/);assert.match(reader,/function captureBookAnchor/);assert.match(html,/id="readerEnterImmersive"/);assert.match(html,/id="readerExitImmersive"/);assert.match(serviceWorker,/book-pagination\.mjs/);});

test('initial frame building does not consume the pending reflow resume',()=>{
  const frame=reader.slice(reader.indexOf('async function buildPageFrames()'),reader.indexOf('function reflowPageAnchor('));
  assert.match(frame,/if\(!readingReflow\(\)&&viewMode!=='technical'&&!pendingResume\)/);
  assert.match(frame,/pendingResume\|\|restoringAnchor\|\|readingReflow\(\)/);
  assert.match(reader,/if\(completed\)\{pendingResume=null;queuePositionSave\(\);\}/);
});

test('structured Docling imports remain a local module and source pages are linked by content hash',()=>{assert.match(html,/\.docx,\.html,\.htm,\.json/);assert.match(serviceWorker,/docling-import\.mjs/);assert.match(reader,/async openSource\(id,page\)/);});

test('EPUB imports share the local library and cache a lazy conversion bundle',()=>{assert.match(html,/\.pdf,\.epub,\.txt/);assert.match(html,/id="unifiedArticleMode"/);assert.match(serviceWorker,/epub-archive\.mjs/);assert.match(serviceWorker,/epub-import\.mjs/);});

test('original rendering uses a bounded shared queue',()=>{assert.match(reader,/while\(activeRenderCount<2&&renderQueue.size\)/);assert.match(reader,/renderJobs.get\(pageNumber\)===job/);assert.match(serviceWorker,/reader-performance\.mjs/);});

test('imported books use a dedicated viewport and optional screen-page controls',()=>{assert.match(html,/id="htmlBookViewport"/);assert.match(html,/id="htmlBookToggle"/);assert.match(html,/id="htmlExitImmersive"/);assert.match(serviceWorker,/text-pagination\.mjs/);});

test('imported book navigation controls are kept busy-aware across layout refreshes',()=>{assert.match(html,/id="htmlBookPrev"/);assertCurrentShellCache(serviceWorker);});
