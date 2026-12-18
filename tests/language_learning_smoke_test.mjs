import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile } from 'node:fs/promises';

const [html, app, pdf, language, css, sw, server] = await Promise.all([
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/pdf-reader.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/language-learning.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/style.css', import.meta.url), 'utf8'),
  readFile(new URL('../public/sw.js', import.meta.url), 'utf8'),
  readFile(new URL('../server.py', import.meta.url), 'utf8')
]);

test('Language learning entry points and reader workspace are integrated', () => {
  for (const id of ['languageModeOpen','languageLearningInline','languageModeDock','languageLearningModal','languageSentenceStage','languagePreviousSentence','languageNextSentence','languageSaveWord','languageOpenDictionary','languageVocabularyList','languageSpeakSentence','languageOpenSource']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing language learning element ${id}`);
  }
  assert.match(html, /src="\/language-learning\.js" defer/);
  assert.match(app, /language: \$\('#languageLearningModal'\)/);
  assert.match(app, /getLanguageContent\(\)/);
  assert.match(app, /openLanguageMode\(\)/);
  assert.match(pdf, /async getLanguageContent\(onProgress = \(\) => \{\}, shouldCancel = \(\) => false\)/);
});

test('Sentence focus, word selection, dictionary URL, vocabulary references, and text-to-speech exist', () => {
  for (const feature of ['Intl.Segmenter','data-language-word','data-language-jump','folio-language-vocabulary-v1','folio-language-positions-v1','{word}','SpeechSynthesisUtterance','speechContinuous','sourceUrl','blockId','page','known']) {
    assert.ok(language.includes(feature), `missing language feature ${feature}`);
  }
  assert.match(language, /function saveVocabularyWord/);
  assert.match(language, /function renderVocabulary/);
  assert.match(language, /function openDictionary/);
  assert.match(language, /function speakCurrentSentence/);
  assert.match(css, /\.language-sentence-card\.is-current/);
  assert.match(css, /\.language-vocab-item/);
  assert.match(css, /@media\(max-width:720px\)/);
});

test('PWA includes valid prompt shell, device instructions, install events, and cached local assets', async () => {
  assert.match(html, /rel="manifest" href="\/site\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="\/icons\/folio-192\.png"/);
  assert.match(html, /id="pwaInstallCard"/);
  assert.match(html, /id="pwaInstallAction"/);
  assert.match(html, /src="\/pwa\.js" defer/);
  const manifest = JSON.parse((await readFile(new URL('../public/site.webmanifest', import.meta.url), 'utf8')));
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some(icon => icon.sizes === '192x192' && icon.type === 'image/png'));
  assert.ok(manifest.icons.some(icon => icon.sizes === '512x512' && icon.purpose === 'maskable'));
  const pwa = await readFile(new URL('../public/pwa.js', import.meta.url), 'utf8');
  assert.match(pwa, /beforeinstallprompt/);
  assert.match(pwa, /appinstalled/);
  assert.match(pwa, /Add to Home Screen/);
  assert.match(pwa, /Install this site as an app/);
  assertCurrentShellCache(sw);
  assert.match(sw, /'\/language-learning\.js'/);
  assert.match(sw, /'\/pwa\.js'/);
  assert.match(sw, /'\/icons\/folio-512-maskable\.png'/);
  assert.match(server, /"\/language-learning\.js"/);
  assert.match(server, /"\/pwa\.js"/);
});

test('Netlify deploy directory contains handlers only; function tests are outside it', async () => {
  const fs = await import('node:fs/promises');
  const handlers = (await fs.readdir(new URL('../netlify/functions/', import.meta.url))).filter(name => /\.(mjs|js)$/.test(name)).sort();
  assert.deepEqual(handlers, ['book.mjs', 'pdfjs.mjs']);
  const bookTest = await readFile(new URL('./book_test.mjs', import.meta.url), 'utf8');
  const pdfTest = await readFile(new URL('./pdfjs_test.mjs', import.meta.url), 'utf8');
  assert.match(bookTest, /from '\.\.\/netlify\/functions\/book\.mjs'/);
  assert.match(pdfTest, /from '\.\.\/netlify\/functions\/pdfjs\.mjs'/);
});
