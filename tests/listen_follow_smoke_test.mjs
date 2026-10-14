import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const [html, shared, language, progress, pdf] = await Promise.all([
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/listen-follow.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/language-learning.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/progress.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/pdf-reader.js', import.meta.url), 'utf8')
]);

test('Shared Listen & Follow Along uses the existing voice/sentence engine rather than a duplicate player', () => {
  assert.match(html, /id="listenFollowOpen"/);
  assert.match(html, /id="languagePlayer"/);
  assert.match(shared, /engine\.openListening/);
  assert.match(shared, /folio:listen-request/);
  for (const action of ['folio:listen-play','folio:listen-pause','folio:listen-next','folio:listen-previous']) assert.ok(shared.includes(action));
  assert.match(language, /window\.FolioLanguageLearning = \{ open, openListening, play, pause:/);
  assert.match(language, /SpeechSynthesisUtterance/);
  assert.match(language, /onboundary\s*=/);
  assert.match(language, /folio:listen-position/);
  assert.match(progress, /folio:listen-position/);
  assert.match(progress, /speakingInLanguageMode/);
  assert.match(pdf, /async getLanguageContent\(onProgress = \(\) => \{\}, shouldCancel = \(\) => false\)/);
});

test('Shared entry point calls play, pause, previous and next on the same engine', () => {
  const calls=[];
  const window = { FolioLanguageLearning: {
    openListening: options => calls.push(['open', options]), play:()=>calls.push(['play']), pause:()=>calls.push(['pause']), next:()=>calls.push(['next']), previous:()=>calls.push(['previous']), stop:()=>calls.push(['stop'])
  }, addEventListener(){}, dispatchEvent(){} };
  const document = { readyState:'loading', addEventListener(){}, getElementById(){ return null; } };
  vm.runInNewContext(shared, { window, document, CustomEvent: class { constructor(type, init){ this.type=type; this.detail=init?.detail; } }, console });
  assert.equal(window.FolioListenFollow.open({ autoplay:true }), true);
  window.FolioListenFollow.play(); window.FolioListenFollow.pause(); window.FolioListenFollow.previous(); window.FolioListenFollow.next(); window.FolioListenFollow.stop();
  assert.deepEqual(calls.map(call=>call[0]), ['open','play','pause','previous','next','stop']);
  assert.deepEqual(calls[0][1], { autoplay:true });
});
