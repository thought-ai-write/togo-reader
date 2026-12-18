import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile } from 'node:fs/promises';

const [html, app, reader, css, sw, pkg, roadmap] = await Promise.all([
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/pdf-reader.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/style.css', import.meta.url), 'utf8'),
  readFile(new URL('../public/sw.js', import.meta.url), 'utf8'),
  readFile(new URL('../package.json', import.meta.url), 'utf8'),
  readFile(new URL('../docs/reading-modes-roadmap.md', import.meta.url), 'utf8')
]);

test('HTML reader exposes Outline and Skim views with a navigable skim list', () => {
  assert.match(html, /data-html-discover-tab="outline"/);
  assert.match(html, /data-html-discover-tab="skim"/);
  assert.match(html, /id="modalSkim"/);
  assert.match(app, /function buildHtmlDiscoverItems\(\)/);
  assert.match(app, /function renderHtmlSkim\(\)/);
  assert.match(app, /data-jump-id="\$\{safeId\(item\.id\)\}"/);
  assert.match(app, /function firstSentence\(text/);
});

test('HTML search includes contextual snippets and previous/next match navigation', () => {
  assert.match(app, /function renderSearchResults\(query\)/);
  assert.match(app, /data-search-index="\$\{index\}"/);
  assert.match(app, /function navigateHtmlSearchMatch\(index, captureOrigin = false\)/);
  assert.match(html, /id="searchMatchPrevious"/);
  assert.match(html, /id="searchMatchNext"/);
  assert.match(app, /Passage \$\{htmlSearchMatchIndex \+ 1\} of \$\{htmlSearchMatches\.length\}/);
});

test('Discovery navigation preserves a return point for HTML and PDF documents', () => {
  assert.match(html, /id="discoverReturnButton"/);
  assert.match(app, /function captureHtmlDiscoverOrigin\(\)/);
  assert.match(app, /window\.scrollTo\(\{ top: Math\.max\(0, origin\.scrollY \|\| 0\), behavior: 'smooth' \}\)/);
  assert.match(reader, /function capturePdfDiscoverOrigin\(\)/);
  assert.match(reader, /function restorePdfDiscoverOrigin\(\)/);
  assert.match(reader, /folio:discover-return-pdf/);
});

test('PDF Discover has outline and skim view with original-page navigation', () => {
  assert.match(html, /<button[^>]*data-pdf-panel="discover"[^>]*>Contents and discovery<\/button>/);
  assert.match(reader, /data-pdf-discover-tab="outline"/);
  assert.match(reader, /data-pdf-discover-tab="skim"/);
  assert.match(reader, /function renderPdfDiscoverPanelContent\(\)/);
  assert.match(reader, /async function buildPdfSkimGuide\(\)/);
  assert.match(reader, /paragraphKinds/);
  assert.match(reader, /data-pdf-discover-goto=/);
  assert.match(reader, /savePdfSkimCache\(recordId, pdfSkimItems, numPages\)/);
  assert.match(reader, /data-pdf-discover-cancel/);
});

test('PDF discovery uses built-in outlines first and infers headings or reading ranges if none exist', () => {
  assert.match(reader, /pdf\.getOutline\(\)/);
  assert.match(reader, /headings inferred from page typography/);
  assert.match(reader, /kind: 'reading-range'/);
  assert.match(reader, /pdfPagePreview\(block, index \+ 1\)/);
  assert.match(reader, /folio-pdf-discovery-cache-v1/);
});

test('PDF search has contextual snippets and a floating previous/next match navigator', () => {
  assert.match(reader, /async function searchPdf\(query\)/);
  assert.match(reader, /data-pdf-search-index="\$\{index\}"/);
  assert.match(reader, /function navigatePdfSearch\(direction\)/);
  assert.match(reader, /folio:pdf-search-navigate/);
  assert.match(reader, /Match \$\{pdfSearchMatchIndex \+ 1\} of \$\{pdfSearchMatches\.length\}/);
});

test('Discovery styling supports responsive skim cards and visible, accessible navigation controls', () => {
  for (const selector of ['.discover-tabs', '.discover-skim-item', '.discover-return-wrap', '.search-match-navigator', '.pdf-discover-item', '.pdf-discover-progress-track']) {
    assert.ok(css.includes(selector), `missing discovery styling: ${selector}`);
  }
  assert.match(css, /@media\(max-width:620px\)/);
  assert.match(html, /aria-label="Search result navigation"/);
});

test('release metadata and offline shell were bumped for discovery assets', () => {
  assert.equal(JSON.parse(pkg).version, '1.16.0');
  assertCurrentShellCache(sw);
  assert.match(roadmap, /Skim & Discover/);
});
