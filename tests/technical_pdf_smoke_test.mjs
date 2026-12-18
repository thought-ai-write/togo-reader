import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const [html, reader, helper, css, sw, server] = await Promise.all([
  readFile(new URL('public/index.html', root), 'utf8'),
  readFile(new URL('public/pdf-reader.js', root), 'utf8'),
  readFile(new URL('public/technical-pdf.js', root), 'utf8'),
  readFile(new URL('public/style.css', root), 'utf8'),
  readFile(new URL('public/sw.js', root), 'utf8'),
  readFile(new URL('server.py', root), 'utf8')
]);
function helperApi() {
  const window = {};
  vm.runInNewContext(helper, { window, document: { createElement: () => ({ className:'', textContent:'', appendChild(){} }) }, console });
  return window.FolioTechnicalPDF;
}

test('Technical PDF view has source and reconstructed panes with explicit fallback controls', () => {
  assert.match(html, /option value="technical">Technical compare/);
  for (const id of ['pdfTechnicalLayout','pdfTechnicalCanvas','pdfTechnicalTextPane','pdfTechnicalConfidence','pdfTechnicalFallbackBanner','pdfTechnicalOriginalOnly','pdfTechnicalTryText']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(reader, /async function renderTechnicalPage\(pageNumber\)/);
  const technical = reader.slice(reader.indexOf('async function renderTechnicalPage(pageNumber)'), reader.indexOf('async function extractPageText(pageNumber)'));
  assert.match(technical, /const block = await extractPageText\(pageNo\)/, 'technical comparison must use the shared page extractor');
  assert.match(reader, /extractParagraphs\(layoutContent, viewport\.width, viewport\.height, !hasAnchors\)/, 'existing annotation offsets must not be reconstructed');
  assert.match(reader, /const structured = !hasAnchors \? buildProsePage/, 'annotated pages retain legacy offsets');
  assert.match(reader, /technicalForcePages/);
  assert.match(reader, /Original page shown: \$\{analysis\.percent\}% reconstruction confidence/);
  assert.match(reader, /updateViewMode\('single'\)/);
  assert.match(css, /\.pdf-technical-layout\{[^}]*grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(css, /@media\(max-width:620px\)\{\.pdf-technical-layout\{grid-template-columns:minmax\(0,1fr\)/);
  for (const asset of ["'/technical-pdf.js'", "'/listen-follow.js'", "'/reading-queue.js'", "'/backup-restore.js'"]) assert.ok(sw.includes(asset), `missing offline asset ${asset}`);
  for (const route of ['/technical-pdf.js','/listen-follow.js','/reading-queue.js','/backup-restore.js']) assert.ok(server.includes(`"${route}"`), `local server does not serve ${route}`);
});

test('Technical layout scoring distinguishes prose, columns, tables, equations, and textless scans', () => {
  const api = helperApi();
  const prose = api.analyze({ layout:'prose', text:'A sufficiently long technical paragraph that describes a method and its result in a selectable PDF text layer. The procedure is reproducible and the results are discussed below.', paragraphs:['A sufficiently long technical paragraph that describes a method and its result in a selectable PDF text layer.','The procedure is reproducible and the results are discussed below.'] });
  assert.equal(prose.tier, 'high');
  assert.equal(prose.fallback, false);
  const columns = api.analyze({ layout:'columns', text:'Left column content with enough words to be recognized as a paragraph. Right column content with enough words to be recognized as a paragraph.', paragraphs:['Left column content with enough words to be recognized as a paragraph.','Right column content with enough words to be recognized as a paragraph.'] });
  assert.ok(columns.percent < prose.percent);
  assert.equal(columns.tier, 'medium');
  const table = api.analyze({ layout:'table', text:'Variable Result Units\nAlpha 14.2 mg\nBeta 9.8 mg', paragraphs:['Variable Result Units','Alpha 14.2 mg','Beta 9.8 mg'] });
  assert.equal(table.fallback, true, 'table-like text should default to original-page verification');
  const math = api.analyze({ layout:'prose', text:'Equation (2): x = ∑(aᵢ / √n) ± ε. The result follows the formal definition and is applied to the model.', paragraphs:['Equation (2): x = ∑(aᵢ / √n) ± ε.','The result follows the formal definition and is applied to the model.'] });
  assert.ok(math.elementHints.includes('equations'));
  const scan = api.analyze({ layout:'image', text:'', paragraphs:[] });
  assert.equal(scan.fallback, true);
  assert.equal(scan.tier, 'low');
});

test('Technical renderer uses textContent and preserves code/heading semantics', () => {
  const api = helperApi();
  const host = { children:[], replaceChildren(){ this.children=[]; }, appendChild(node){ this.children.push(node); } };
  const fakeDocument = { createElement(tag){ return { tagName:tag, className:'', textContent:'', children:[], appendChild(child){ this.children.push(child); } }; } };
  const sandbox = { window:{}, document: fakeDocument, console };
  vm.runInNewContext(helper, sandbox);
  const result = sandbox.window.FolioTechnicalPDF.render({ layout:'prose', text:'Heading\n\nconst result = x + 1;', paragraphs:['Heading','const result = x + 1;','This surrounding explanation makes the reconstructed content long enough to be evaluated as a complete text page, while the heading and code retain their special formatting.'], paragraphKinds:['heading','paragraph','paragraph'] }, host);
  assert.equal(result.tier, 'high');
  assert.equal(host.children[0].tagName, 'h3');
  assert.equal(host.children[1].tagName, 'pre');
  assert.equal(host.children[1].textContent, 'const result = x + 1;');
});

test('PDF extractor separates same-baseline columns and keeps spanning headings in vertical context', () => {
  const start = reader.indexOf('function median(values)');
  const end = reader.indexOf('async function extractPageText(pageNumber)', start);
  assert.ok(start >= 0 && end > start, 'layout extraction helpers should remain separately testable');
  const helpers = reader.slice(start, end) + '\nwindow.testExtractParagraphs = extractParagraphs;';
  const window = {};
  vm.runInNewContext(helpers, { window, console, Math, Set, Map });
  const items = [];
  const add = (str, x, y, fontSize = 10, width = 175) => items.push({ str, width, height:fontSize, transform:[1,0,0,fontSize,x,y], fontName:'TestFont' });
  add('Full width title', 40, 760, 16, 520);
  for (let i = 0; i < 3; i++) {
    add(`Left column line ${i} with text.`, 40, 720 - i * 20, 10, 170);
    add(`Right column line ${i} with text.`, 330, 720 - i * 20, 10, 170);
  }
  add('Section Heading', 40, 650, 15, 340);
  for (let i = 3; i < 6; i++) {
    add(`Left column line ${i} with text.`, 40, 630 - (i - 3) * 20, 10, 170);
    add(`Right column line ${i} with text.`, 330, 630 - (i - 3) * 20, 10, 170);
  }
  const result = window.testExtractParagraphs({ items }, 600, 800);
  assert.equal(result.layout, 'columns');
  assert.equal(result.complex, true);
  assert.match(result.paragraphs[0], /Full width title/);
  const leftBefore = result.paragraphs.findIndex(p => /Left column line 0/.test(p));
  const rightBefore = result.paragraphs.findIndex(p => /Right column line 0/.test(p));
  const heading = result.paragraphs.findIndex(p => /Section Heading/.test(p));
  const leftAfter = result.paragraphs.findIndex(p => /Left column line 3/.test(p));
  const rightAfter = result.paragraphs.findIndex(p => /Right column line 3/.test(p));
  assert.ok(leftBefore >= 0 && leftBefore < rightBefore, `left column should precede right column: ${result.paragraphs.join(' | ')}`);
  assert.ok(heading > rightBefore && heading < leftAfter, `spanning heading should stay between vertical segments: ${result.paragraphs.join(' | ')}`);
  assert.ok(leftAfter < rightAfter, `left column should precede right column after spanning heading: ${result.paragraphs.join(' | ')}`);
});

test('Saved Technical compare mode is restored when reopening a PDF', () => {
  assert.match(reader, /if \(\['reflow', 'smart', 'technical'\]\.includes\(viewMode\)\) updateViewMode\(viewMode\)/);
});
