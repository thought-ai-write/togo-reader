import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const [html, language, css, sw, pkg, server] = await Promise.all([
  readFile(new URL('public/index.html', root), 'utf8'),
  readFile(new URL('public/language-learning.js', root), 'utf8'),
  readFile(new URL('public/style.css', root), 'utf8'),
  readFile(new URL('public/sw.js', root), 'utf8'),
  readFile(new URL('package.json', root), 'utf8'),
  readFile(new URL('server.py', root), 'utf8')
]);

test('Immersive Reader includes all four modes and Voice Studio controls', () => {
  for (const mode of ['immersive','listen','study','practice']) assert.match(html, new RegExp(`data-language-mode="${mode}"`));
  for (const id of ['languageVoiceSelect','languageVoiceProfile','languagePreviewVoice','languageFavoriteVoice','languageSpeechPitch','languageSpeechVolume','languageHighlightStyle','languageHighlightColor','languageRepeatCount','languageSentencePause','languageAutoScroll','languagePauseOnHidden','languagePlayer','languagePlayerPlay','languagePauseSpeech','languageRepeatSentence','languageSpeakWord']) assert.match(html, new RegExp(`id="${id}"`), `missing ${id}`);
  assert.match(language, /getVoices\?\.\(\)/);
  assert.match(language, /voiceschanged/);
  assert.match(language, /favoriteVoiceURIs/);
  assert.match(language, /function setVoiceProfile/);
  assert.match(language, /function inferSpeechLanguage/);
  assert.match(language, /No \$\{language\} voice is installed/);
  assert.match(language, /voiceByLanguage/);
});

test('Read-along word boundary highlighting and graceful fallback are implemented', () => {
  assert.match(language, /onboundary\s*=/);
  assert.match(language, /data-language-word-start/);
  assert.match(language, /is-speaking-word/);
  assert.match(language, /does not report word timings/);
  assert.match(css, /\.language-word-token\.is-speaking-word/);
  assert.match(css, /data-highlight-color=amber/);
  assert.match(css, /data-highlight-color=contrast/);
  assert.match(css, /\.language-learning-modal\.mode-immersive \.language-word-token/);
  assert.match(css, /language-legacy-controls\[hidden\]\{display:none!important\}/);
});

test('Listening controls support sentence repeat, interruption handling, and active position', () => {
  for (const feature of ['pauseResumeSpeech','speechRepeatRemaining','speechContinuous','visibilitychange','positions[activeDocument.key]','languageSentencePause','languageAutoScroll','keydown']) assert.ok(language.includes(feature), `missing ${feature}`);
  assert.match(language, /ArrowLeft/);
  assert.match(language, /ArrowRight/);
});

test('Vocabulary uses spaced repetition and supports portable Markdown, CSV, and JSON backups', () => {
  assert.match(language, /function gradeVocabularyItem/);
  for (const grade of ['grade-again','grade-hard','grade-good','grade-easy']) assert.ok(language.includes(grade));
  for (const id of ['languageExportVocabularyMd','languageExportVocabularyCsv','languageExportVocabularyJson']) assert.match(html, new RegExp(`id="${id}"`));
  for (const format of ["exportVocabulary('md')","exportVocabulary('csv')","exportVocabulary('json')"]) assert.ok(language.includes(format));
  assert.match(language, /dueAt/);
  assert.match(language, /intervalDays/);
});

test('Prepared sentence records persist in IndexedDB with a size budget and safe fallback', () => {
  assert.match(language, /folio-language-sentences-v1/);
  assert.match(language, /indexedDB\.open\(SENTENCE_DB, 1\)/);
  assert.match(language, /size > 6_000_000/);
  assert.match(language, /Restoring saved sentence guide/);
  assert.match(language, /removePersistedSentences/);
});

test('Release assets and checks are updated for 1.16.0', () => {
  assert.equal(JSON.parse(pkg).version, '1.16.0');
  assertCurrentShellCache(sw);
  assert.match(sw, /'\/language-learning\.js'/);
  assert.match(server, /"\/language-learning\.js"/);
  assert.match(css, /language-learning-modal>#languageReaderPane\{flex:1 1 auto;min-height:0\}/);
});
