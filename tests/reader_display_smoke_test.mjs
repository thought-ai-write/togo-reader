import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const [html, css, app, sw, pkg] = await Promise.all([
  readFile(new URL('public/index.html', root), 'utf8'),
  readFile(new URL('public/style.css', root), 'utf8'),
  readFile(new URL('public/app.js', root), 'utf8'),
  readFile(new URL('public/sw.js', root), 'utf8'),
  readFile(new URL('package.json', root), 'utf8')
]);

test('Tablet and mobile secondary controls collapse into an accessible feature menu', () => {
  for (const id of ['mobileFeatureToggle', 'topFeatureMenu', 'dockMore']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /aria-controls="topFeatureMenu"/);
  assert.match(css, /\.top-actions-expanded\.is-open\s*\{\s*display:\s*grid/);
  assert.match(app, /function setFeatureMenuOpen\(open\)/);
  assert.match(app, /aria-expanded/);
  assert.match(html, /id="dockContents"/);
  assert.match(html, /id="dockBookmark"/);
  assert.match(html, /id="dockType"/);
});

test('Reading controls expose book-style presets, extra font stacks and tracking controls', () => {
  for (const preset of ['kindle', 'comfortable', 'large-print', 'easy-tracking']) assert.match(html, new RegExp(`data-reader-preset="${preset}"`));
  for (const font of ['bookerly', 'literata', 'palatino', 'charter', 'atkinson', 'dyslexic']) assert.match(html, new RegExp(`data-font="${font}"`));
  for (const id of ['letterSpacing', 'wordSpacing', 'paragraphIndent']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(app, /const fontStacks =/);
  assert.match(app, /function applyReaderPreset\(name\)/);
  assert.match(app, /--reader-letter-spacing/);
  assert.match(app, /--reader-word-spacing/);
  assert.match(css, /--reader-font-family/);
  assert.match(css, /--reader-indent/);
});

test('Configured reader width is retained by responsive rules and no remote font fetch is introduced', () => {
  assert.match(css, /width:\s*min\(100%, var\(--reader-width\)\)/);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(app, /Prefer installed local fonts and fall back to widely available system faces/);
});

test('Release metadata and offline shell cache reflect the 1.16.0 display changes', () => {
  assert.equal(JSON.parse(pkg).version, '1.16.0');
  assertCurrentShellCache(sw);
});
