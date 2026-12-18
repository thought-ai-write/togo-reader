import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile, stat } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const [html, css, app, pdf, ambient, sw, server, pkg, manifest] = await Promise.all([
  readFile(new URL('public/index.html', root), 'utf8'),
  readFile(new URL('public/style.css', root), 'utf8'),
  readFile(new URL('public/app.js', root), 'utf8'),
  readFile(new URL('public/pdf-reader.js', root), 'utf8'),
  readFile(new URL('public/ambient-sound.js', root), 'utf8'),
  readFile(new URL('public/sw.js', root), 'utf8'),
  readFile(new URL('server.py', root), 'utf8'),
  readFile(new URL('package.json', root), 'utf8'),
  readFile(new URL('public/site.webmanifest', root), 'utf8')
]);

test('five curated themes replace the old selector and preserve OLED compatibility', () => {
  for (const theme of ['washi', 'xuan', 'library', 'zen', 'moonlit']) {
    assert.match(html, new RegExp(`data-theme-choice="${theme}"`));
    assert.match(css, new RegExp(`body\\[data-theme="${theme}"\\]`));
    assert.match(pdf, new RegExp(`'${theme}'`));
  }
  assert.match(html, /id="themeTrueBlack"/);
  assert.match(app, /paper: 'zen', sepia: 'library', night: 'moonlit', black: 'moonlit'/);
  assert.match(app, /meta\[name="theme-color"\]/);
  assert.match(css, /data-true-black="true"/);
});

test('PDF page surround and global reader share the five theme values', () => {
  assert.match(pdf, /folio:theme-change/);
  assert.match(pdf, /folio:pdf-theme-change/);
  assert.match(app, /folio:pdf-theme-change/);
  for (const theme of ['washi', 'xuan', 'library', 'zen', 'moonlit']) assert.match(css, new RegExp(`data-pdf-theme="${theme}"`));
});

test('Ambient controls are reachable on top bar, HTML mobile dock, and PDF mobile dock', () => {
  for (const id of ['ambientOpen','ambientDockOpen','ambientPanel','ambientAudio','ambientPlay','ambientStop','ambientTrackSelect','ambientVolume','ambientDuck','ambientLoop','ambientCustomUrl','ambientTestUrl','ambientSaveUrl','ambientStatus']) assert.match(html, new RegExp(`id="${id}"`), `missing ${id}`);
  assert.match(html, /data-ambient-open/);
  assert.match(pdf, /pdfDockAmbient.*data-ambient-open/);
  assert.match(sw, /'\/ambient-sound\.js'/);
  assert.doesNotMatch(sw.split("self.addEventListener('install'")[1]?.split("self.addEventListener('activate'")[0] || '', /folio-lofi-loop\.mp3/);
});

test('Ambient playback is opt-in, light on startup, and stores settings locally', () => {
  assert.match(html, /id="ambientAudio" preload="none" loop playsinline/);
  assert.match(ambient, /folio-ambient-settings-v1/);
  assert.match(ambient, /audio\.play\(\)/);
  assert.match(ambient, /closest\?\.\('\[data-ambient-open\]'\)/);
  assert.match(ambient, /normalizeUrl/);
  assert.match(ambient, /https:/);
  assert.match(html, /Lower music during narration/);
  assert.match(ambient, /folio:speech-state/);
  assert.match(html, /preload="none"/);
  assert.doesNotMatch(ambient, /setSource\(getTrack\(\)\)/, 'startup must not preload a track');
  assert.match(ambient, /setSource\(track\)/);
});

test('Bundled ambient loop is a small valid MP3 and is cached only after use', async () => {
  const path = new URL('public/audio/folio-lofi-loop.mp3', root);
  const info = await stat(path);
  const bytes = await readFile(path);
  assert.ok(info.size > 20_000 && info.size < 500_000, `unexpected loop size: ${info.size}`);
  assert.equal(bytes.subarray(0,3).toString('ascii'), 'ID3');
  assert.match(sw, /url\.pathname === '\/audio\/folio-lofi-loop\.mp3'/);
  assert.match(sw, /Accept-Ranges/);
  assert.match(sw, /status: 206/);
  assert.match(server, /audio\/folio-lofi-loop\.mp3/);
  assert.match(server, /Content-Range/);
});

test('Release metadata is 1.16.0 and updates the app-shell cache', () => {
  assert.equal(JSON.parse(pkg).version, '1.16.0');
  assertCurrentShellCache(sw);
  assert.equal(JSON.parse(manifest).theme_color, '#f0f3ee');
});
