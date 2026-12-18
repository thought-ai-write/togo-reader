import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile, stat } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('public/site.webmanifest', root), 'utf8'));
const pwa = await readFile(new URL('public/pwa.js', root), 'utf8');
const sw = await readFile(new URL('public/sw.js', root), 'utf8');
const html = await readFile(new URL('public/index.html', root), 'utf8');

test('manifest has standalone app metadata and installable raster icons', async () => {
  assert.equal(manifest.start_url, '/?source=pwa');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  for (const path of ['public/icons/folio-192.png','public/icons/folio-512.png','public/icons/folio-512-maskable.png']) {
    const info = await stat(new URL(path, root)); assert.ok(info.size > 400, `${path} is missing or suspiciously small`);
  }
  assert.match(html, /apple-mobile-web-app-capable/);
});

test('install prompt is user-gesture driven and offers platform fallbacks', () => {
  assert.match(pwa, /event\.preventDefault\(\); installPrompt = event/);
  assert.match(pwa, /await promptEvent\.prompt\(\)/);
  assert.match(pwa, /beforeinstallprompt/);
  assert.match(pwa, /appinstalled/);
  assert.match(pwa, /isAppleMobile/);
  assert.match(pwa, /isAndroid/);
  assert.match(pwa, /setDismissed\(7\)/);
});

test('new app shell assets are precached without precaching the heavy PDF engine', () => {
  assertCurrentShellCache(sw);
  for (const asset of ['/language-learning.js','/pwa.js','/icons/folio-192.png','/site.webmanifest']) assert.ok(sw.includes(asset));
  const installBlock = sw.split("self.addEventListener('install'")[1]?.split("self.addEventListener('activate'")[0] || '';
  assert.doesNotMatch(installBlock, /pdf\.worker\.mjs/);
});
