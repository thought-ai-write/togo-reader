import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const pdf = fs.readFileSync(path.join(root, 'public/pdf-reader.js'), 'utf8');
const study = fs.readFileSync(path.join(root, 'public/study-desk.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const server = fs.readFileSync(path.join(root, 'server.py'), 'utf8');

test('Study Desk workspace is present and reachable from HTML and PDF reader surfaces', () => {
  assert.match(html, /id="studyDeskModal"/);
  assert.match(html, /id="studyDeskOpen"/);
  assert.match(html, /id="studyDeskInline"/);
  assert.match(html, /data-pdf-panel="study"/);
  assert.match(html, /id="htmlStudySelectionToolbar"/);
  assert.match(app, /study: \$\('#studyDeskModal'\)/);
  assert.match(app, /window\.FolioStudyDesk\?\.render\(\)/);
  assert.match(app, /window\.FolioStudyDesk\?\.open\(\) \|\| openModal\('study'\)/, 'primary buttons use the resilient Study Desk open path');
  assert.match(pdf, /window\.FolioStudyDesk\?\.open\(\)/);
});

test('Research items are stored by document key and are bounded locally', () => {
  assert.match(study, /folio-study-workspaces-v1/);
  assert.match(study, /workspaces\[key\] = entries\.slice\(0, 250\)/);
  assert.match(study, /slice\(0, 40\)/);
  assert.match(study, /3_500_000/);
  assert.match(study, /docKey/);
});

test('PDF annotations are merged into the workspace without replacing existing PDF state', () => {
  assert.match(pdf, /window\.FolioPDFStudy = \{/);
  assert.match(pdf, /annotations: Array\.isArray\(state\.annotations\) \? state\.annotations : \[\]/);
  assert.match(study, /origin: 'pdf-annotation'/);
  assert.match(study, /deleteAnnotation\?\.\(item\.id\)/);
  assert.match(study, /updateAnnotationNote\?\.\(editingItem\.id, note, label, selectedColor\)/);
});

test('PDF and Gutenberg passages support source navigation and contextual citations', () => {
  assert.match(pdf, /navigateToPage\(pageNumber\)/);
  assert.match(app, /navigateToStudyEntry\(entry\)/);
  assert.match(study, /PDF p\. \$\{Number\(item\.page\) \|\| 1\}/);
  assert.match(study, /Source: \$\{item\.sourceUrl \|\| doc\.sourceUrl\}/);
  assert.match(study, /data-study-open/);
});

test('Markdown and plain text export are available per active document', () => {
  assert.match(html, /id="studyExportMarkdown"/);
  assert.match(html, /id="studyExportText"/);
  assert.match(study, /download\(`\$\{title\}-research\.md`/);
  assert.match(study, /download\(`\$\{title\}-research\.txt`/);
  assert.match(study, /citationFor\(item/);
});

test('Study Desk exposes grouping, filters, quote selection and mobile styling', () => {
  assert.match(html, /id="studyGroupBy"/);
  assert.match(html, /id="studyFilter"/);
  assert.match(study, /function groupLabel/);
  assert.match(study, /function captureHtmlSelection/);
  assert.match(study, /if \(modal\.hidden \|\| backdrop\.hidden\)/, 'Study Desk opening must not depend solely on the reader bridge');
  assert.match(html, /data-study-color="yellow"/);
  assert.match(html, /data-study-color="green"/);
  assert.match(html, /data-study-color="blue"/);
  assert.match(study, /color: selectedColor/);
  assert.match(pdf, /updateAnnotationNote\(id, note, label = '', color = undefined\)/);
  assert.match(css, /\.study-quote\.color-green/);
  assert.match(css, /\.study-quote\.color-blue/);
  assert.match(study, /selection\.toString\(\)/);
  assert.match(css, /\.study-group-items/);
  assert.match(css, /@media \(max-width: 720px\)[\s\S]*?\.study-group-items \{ grid-template-columns: minmax\(0,1fr\)/);
});

test('Service worker caches the desk assets and test/check scripts include it', () => {
  assertCurrentShellCache(sw);
  assert.match(sw, /'\/study-desk\.js'/);
  assert.match(server, /\"\/study-desk\.js\"/);
  assert.match(packageJson.scripts.test, /tests\/study_desk_smoke_test\.mjs/);
  assert.match(packageJson.scripts.check, /node --check public\/study-desk\.js/);
  assert.equal(packageJson.version, '1.16.0');
});
