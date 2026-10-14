/* Folio Language Learning — sentence focus, vocabulary, dictionary links and speech. */
(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const SETTINGS_KEY = 'folio-language-settings-v1';
  const VOCAB_KEY = 'folio-language-vocabulary-v1';
  const POSITIONS_KEY = 'folio-language-positions-v1';
  const SENTENCE_DB = 'folio-language-sentences-v1';
  const DEFAULT_SETTINGS = { dictionaryTemplate: 'https://en.wiktionary.org/wiki/{word}', speechLanguage: 'en-US', speechRate: 1, speechPitch: 1, speechVolume: 1, voiceURI: '', favoriteVoiceURIs: [], voiceByLanguage: {}, voiceProfile: 'natural', lineFocus: true, speechContinuous: false, autoScroll: true, pauseWhenHidden: true, highlightStyle: 'word', highlightColor: 'green', repeatCount: 1, sentencePause: 0, mode: 'immersive' };
  const safeParse = (key, fallback) => { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (_) { return fallback; } };
  const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; } };
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const clip = (value, max = 4000) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const normalizeSettings = raw => {
    const value = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!/^https:\/\//i.test(value.dictionaryTemplate) || !value.dictionaryTemplate.includes('{word}')) value.dictionaryTemplate = DEFAULT_SETTINGS.dictionaryTemplate;
    if (!/^(auto|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/.test(String(value.speechLanguage || ''))) value.speechLanguage = 'en-US';
    const rate = Number(value.speechRate); value.speechRate = Number.isFinite(rate) ? Math.min(1.5, Math.max(0.55, rate)) : 1;
    const pitch = Number(value.speechPitch); value.speechPitch = Number.isFinite(pitch) ? Math.min(2, Math.max(0.5, pitch)) : 1;
    const volume = Number(value.speechVolume); value.speechVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
    const pause = Number(value.sentencePause); value.sentencePause = [0,300,700,1200].includes(pause) ? pause : 0;
    value.repeatCount = [0,1,2,3].includes(Number(value.repeatCount)) ? Number(value.repeatCount) : 1;
    value.highlightStyle = ['word','sentence','paragraph','underline'].includes(value.highlightStyle) ? value.highlightStyle : 'word';
    value.highlightColor = ['green','amber','blue','lavender','contrast'].includes(value.highlightColor) ? value.highlightColor : 'green';
    value.voiceProfile = ['natural','slow','pronunciation','fast','custom'].includes(value.voiceProfile) ? value.voiceProfile : 'natural';
    value.mode = ['immersive','listen','study','practice'].includes(value.mode) ? value.mode : 'immersive';
    value.favoriteVoiceURIs = Array.isArray(value.favoriteVoiceURIs) ? value.favoriteVoiceURIs.filter(uri => typeof uri === 'string').slice(0,100) : [];
    value.voiceByLanguage = value.voiceByLanguage && typeof value.voiceByLanguage === 'object' && !Array.isArray(value.voiceByLanguage) ? Object.fromEntries(Object.entries(value.voiceByLanguage).slice(0,20).map(([lang,prefs]) => [lang, prefs && typeof prefs === 'object' ? prefs : {}])) : {};
    value.voiceURI = typeof value.voiceURI === 'string' ? value.voiceURI.slice(0,500) : '';
    value.lineFocus = value.lineFocus !== false;
    value.speechContinuous = Boolean(value.speechContinuous);
    value.autoScroll = value.autoScroll !== false;
    value.pauseWhenHidden = value.pauseWhenHidden !== false;
    return value;
  };
  let settings = normalizeSettings(safeParse(SETTINGS_KEY, {}));
  let activeDocument = null;
  let sentences = [];
  let sentenceIndex = 0;
  let selectedWord = '';
  let selectedSentence = null;
  let cancelled = false;
  let loadGeneration = 0;
  let activeTab = 'reader';
  let speechSequenceActive = false;
  let speechPausedByApp = false;
  let speechRepeatRemaining = 0;
  let activeUtterance = null;
  let activeSpeechWord = -1;
  let speechBoundarySeen = false;
  let speechGeneration = 0;
  let availableVoices = [];
  let sentenceCache = new Map();
  let vocabReviewSession = false;
  let pendingAutoplay = false;
  function announceSpeech(active) { try { window.dispatchEvent(new CustomEvent('folio:speech-state', { detail: { active: Boolean(active) } })); } catch (_) {} }

  function currentDocument() {
    if (document.body.classList.contains('pdf-mode')) return window.FolioPDFStudy?.getCurrentDocument?.() || null;
    return window.FolioReaderStudyApi?.getCurrentDocument?.() || null;
  }
  // Prepared sentence records are cached separately from book bytes. Browsers without IndexedDB
  // fall back to the in-memory cache; a quota failure never blocks reading.
  function openSentenceDb() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    return new Promise(resolve => {
      try {
        const request = indexedDB.open(SENTENCE_DB, 1);
        request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains('documents')) db.createObjectStore('documents', { keyPath: 'key' }); };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }
  async function getPersistedSentences(key) {
    const db = await openSentenceDb(); if (!db) return null;
    return new Promise(resolve => {
      try {
        const request = db.transaction('documents', 'readonly').objectStore('documents').get(key);
        request.onsuccess = () => { const record = request.result; resolve(record?.sentences && Array.isArray(record.sentences) ? record.sentences : null); db.close(); };
        request.onerror = () => { db.close(); resolve(null); };
      } catch (_) { db.close(); resolve(null); }
    });
  }
  async function persistSentences(key, records) {
    if (!key || !Array.isArray(records) || !records.length) return false;
    // Don't store enormous serialized text that could evict actual books from device storage.
    let size = 0;
    try { size = JSON.stringify(records).length; } catch (_) { return false; }
    if (size > 6_000_000) return false;
    const db = await openSentenceDb(); if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction('documents', 'readwrite');
        tx.objectStore('documents').put({ key, savedAt: Date.now(), sentences: records, count: records.length });
        tx.oncomplete = () => { db.close(); resolve(true); };
        tx.onerror = tx.onabort = () => { db.close(); resolve(false); };
      } catch (_) { db.close(); resolve(false); }
    });
  }
  async function removePersistedSentences(key) {
    const db = await openSentenceDb(); if (!db) return;
    return new Promise(resolve => { try { const tx = db.transaction('documents','readwrite'); tx.objectStore('documents').delete(key); tx.oncomplete = tx.onerror = () => { db.close(); resolve(); }; } catch (_) { db.close(); resolve(); } });
  }
  function status(message) { const node = $('#languageLoadStatus'); if (node) node.textContent = message; }
  function vocabulary() {
    const raw = safeParse(VOCAB_KEY, []);
    return Array.isArray(raw) ? raw.filter(item => item && item.id && item.word).slice(0, 2500) : [];
  }
  function writeVocabulary(items) {
    const bounded = items.slice(0, 2500);
    if (!save(VOCAB_KEY, bounded)) { status('Storage is full. Export or remove some saved vocabulary.'); return false; }
    $('#languageVocabularyCount').textContent = String(bounded.length);
    renderVocabulary();
    return true;
  }
  function splitSentences(text) {
    const value = clip(text, 20000).replace(/\s+([,.;:!?])/g, '$1').replace(/([.!?])([A-Z])/g, '$1 $2');
    if (!value) return [];
    // Shield frequent abbreviations so a sentence segmenter doesn't cut after Dr., e.g., or initials.
    const abbreviations = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|No|Fig|Inc|Ltd|U\.S|U\.K)\./gi;
    const shielded = value.replace(abbreviations, match => match.slice(0,-1) + '﹒');
    let parts = [];
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      try { const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' }); parts = Array.from(segmenter.segment(shielded), part => part.segment); }
      catch (_) { /* use conservative fallback */ }
    }
    if (!parts.length) parts = (shielded.match(/[^.!?。！？]+(?:[.!?。！？]+[”’"'»）】\]]*)?/gu) || [shielded]);
    return parts.map(part => clip(part.replaceAll('﹒','.'), 1200)).filter(part => /[\p{L}\p{N}]/u.test(part));
  }
  function makeSentenceRecords(documentInfo, blocks) {
    const result = [];
    const maxSentences = 40000;
    for (const block of blocks || []) {
      if (result.length >= maxSentences) break;
      const sourceText = clip(block.text, 20000);
      if (!sourceText) continue;
      const parts = splitSentences(sourceText);
      for (const part of parts) {
        if (result.length >= maxSentences) break;
        result.push({
          id: `${block.id || block.page || 'text'}-${result.length}`,
          text: part,
          docKey: documentInfo.key,
          docType: documentInfo.type,
          documentTitle: documentInfo.title || 'Untitled document',
          sourceUrl: documentInfo.sourceUrl || '',
          author: documentInfo.author || '',
          blockId: block.id || '',
          page: Number(block.page) || 0,
          section: block.section || '',
          complex: Boolean(block.complex)
        });
      }
    }
    return result;
  }
  function persistPosition() {
    if (!activeDocument?.key || !sentences.length) return;
    const positions = safeParse(POSITIONS_KEY, {});
    positions[activeDocument.key] = { index: sentenceIndex, updatedAt: Date.now() };
    const keys = Object.keys(positions).sort((a,b) => (positions[b]?.updatedAt || 0) - (positions[a]?.updatedAt || 0)).slice(0, 40);
    save(POSITIONS_KEY, Object.fromEntries(keys.map(key => [key, positions[key]])));
  }
  async function loadSentences(force = false) {
    const generation = ++loadGeneration;
    const doc = currentDocument();
    if (!doc) {
      activeDocument = null; sentences = []; renderSentence(); status('Open a Gutenberg book or PDF first.');
      return;
    }
    activeDocument = doc;
    $('#languageDocumentMeta').textContent = `${doc.title || 'Untitled document'} · ${doc.type === 'pdf' ? `${doc.pageCount || 'PDF'} pages` : 'Book text'}`;
    $('#languageReload').disabled = true;
    $('#languageCancelLoad').hidden = doc.type !== 'pdf';
    cancelled = false;
    status(doc.type === 'pdf' ? 'Preparing PDF text…' : 'Preparing sentences…');
    try {
      if (force) { sentenceCache.delete(doc.key); await removePersistedSentences(doc.key); }
      let prepared = force ? null : sentenceCache.get(doc.key);
      if (!prepared && !force) prepared = await getPersistedSentences(doc.key);
      if (generation !== loadGeneration || cancelled) return;
      if (prepared) status('Restoring saved sentence guide…');
      if (!prepared && doc.type === 'pdf') {
        const api = window.FolioPDFStudy;
        if (!api?.getLanguageContent) throw new Error('The PDF reader is still starting. Close this panel and try again.');
        const extracted = await api.getLanguageContent((page, total) => {
          if (generation === loadGeneration) status(`Reading PDF text · page ${page.toLocaleString()} of ${total.toLocaleString()}…`);
        }, () => cancelled || generation !== loadGeneration);
        if (!extracted) return;
        prepared = makeSentenceRecords(extracted.document || doc, (extracted.blocks || []).map(block => ({ ...block, text: block.text || (block.paragraphs || []).join('\n\n') })));
      } else if (!prepared) {
        const extracted = window.FolioReaderStudyApi?.getLanguageContent?.();
        if (!extracted) throw new Error('Book text is not ready yet. Try again when the book has finished loading.');
        prepared = makeSentenceRecords(extracted.document || doc, extracted.blocks || []);
      }
      if (generation !== loadGeneration || cancelled) return;
      sentences = prepared || [];
      sentenceCache.set(doc.key, sentences);
      if (sentenceCache.size > 4) sentenceCache.delete(sentenceCache.keys().next().value);
      if (sentences.length) void persistSentences(doc.key, sentences);
      const positions = safeParse(POSITIONS_KEY, {});
      sentenceIndex = Math.max(0, Math.min(sentences.length - 1, Number(positions[doc.key]?.index) || 0));
      $('#languageReload').disabled = false;
      $('#languageCancelLoad').hidden = true;
      if (!sentences.length) {
        status(doc.type === 'pdf' ? 'No selectable text was found. This may be a scanned PDF; use PDF OCR on the pages you need, then reload sentences.' : 'No readable sentences were found in this book.');
      } else status(`${sentences.length.toLocaleString()} sentences ready${sentences.length >= 40000 ? ' · displaying the first 40,000' : ''}.`);
      renderSentence();
      if (pendingAutoplay && sentences.length) { pendingAutoplay = false; window.setTimeout(() => speakSentence(), 80); }
    } catch (error) {
      if (generation === loadGeneration) {
        $('#languageReload').disabled = false; $('#languageCancelLoad').hidden = true;
        status(error?.message || 'Could not prepare sentences.');
      }
    }
  }
  function renderWords(text) {
    const pattern = /[\p{L}\p{M}\p{N}]+(?:[’'\-][\p{L}\p{M}\p{N}]+)*/gu;
    let output = '', last = 0, match;
    while ((match = pattern.exec(text))) {
      output += escapeHtml(text.slice(last, match.index));
      output += `<button type="button" class="language-word-token" data-language-word="${escapeHtml(match[0])}" data-language-word-start="${match.index}" data-language-word-end="${match.index + match[0].length}">${escapeHtml(match[0])}</button>`;
      last = match.index + match[0].length;
    }
    return output + escapeHtml(text.slice(last));
  }
  function renderSentenceCard(sentence, index, current) {
    if (!sentence) return '';
    const source = sentence.page ? `PDF page ${sentence.page}` : sentence.section || 'Book passage';
    return `<article class="language-sentence-card ${current ? 'is-current' : 'is-context'} ${current && isSpeechActive() ? 'is-speaking' : ''}" data-language-sentence-index="${index}"><div class="language-sentence-meta"><span>${current ? 'CURRENT SENTENCE' : index < sentenceIndex ? 'PREVIOUS CONTEXT' : 'NEXT CONTEXT'}</span><button type="button" data-language-jump="${index}">${escapeHtml(source)}</button></div><p>${renderWords(sentence.text)}</p>${sentence.complex ? '<small class="language-layout-note">This passage comes from a complex PDF page. Verify its original layout if needed.</small>' : ''}</article>`;
  }
  function isSpeechActive() { return Boolean(activeUtterance && (!window.speechSynthesis || !window.speechSynthesis.paused)); }
  function applyHighlightPreferences() {
    const modal = $('#languageLearningModal'); if (!modal) return;
    modal.dataset.highlightColor = settings.highlightColor || 'green';
    modal.dataset.highlightStyle = settings.highlightStyle || 'word';
    modal.dataset.languageMode = settings.mode || 'immersive';
    modal.classList.toggle('mode-immersive', settings.mode === 'immersive');
    $$('.language-mode-switch [data-language-mode]').forEach(button => {
      const active = button.dataset.languageMode === settings.mode;
      button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active));
    });
  }
  function applySpeechWord(charIndex) {
    const card = $('#languageSentenceStage .language-sentence-card.is-current');
    if (!card || !Number.isFinite(charIndex)) return;
    const tokens = $$('[data-language-word-start]', card);
    let found = null; let wordIndex = -1;
    tokens.forEach((token, i) => {
      const start = Number(token.dataset.languageWordStart), end = Number(token.dataset.languageWordEnd);
      const active = charIndex >= start && charIndex < end;
      token.classList.toggle('is-speaking-word', active);
      if (active) { found = token; wordIndex = i; }
    });
    if (found) {
      activeSpeechWord = wordIndex; speechBoundarySeen = true;
      if (settings.autoScroll) { const rect = found.getBoundingClientRect(); const scroller = found.closest('.language-scroll'); const view = scroller?.getBoundingClientRect(); const top = view ? view.top + 12 : 90; const bottom = view ? view.bottom - 140 : window.innerHeight - 130; if (rect.top < top || rect.bottom > bottom) found.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'auto' }); }
    }
  }
  const LANGUAGE_PREF_FIELDS = ['voiceURI','speechRate','speechPitch','speechVolume','voiceProfile','highlightStyle','highlightColor','repeatCount','sentencePause','favoriteVoiceURIs'];
  function snapshotLanguagePrefs() {
    settings.voiceByLanguage = settings.voiceByLanguage && typeof settings.voiceByLanguage === 'object' ? settings.voiceByLanguage : {};
    settings.voiceByLanguage[settings.speechLanguage || 'auto'] = Object.fromEntries(LANGUAGE_PREF_FIELDS.map(key => [key, settings[key]]));
    const recent = Object.entries(settings.voiceByLanguage).slice(-20);
    settings.voiceByLanguage = Object.fromEntries(recent);
  }
  function changeSpeechLanguage(language) {
    snapshotLanguagePrefs();
    const saved = settings.voiceByLanguage[language] || {};
    settings = normalizeSettings({ ...settings, ...saved, speechLanguage: language, voiceByLanguage: settings.voiceByLanguage });
    snapshotLanguagePrefs(); save(SETTINGS_KEY, settings); syncSettingsUI();
  }
  function applyMode(mode) {
    settings.mode = ['immersive','listen','study','practice'].includes(mode) ? mode : 'immersive';
    if (settings.mode === 'immersive') settings.lineFocus = false;
    if (settings.mode === 'listen') settings.lineFocus = true;
    if (settings.mode === 'practice') { settings.lineFocus = true; if (settings.voiceProfile !== 'custom') { settings.voiceProfile = 'pronunciation'; settings.speechRate = 0.65; settings.highlightStyle = 'sentence'; settings.sentencePause = 700; settings.repeatCount = 3; } }
    if (settings.mode === 'study') settings.lineFocus = false;
    snapshotLanguagePrefs(); save(SETTINGS_KEY, settings);
    syncSettingsUI();
    const focus = $('#languageLineFocus'); if (focus) focus.checked = settings.lineFocus;
    const voiceConfig = $('#languageVoiceConfiguration'); if (voiceConfig) voiceConfig.open = ['listen','practice'].includes(settings.mode);
    const profile = $('#languageVoiceProfile'); if (profile) profile.value = settings.voiceProfile;
    applyHighlightPreferences(); renderSentence();
  }
  function renderPlayerState(label) {
    const active = Boolean(activeUtterance);
    const statusNode = $('#languagePlayerStatus'); if (statusNode) statusNode.textContent = label || (active ? 'Reading aloud' : 'Ready to read');
    const timing = $('#languagePlaybackTiming'); if (timing) timing.textContent = `Sentence ${sentences.length ? sentenceIndex + 1 : 0} / ${sentences.length}`;
    const progress = $('#languagePlaybackProgress'); if (progress) progress.style.width = `${sentences.length ? ((sentenceIndex + 1) / sentences.length) * 100 : 0}%`;
    const pause = $('#languagePauseSpeech'); if (pause) { pause.textContent = window.speechSynthesis?.paused ? '▶' : 'Ⅱ'; pause.setAttribute('aria-label', window.speechSynthesis?.paused ? 'Resume speech' : 'Pause speech'); }
    const play = $('#languagePlayerPlay'); if (play) play.textContent = active ? '♫' : '▶';
  }
  function renderSentence() {
    const stage = $('#languageSentenceStage');
    if (!stage) return;
    if (!sentences.length || !sentences[sentenceIndex]) {
      stage.innerHTML = '<div class="language-empty"><strong>No sentence selected</strong><p>Load a book or text-based PDF to prepare a sentence guide.</p></div>';
      $('#languageSentenceCounter').textContent = 'Sentence — of —';
      $('#languagePreviousSentence').disabled = true; $('#languageNextSentence').disabled = true;
      $('#languageSourceRef').textContent = '';
      return;
    }
    const current = sentences[sentenceIndex];
    const mode = settings.mode || 'immersive';
    const focus = $('#languageLineFocus').checked || mode === 'listen' || mode === 'practice';
    stage.classList.toggle('is-line-focus', focus);
    stage.classList.toggle('is-immersive', mode === 'immersive');
    stage.classList.toggle('is-practice', mode === 'practice');
    stage.classList.toggle('is-study', mode === 'study');
    const shown = [];
    if (!focus && sentenceIndex > 0) shown.push(renderSentenceCard(sentences[sentenceIndex - 1], sentenceIndex - 1, false));
    shown.push(renderSentenceCard(current, sentenceIndex, true));
    if (!focus && sentenceIndex < sentences.length - 1) shown.push(renderSentenceCard(sentences[sentenceIndex + 1], sentenceIndex + 1, false));
    stage.innerHTML = shown.join('');
    $('#languageSentenceCounter').textContent = `Sentence ${(sentenceIndex + 1).toLocaleString()} of ${sentences.length.toLocaleString()}`;
    $('#languagePreviousSentence').disabled = sentenceIndex <= 0;
    $('#languageNextSentence').disabled = sentenceIndex >= sentences.length - 1;
    $('#languageSourceRef').textContent = current.page ? `PDF page ${current.page}` : (current.section || 'Book text');
    selectedWord = ''; selectedSentence = current; $('#languageWordPanel').hidden = true;
    applyHighlightPreferences();
    renderPlayerState();
    if (settings.autoScroll && (speechSequenceActive || mode === 'listen' || mode === 'practice')) $('#languageSentenceStage .language-sentence-card.is-current')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    persistPosition();
    try { window.dispatchEvent(new CustomEvent('folio:listen-position', { detail: { docKey: current.docKey, docType: current.docType, page: current.page, section: current.section, index: sentenceIndex, count: sentences.length, sentenceId: current.id, text: current.text, pageCount: activeDocument?.pageCount || 0 } })); } catch (_) {}
  }
  function moveSentence(delta) {
    if (!sentences.length) return;
    sentenceIndex = Math.max(0, Math.min(sentences.length - 1, sentenceIndex + delta));
    renderSentence();
  }
  function selectWord(word, index) {
    if (Number.isFinite(index) && index >= 0 && index < sentences.length && index !== sentenceIndex) { sentenceIndex = index; renderSentence(); }
    const sentence = sentences[sentenceIndex] || sentences[index];
    if (!sentence) return;
    selectedSentence = sentence; selectedWord = clip(word, 100);
    $('#languageSelectedWord').textContent = selectedWord;
    $('#languageWordSentence').textContent = `“${sentence.text}” · ${sentence.page ? `PDF page ${sentence.page}` : sentence.section || 'Book text'}`;
    $('#languageWordPanel').hidden = false;
    if (!$('#languageLineFocus').checked && sentenceIndex !== index) renderSentence();
  }
  async function copyText(value) {
    try { await navigator.clipboard.writeText(value); status(`Copied “${value}”.`); }
    catch (_) {
      const area = document.createElement('textarea'); area.value = value; area.style.position = 'fixed'; area.style.opacity = '0'; document.body.appendChild(area); area.select();
      const ok = document.execCommand('copy'); area.remove(); status(ok ? `Copied “${value}”.` : 'Copy is unavailable in this browser.');
    }
  }
  function dictionaryUrl(word) {
    const template = normalizeSettings({ ...settings, dictionaryTemplate: $('#languageDictionaryTemplate')?.value || settings.dictionaryTemplate }).dictionaryTemplate;
    settings.dictionaryTemplate = template; save(SETTINGS_KEY, settings);
    return template.replaceAll('{word}', encodeURIComponent(word));
  }
  function openDictionary(word = selectedWord) {
    if (!word) { status('Select a word first.'); return; }
    const url = dictionaryUrl(word);
    try { const parsed = new URL(url); if (parsed.protocol !== 'https:') throw new Error(); window.open(parsed.href, '_blank', 'noopener,noreferrer'); }
    catch (_) { status('Enter a valid HTTPS dictionary URL containing {word}.'); }
  }
  function saveVocabularyWord() {
    if (!selectedWord || !selectedSentence) { status('Select a word in the sentence first.'); return; }
    const items = vocabulary();
    const existing = items.find(item => item.word.toLocaleLowerCase() === selectedWord.toLocaleLowerCase() && item.docKey === selectedSentence.docKey && item.page === selectedSentence.page && item.blockId === selectedSentence.blockId);
    if (existing) {
      existing.sentence = selectedSentence.text; existing.section = selectedSentence.section; existing.updatedAt = Date.now(); existing.dueAt = existing.dueAt || Date.now();
    } else {
      items.unshift({ id: `vocab-${Date.now()}-${Math.random().toString(36).slice(2,8)}`, word: selectedWord, sentence: selectedSentence.text, docKey: selectedSentence.docKey, docType: selectedSentence.docType, documentTitle: selectedSentence.documentTitle, sourceUrl: selectedSentence.sourceUrl, author: selectedSentence.author, page: selectedSentence.page, section: selectedSentence.section, blockId: selectedSentence.blockId, known: false, repetitions: 0, intervalDays: 0, ease: 2.5, dueAt: Date.now(), savedAt: Date.now() });
    }
    if (writeVocabulary(items)) status(`Saved “${selectedWord}” to vocabulary.`);
  }
  function sourceFor(item) { return item.page ? `PDF page ${item.page}` : item.section || 'Book passage'; }
  function renderVocabulary() {
    const host = $('#languageVocabularyList'); if (!host) return;
    const all = vocabulary();
    $('#languageVocabularyCount').textContent = String(all.length);
    const query = clip($('#languageVocabularySearch')?.value || '').toLocaleLowerCase();
    const filter = $('#languageVocabularyFilter')?.value || 'all';
    const dueNow = all.filter(item => !item.known && Number(item.dueAt || item.savedAt || 0) <= Date.now()).length;
    const summary = $('#languageVocabularyReviewSummary'); if (summary) summary.textContent = `${all.length} saved · ${dueNow} due for review`;
    const items = all.filter(item => (filter === 'all' || (filter === 'known' ? item.known : filter === 'due' ? (!item.known && Number(item.dueAt || item.savedAt || 0) <= Date.now()) : !item.known)) && (!query || `${item.word} ${item.sentence} ${item.documentTitle}`.toLocaleLowerCase().includes(query)));
    if (!items.length) { host.innerHTML = `<div class="language-empty"><strong>${all.length ? 'No matching words' : 'Your vocabulary is empty'}</strong><p>Tap a word in the sentence reader and save it to build your own word list.</p></div>`; return; }
    host.innerHTML = items.map(item => `<article class="language-vocab-item" data-vocab-id="${escapeHtml(item.id)}"><div class="language-vocab-word-row"><h3>${escapeHtml(item.word)}</h3><span class="language-vocab-state ${item.known ? 'is-known' : ''}">${item.known ? 'Learned' : 'To review'}</span></div><p class="language-vocab-sentence">“${escapeHtml(item.sentence)}”</p><div class="language-vocab-ref">${escapeHtml(item.documentTitle || 'Book')} · ${escapeHtml(sourceFor(item))}</div><div class="language-vocab-due">${item.known ? 'Marked learned' : Number(item.dueAt || item.savedAt || 0) <= Date.now() ? 'Due now' : `Next review ${new Date(item.dueAt).toLocaleDateString()}`}</div><div class="language-vocab-actions"><button type="button" data-vocab-action="review" data-vocab-id="${escapeHtml(item.id)}">Read in context</button><button type="button" data-vocab-action="speak" data-vocab-id="${escapeHtml(item.id)}">Hear word</button><button type="button" data-vocab-action="dictionary" data-vocab-id="${escapeHtml(item.id)}">Dictionary</button><button type="button" data-vocab-action="copy" data-vocab-id="${escapeHtml(item.id)}">Copy</button><button type="button" data-vocab-action="known" data-vocab-id="${escapeHtml(item.id)}">${item.known ? 'Mark to review' : 'Mark learned'}</button><button type="button" data-vocab-action="delete" data-vocab-id="${escapeHtml(item.id)}">Delete</button></div><details class="language-vocab-review"><summary>Review recall · choose interval</summary><div class="language-vocab-grade-row"><button type="button" data-vocab-action="grade-again" data-vocab-id="${escapeHtml(item.id)}">Again</button><button type="button" data-vocab-action="grade-hard" data-vocab-id="${escapeHtml(item.id)}">Hard</button><button type="button" data-vocab-action="grade-good" data-vocab-id="${escapeHtml(item.id)}">Good</button><button type="button" data-vocab-action="grade-easy" data-vocab-id="${escapeHtml(item.id)}">Easy</button></div></details></article>`).join('');
  }
  function gradeVocabularyItem(item, grade) {
    const now = Date.now();
    const repetitions = Math.max(0, Number(item.repetitions) || 0);
    let interval = Math.max(0, Number(item.intervalDays) || 0);
    let ease = Math.max(1.3, Math.min(3, Number(item.ease) || 2.5));
    if (grade === 'again') { interval = 0; ease = Math.max(1.3, ease - 0.2); item.dueAt = now + 10 * 60 * 1000; item.repetitions = 0; }
    else if (grade === 'hard') { interval = Math.max(1, interval ? interval * 1.2 : 1); ease = Math.max(1.3, ease - 0.1); item.dueAt = now + interval * 86400000; item.repetitions = repetitions + 1; }
    else if (grade === 'good') { interval = repetitions === 0 ? 1 : Math.max(1, interval * ease); item.dueAt = now + interval * 86400000; item.repetitions = repetitions + 1; }
    else if (grade === 'easy') { interval = repetitions === 0 ? 3 : Math.max(2, interval * (ease + 0.5)); ease = Math.min(3, ease + 0.15); item.dueAt = now + interval * 86400000; item.repetitions = repetitions + 1; }
    item.intervalDays = Math.round(interval * 100) / 100; item.ease = Math.round(ease * 100) / 100; item.lastReviewedAt = now; item.updatedAt = now;
    status(`${item.word}: ${grade === 'again' ? 'review again in 10 minutes' : `next review in about ${Math.max(1, Math.round(interval))} day(s)`}.`);
  }
  function speakText(text, { preview = false, rate = settings.speechRate } = {}) {
    if (!text || !('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) { status('Speech is not supported by this browser.'); return; }
    stopSpeech();
    const utterance = new SpeechSynthesisUtterance(String(text));
    utterance.lang = settings.speechLanguage === 'auto' ? inferSpeechLanguage({ text }) : settings.speechLanguage;
    utterance.rate = rate; utterance.pitch = settings.speechPitch; utterance.volume = settings.speechVolume;
    const voice = availableVoices.find(item => item.voiceURI === settings.voiceURI);
    if (voice) { utterance.voice = voice; utterance.lang = voice.lang || utterance.lang; }
    utterance.onstart = () => { if (preview) status(`Previewing ${voice?.name || 'the selected device voice'}…`); announceSpeech(true); };
    utterance.onend = () => { announceSpeech(false); if (preview) status(`Voice preview finished${voice?.name ? ` · ${voice.name}` : ''}.`); };
    utterance.onerror = () => { announceSpeech(false); if (preview) status('Voice preview failed. Try another available voice.'); };
    window.speechSynthesis.speak(utterance);
  }
  function exportVocabulary(format) {
    const items = vocabulary(); if (!items.length) { status('Save a few words before exporting your vocabulary.'); return; }
    let content = '', mime = 'text/plain;charset=utf-8', extension = 'txt';
    if (format === 'json') { content = JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), vocabulary: items }, null, 2); mime = 'application/json;charset=utf-8'; extension = 'json'; }
    else if (format === 'csv') {
      const columns = ['word','sentence','documentTitle','sourceUrl','page','section','known','dueAt','intervalDays','ease','personalNote'];
      const cell = value => `"${String(value ?? '').replace(/"/g,'""')}"`;
      content = [columns.map(cell).join(','), ...items.map(item => columns.map(key => cell(item[key])).join(','))].join('\r\n'); mime = 'text/csv;charset=utf-8'; extension = 'csv';
    } else {
      content = ['# Folio Vocabulary Export', '', `Exported: ${new Date().toLocaleString()}`, '', ...items.map(item => `## ${item.word}\n\n${item.sentence ? `> ${item.sentence}\n\n` : ''}${item.personalNote ? `${item.personalNote}\n\n` : ''}- Source: ${item.documentTitle || 'Book'}${item.page ? `, page ${item.page}` : item.section ? `, ${item.section}` : ''}\n- Status: ${item.known ? 'Learned' : 'To review'}\n- Next review: ${item.dueAt ? new Date(item.dueAt).toLocaleString() : 'Not scheduled'}`).join('\n\n')];
      content = content.join(''); mime = 'text/markdown;charset=utf-8'; extension = 'md';
    }
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement('a'); link.href = url; link.download = `folio-vocabulary-${new Date().toISOString().slice(0,10)}.${extension}`; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500); status(`Vocabulary exported as ${extension.toUpperCase()}.`);
  }
  function useVocabularyItem(id, action) {
    const items = vocabulary(); const item = items.find(entry => entry.id === id); if (!item) return;
    if (action === 'dictionary') { openDictionary(item.word); return; }
    if (action === 'copy') { void copyText(item.word); return; }
    if (action === 'speak') { speakText(item.word, { rate: Math.min(settings.speechRate, 0.85) }); return; }
    if (action.startsWith('grade-')) { gradeVocabularyItem(item, action.slice(6)); writeVocabulary(items); return; }
    if (action === 'delete') { writeVocabulary(items.filter(entry => entry.id !== id)); status(`Removed “${item.word}”.`); return; }
    if (action === 'known') { item.known = !item.known; item.updatedAt = Date.now(); if (!item.known) item.dueAt = Date.now(); writeVocabulary(items); return; }
    if (action === 'review') {
      const idx = sentences.findIndex(sentence => sentence.docKey === item.docKey && sentence.page === item.page && sentence.blockId === item.blockId && sentence.text === item.sentence);
      if (idx >= 0) { sentenceIndex = idx; switchTab('reader'); renderSentence(); return; }
      if (item.docType === 'pdf') {
        const active = window.FolioPDFStudy?.getCurrentDocument?.();
        if (active?.key !== item.docKey) {
          const pdfId = String(item.docKey || '').replace(/^pdf:/, '');
          if (!pdfId) { status('The source PDF reference is missing.'); return; }
          window.dispatchEvent(new CustomEvent('folio:resume-reading', { detail: { type: 'pdf', id: pdfId } }));
          status('Opening the saved PDF…');
          const expectedKey = item.docKey;
          let attempts = 0;
          const waitForPdf = async () => {
            while (attempts++ < 80) {
              if (window.FolioPDFStudy?.getCurrentDocument?.()?.key === expectedKey) {
                switchTab('reader'); await loadSentences();
                const nextIndex = sentences.findIndex(sentence => sentence.page === item.page && sentence.text === item.sentence);
                if (nextIndex >= 0) { sentenceIndex = nextIndex; renderSentence(); }
                return;
              }
              await new Promise(resolve => setTimeout(resolve, 200));
            }
            status('Could not reopen that PDF. Check that it is still saved in the local library.');
          };
          void waitForPdf(); return;
        }
        switchTab('reader'); void loadSentences().then(() => { const nextIndex = sentences.findIndex(sentence => sentence.page === item.page && sentence.text === item.sentence); if (nextIndex >= 0) { sentenceIndex = nextIndex; renderSentence(); } }); return;
      }
      if (item.docType === 'html' && item.sourceUrl) {
        switchTab('reader');
        void window.FolioReaderStudyApi?.navigateToStudyEntry?.({ type: 'html', sourceUrl: item.sourceUrl, blockId: item.blockId }).then(async () => {
          await loadSentences();
          const nextIndex = sentences.findIndex(sentence => sentence.blockId === item.blockId && sentence.text === item.sentence);
          if (nextIndex >= 0) { sentenceIndex = nextIndex; renderSentence(); }
        });
        return;
      }
      status(`Saved from ${item.documentTitle || 'another book'}; open that document to review the source sentence.`);
      return;
    }
  }
  function switchTab(tab) {
    activeTab = tab === 'vocabulary' ? 'vocabulary' : 'reader';
    $$('.language-tab').forEach(button => { const active = button.dataset.languageTab === activeTab; button.classList.toggle('is-active', active); button.setAttribute('aria-selected', String(active)); });
    $('#languageReaderPane').hidden = activeTab !== 'reader'; $('#languageVocabularyPane').hidden = activeTab !== 'vocabulary';
    const player = $('#languagePlayer'); if (player) player.hidden = activeTab !== 'reader';
    if (activeTab === 'vocabulary') renderVocabulary();
  }
  function closeModal() {
    const modal = $('#languageLearningModal'), backdrop = $('#modalBackdrop');
    if (window.FolioReaderStudyApi?.closeModal) { /* normal reader close is handled by data-close-modal */ }
    if (modal && !modal.hidden) {
      modal.hidden = true;
      if (backdrop && !$$('.modal-backdrop .modal').some(node => !node.hidden)) backdrop.hidden = true;
      document.body.classList.remove('modal-open');
    }
    stopSpeech();
  }
  function open() {
    const modal = $('#languageLearningModal');
    if (!modal) return;
    const bridge = window.FolioReaderStudyApi?.openLanguageMode;
    if (typeof bridge === 'function') bridge.call(window.FolioReaderStudyApi);
    if (modal.hidden) { $('#modalBackdrop').hidden = false; modal.hidden = false; document.body.classList.add('modal-open'); render(); }
  }
  function refreshVoices() {
    const select = $('#languageVoiceSelect'); if (!select) return;
    try { availableVoices = window.speechSynthesis?.getVoices?.() || []; } catch (_) { availableVoices = []; }
    const language = $('#languageSpeechLanguage')?.value || settings.speechLanguage;
    const normalizedLang = language === 'auto' ? '' : language.toLowerCase().split('-')[0];
    const matchingVoices = availableVoices.filter(voice => !normalizedLang || String(voice.lang || '').toLowerCase().startsWith(normalizedLang));
    const hasMatchingVoice = !normalizedLang || matchingVoices.length > 0;
    let voices = matchingVoices;
    if (!voices.length && normalizedLang) voices = availableVoices;
    voices.sort((a,b) => Number(settings.favoriteVoiceURIs.includes(b.voiceURI)) - Number(settings.favoriteVoiceURIs.includes(a.voiceURI)) || a.name.localeCompare(b.name));
    let previous = settings.voiceURI;
    const rememberedVoice = availableVoices.find(voice => voice.voiceURI === previous);
    if (rememberedVoice && normalizedLang && !String(rememberedVoice.lang || '').toLowerCase().startsWith(normalizedLang)) {
      settings.voiceURI = ''; previous = ''; snapshotLanguagePrefs(); save(SETTINGS_KEY, settings);
    }
    select.innerHTML = '<option value="">System default voice</option>' + voices.map(voice => `<option value="${escapeHtml(voice.voiceURI)}">${settings.favoriteVoiceURIs.includes(voice.voiceURI) ? '★ ' : ''}${escapeHtml(voice.name)} · ${escapeHtml(voice.lang || 'unknown language')}${voice.localService ? ' · on device' : ''}</option>`).join('');
    select.value = voices.some(voice => voice.voiceURI === previous) ? previous : '';
    const statusNode = $('#languageVoiceAvailability');
    if (statusNode) {
      if (!availableVoices.length) statusNode.textContent = 'No voices reported yet. Your browser may load voices shortly.';
      else if (!hasMatchingVoice) statusNode.textContent = `No ${language} voice is installed. Showing ${voices.length} available voices; try another language or the system default.`;
      else statusNode.textContent = `${voices.length} matching voice(s) · ${voices.filter(voice => voice.localService).length} available on device`;
    }
    const favourite = $('#languageFavoriteVoice'); const selected = voices.find(voice => voice.voiceURI === select.value);
    if (favourite) { favourite.disabled = !selected; favourite.setAttribute('aria-pressed', String(Boolean(selected && settings.favoriteVoiceURIs.includes(selected.voiceURI)))); favourite.textContent = selected && settings.favoriteVoiceURIs.includes(selected.voiceURI) ? '★ Saved voice' : '☆ Save voice'; }
    const summary = $('#languageVoiceSummary'); if (summary) { const langLabel = $('#languageSpeechLanguage')?.selectedOptions?.[0]?.textContent || settings.speechLanguage; summary.textContent = `${langLabel.split('(')[0].trim()} · ${selected?.name || 'System default'} · ${Number(settings.speechRate).toFixed(2).replace(/0$/,'')}×`; }
  }
  function syncSettingsUI() {
    const values = { languageSpeechLanguage: settings.speechLanguage, languageSpeechRate: String(settings.speechRate), languageSpeechPitch: String(settings.speechPitch), languageSpeechVolume: String(settings.speechVolume), languageHighlightStyle: settings.highlightStyle, languageHighlightColor: settings.highlightColor, languageRepeatCount: String(settings.repeatCount), languageSentencePause: String(settings.sentencePause), languageVoiceProfile: settings.voiceProfile };
    Object.entries(values).forEach(([id,value]) => { const node = document.getElementById(id); if (node && [...node.options || []].some(option => option.value === value)) node.value = value; });
    $('#languageSpeechPitch').value = String(settings.speechPitch); $('#languageSpeechVolume').value = String(settings.speechVolume);
    $('#languageLineFocus').checked = settings.lineFocus; $('#languageSpeakContinuous').checked = settings.speechContinuous;
    $('#languageRepeatContinuous').checked = settings.repeatCount === 2;
    $('#languageAutoScroll').checked = settings.autoScroll; $('#languagePauseOnHidden').checked = settings.pauseWhenHidden;
    $('#languageDictionaryTemplate').value = settings.dictionaryTemplate;
    $('#languagePitchOutput').textContent = Number(settings.speechPitch).toFixed(1); $('#languageVolumeOutput').textContent = `${Math.round(settings.speechVolume * 100)}%`;
    refreshVoices(); applyHighlightPreferences();
  }
  function render() {
    settings = normalizeSettings(safeParse(SETTINGS_KEY, settings));
    syncSettingsUI(); renderVocabulary();
    const doc = currentDocument();
    if (!doc) { activeDocument = null; sentences = []; $('#languageDocumentMeta').textContent = 'Open a Gutenberg book or PDF to begin.'; renderSentence(); status('Open a book or PDF first.'); return; }
    if (activeDocument?.key === doc.key && sentences.length) { activeDocument = doc; $('#languageDocumentMeta').textContent = `${doc.title} · ${doc.type === 'pdf' ? `${doc.pageCount || 'PDF'} pages` : 'Book text'}`; renderSentence(); return; }
    void loadSentences();
  }
  function setSetting(key, value) { settings = normalizeSettings({ ...settings, [key]: value }); if (LANGUAGE_PREF_FIELDS.includes(key)) snapshotLanguagePrefs(); save(SETTINGS_KEY, settings); applyHighlightPreferences(); }
  function setVoiceProfile(profile) {
    const presets = {
      natural: { speechRate: 1, speechPitch: 1, speechVolume: 1, highlightStyle: 'word', sentencePause: 0, repeatCount: 1 },
      slow: { speechRate: 0.7, speechPitch: 1, speechVolume: 1, highlightStyle: 'word', sentencePause: 700, repeatCount: 1 },
      pronunciation: { speechRate: 0.65, speechPitch: 1, speechVolume: 1, highlightStyle: 'sentence', sentencePause: 700, repeatCount: 3 },
      fast: { speechRate: 1.3, speechPitch: 1, speechVolume: 1, highlightStyle: 'sentence', sentencePause: 0, repeatCount: 1 },
      custom: {}
    };
    settings = normalizeSettings({ ...settings, voiceProfile: profile, ...(presets[profile] || {}) }); snapshotLanguagePrefs(); save(SETTINGS_KEY, settings); syncSettingsUI(); status(`Voice profile: ${profile}.`);
  }
  function speakSentence() {
    const sentence = sentences[sentenceIndex];
    if (!sentence) { status('No sentence to read aloud.'); return; }
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) { status('Text-to-speech is not supported by this browser.'); return; }
    try { window.speechSynthesis.cancel(); } catch (_) {}
    speechSequenceActive = Boolean($('#languageSpeakContinuous')?.checked);
    speechRepeatRemaining = settings.repeatCount === 0 ? Number.POSITIVE_INFINITY : Math.max(0, settings.repeatCount - 1);
    speechBoundarySeen = false; activeSpeechWord = -1; speechGeneration++;
    speakCurrentSentence(speechGeneration);
  }
  function inferSpeechLanguage(sentence) {
    const text = String(sentence?.text || '').slice(0, 1200);
    if (/[\u0900-\u097F]/u.test(text)) return 'hi-IN';
    if (/[\u3040-\u30FF]/u.test(text)) return 'ja-JP';
    if (/[\uAC00-\uD7AF]/u.test(text)) return 'ko-KR';
    if (/[\u4E00-\u9FFF]/u.test(text)) return 'zh-CN';
    if (/[\u0600-\u06FF]/u.test(text)) return 'ar';
    if (/[\u0400-\u04FF]/u.test(text)) return 'ru-RU';
    // Conservative heuristics for Latin-script languages. Prefer strong spelling
    // signals and several common words over guessing from a single short token.
    const sample = ` ${text.toLocaleLowerCase()} `;
    const hasWords = words => words.reduce((count, word) => count + (sample.includes(` ${word} `) ? 1 : 0), 0);
    if (/[ãõ]/u.test(sample) || (/[ç]/u.test(sample) && hasWords(['não','uma','com','para','você','são']) >= 2)) return 'pt-BR';
    if (/[¿¡ñ]/u.test(sample) || hasWords(['el','los','las','una','para','pero','porque','está','que']) >= 3) return 'es-ES';
    if (/[œæ]/u.test(sample) || (/[àâêëîïôûùÿ]/u.test(sample) && hasWords(['le','les','des','une','dans','avec','pour','est','mais']) >= 2)) return 'fr-FR';
    if (/[äöüß]/u.test(sample) || hasWords(['der','die','das','und','nicht','mit','ist','ein','eine']) >= 3) return 'de-DE';
    if (hasWords(['il','lo','gli','della','che','con','per','una','sono','questo']) >= 3) return 'it-IT';
    const documentLanguage = activeDocument?.language || document.documentElement.lang || '';
    if (/^[a-z]{2,3}(?:-[A-Z0-9]{2,8})*$/i.test(documentLanguage) && documentLanguage !== 'und') return documentLanguage;
    return navigator.language || 'en-US';
  }
  function speakCurrentSentence(generation = speechGeneration) {
    const sentence = sentences[sentenceIndex];
    if (!sentence || !('SpeechSynthesisUtterance' in window) || generation !== speechGeneration) { if (!sentence) stopSpeech(); return; }
    const utterance = new SpeechSynthesisUtterance(sentence.text);
    const voice = availableVoices.find(item => item.voiceURI === settings.voiceURI);
    utterance.lang = voice?.lang || (settings.speechLanguage === 'auto' ? inferSpeechLanguage(sentence) : settings.speechLanguage);
    if (voice) utterance.voice = voice;
    utterance.rate = settings.speechRate; utterance.pitch = settings.speechPitch; utterance.volume = settings.speechVolume;
    activeUtterance = utterance; speechBoundarySeen = false; activeSpeechWord = -1;
    utterance.onstart = () => {
      if (generation !== speechGeneration) return;
      $('#languageSpeakSentence').textContent = '♫ Reading sentence…'; $('#languageStopSpeech').disabled = false;
      $('#languageSentenceStage .language-sentence-card.is-current')?.classList.add('is-speaking');
      if (settings.highlightStyle === 'paragraph') $('#languageSentenceStage')?.classList.add('is-speaking');
      renderPlayerState('Reading aloud'); announceSpeech(true);
    };
    utterance.onboundary = event => {
      if (generation !== speechGeneration || !['word', undefined, ''].includes(event.name)) return;
      if (settings.highlightStyle === 'word' || settings.highlightStyle === 'underline') applySpeechWord(Number(event.charIndex));
      else speechBoundarySeen = true;
    };
    utterance.onend = () => {
      if (generation !== speechGeneration) return;
      activeUtterance = null; announceSpeech(false);
      $$('.is-speaking-word').forEach(node => node.classList.remove('is-speaking-word'));
      $$('.language-sentence-card.is-speaking').forEach(node => node.classList.remove('is-speaking'));
      $('#languageSentenceStage')?.classList.remove('is-speaking');
      if (!speechBoundarySeen && settings.highlightStyle === 'word') status('This voice does not report word timings; using sentence-level follow-along instead.');
      if (Number.isFinite(speechRepeatRemaining) && speechRepeatRemaining > 0) {
        speechRepeatRemaining -= 1;
        window.setTimeout(() => { if (generation === speechGeneration) speakCurrentSentence(generation); }, Math.max(80, settings.sentencePause));
      } else if (!Number.isFinite(speechRepeatRemaining) && speechRepeatRemaining === Number.POSITIVE_INFINITY) {
        window.setTimeout(() => { if (generation === speechGeneration) speakCurrentSentence(generation); }, Math.max(80, settings.sentencePause));
      } else if (speechSequenceActive && sentenceIndex < sentences.length - 1) {
        sentenceIndex += 1; renderSentence();
        window.setTimeout(() => { if (speechSequenceActive && generation === speechGeneration) speakCurrentSentence(generation); }, settings.sentencePause || 90);
      } else {
        speechSequenceActive = false; speechRepeatRemaining = 0;
        $('#languageSpeakSentence').textContent = '▶ Read sentence aloud'; $('#languageStopSpeech').disabled = true;
        renderPlayerState('Finished sentence');
      }
    };
    utterance.onerror = event => {
      if (generation !== speechGeneration || event.error === 'interrupted' || event.error === 'canceled') return;
      speechSequenceActive = false; activeUtterance = null; announceSpeech(false); $('#languageSpeakSentence').textContent = '▶ Read sentence aloud'; $('#languageStopSpeech').disabled = true;
      status('The selected voice could not read this sentence. Try another voice.'); renderPlayerState('Speech unavailable');
    };
    window.speechSynthesis.speak(utterance);
  }
  function pauseResumeSpeech() {
    const api = window.speechSynthesis; if (!api || !activeUtterance) { speakSentence(); return; }
    try { if (api.paused) { api.resume(); announceSpeech(true); renderPlayerState('Reading aloud'); } else { api.pause(); announceSpeech(false); renderPlayerState('Paused'); } } catch (_) { status('Pause/resume is not supported by this voice.'); }
  }
  function stopSpeech() {
    speechGeneration++; speechSequenceActive = false; speechRepeatRemaining = 0; activeUtterance = null; speechPausedByApp = false; announceSpeech(false);
    try { window.speechSynthesis?.cancel(); } catch (_) {}
    $$('.is-speaking-word').forEach(node => node.classList.remove('is-speaking-word'));
    $$('.language-sentence-card.is-speaking').forEach(node => node.classList.remove('is-speaking'));
    $('#languageSentenceStage')?.classList.remove('is-speaking');
    const button = $('#languageSpeakSentence'); if (button) button.textContent = '▶ Read sentence aloud';
    const stop = $('#languageStopSpeech'); if (stop) stop.disabled = true;
    renderPlayerState('Ready to read');
  }
  function openSource(sentence = sentences[sentenceIndex]) {
    if (!sentence) return;
    closeModal();
    if (sentence.docType === 'pdf') {
      if (window.FolioPDFStudy?.getCurrentDocument?.()?.key === sentence.docKey) window.FolioPDFStudy.navigateToPage(sentence.page || 1);
      else status('Reopen this PDF from your library to return to its source page.');
      return;
    }
    void window.FolioReaderStudyApi?.navigateToStudyEntry?.({ type: 'html', sourceUrl: sentence.sourceUrl, blockId: sentence.blockId, docKey: sentence.docKey });
  }
  function bind() {
    const launch = event => { event?.preventDefault?.(); open(); };
    $('#languageModeOpen')?.addEventListener('click', launch);
    $('#languageLearningInline')?.addEventListener('click', launch);
    $('#languageModeDock')?.addEventListener('click', launch);
    $('#languagePreviousSentence')?.addEventListener('click', () => { stopSpeech(); moveSentence(-1); });
    $('#languageNextSentence')?.addEventListener('click', () => { stopSpeech(); moveSentence(1); });
    $('#languagePlayerPrevious')?.addEventListener('click', () => { stopSpeech(); moveSentence(-1); });
    $('#languagePlayerNext')?.addEventListener('click', () => { stopSpeech(); moveSentence(1); });
    $('#languagePlayerPlay')?.addEventListener('click', () => activeUtterance ? pauseResumeSpeech() : speakSentence());
    $('#languagePauseSpeech')?.addEventListener('click', pauseResumeSpeech);
    $('#languageRepeatSentence')?.addEventListener('click', () => { stopSpeech(); speechSequenceActive = false; speechRepeatRemaining = Math.max(0, settings.repeatCount === 0 ? 3 : settings.repeatCount - 1); speakSentence(); });
    $('#languageLineFocus')?.addEventListener('change', event => { setSetting('lineFocus', event.target.checked); renderSentence(); });
    $('#languageReload')?.addEventListener('click', () => { if (activeDocument?.key) sentenceCache.delete(activeDocument.key); void loadSentences(true); });
    $('#languageCancelLoad')?.addEventListener('click', () => { cancelled = true; loadGeneration++; status('Sentence preparation cancelled. You can try again.'); $('#languageReload').disabled = false; $('#languageCancelLoad').hidden = true; });
    $('#languageSentenceStage')?.addEventListener('click', event => {
      const word = event.target.closest('[data-language-word]');
      if (word) { selectWord(word.dataset.languageWord, Number(word.closest('[data-language-sentence-index]')?.dataset.languageSentenceIndex ?? sentenceIndex)); return; }
      const jump = event.target.closest('[data-language-jump]'); if (jump) { stopSpeech(); sentenceIndex = Number(jump.dataset.languageJump) || 0; renderSentence(); }
    });
    $('#languageCopyWord')?.addEventListener('click', () => { if (selectedWord) void copyText(selectedWord); });
    $('#languageSaveWord')?.addEventListener('click', saveVocabularyWord);
    $('#languageSpeakWord')?.addEventListener('click', () => speakText(selectedWord, { rate: Math.min(settings.speechRate, 0.85) }));
    $('#languageOpenDictionary')?.addEventListener('click', () => openDictionary());
    $('#languageDictionaryTemplate')?.addEventListener('change', event => setSetting('dictionaryTemplate', event.target.value));
    $('#languageSpeechLanguage')?.addEventListener('change', event => changeSpeechLanguage(event.target.value));
    $('#languageVoiceSelect')?.addEventListener('change', event => { setSetting('voiceURI', event.target.value); refreshVoices(); });
    $('#languageSpeechRate')?.addEventListener('change', event => { setSetting('speechRate', event.target.value); settings.voiceProfile = 'custom'; snapshotLanguagePrefs(); save(SETTINGS_KEY, settings); $('#languageVoiceProfile').value = 'custom'; });
    $('#languageSpeechPitch')?.addEventListener('input', event => { $('#languagePitchOutput').textContent = Number(event.target.value).toFixed(1); setSetting('speechPitch', event.target.value); settings.voiceProfile = 'custom'; snapshotLanguagePrefs(); save(SETTINGS_KEY, settings); $('#languageVoiceProfile').value = 'custom'; });
    $('#languageSpeechVolume')?.addEventListener('input', event => { $('#languageVolumeOutput').textContent = `${Math.round(Number(event.target.value) * 100)}%`; setSetting('speechVolume', event.target.value); settings.voiceProfile = 'custom'; snapshotLanguagePrefs(); save(SETTINGS_KEY, settings); $('#languageVoiceProfile').value = 'custom'; });
    $('#languageVoiceProfile')?.addEventListener('change', event => setVoiceProfile(event.target.value));
    $('#languagePreviewVoice')?.addEventListener('click', () => speakText('This is a preview of your selected voice. Folio is ready to read with you.', { preview: true, rate: 0.9 }));
    $('#languageFavoriteVoice')?.addEventListener('click', () => {
      const uri = $('#languageVoiceSelect')?.value; if (!uri) { status('Choose an available device voice first.'); return; }
      const favourites = new Set(settings.favoriteVoiceURIs); favourites.has(uri) ? favourites.delete(uri) : favourites.add(uri);
      setSetting('favoriteVoiceURIs', [...favourites]); refreshVoices();
      status(favourites.has(uri) ? 'Voice saved to favourites.' : 'Voice removed from favourites.');
    });
    $('#languageHighlightStyle')?.addEventListener('change', event => setSetting('highlightStyle', event.target.value));
    $('#languageHighlightColor')?.addEventListener('change', event => setSetting('highlightColor', event.target.value));
    $('#languageRepeatCount')?.addEventListener('change', event => { setSetting('repeatCount', Number(event.target.value)); $('#languageRepeatContinuous').checked = Number(event.target.value) === 2; });
    $('#languageSentencePause')?.addEventListener('change', event => setSetting('sentencePause', Number(event.target.value)));
    $('#languageAutoScroll')?.addEventListener('change', event => setSetting('autoScroll', event.target.checked));
    $('#languagePauseOnHidden')?.addEventListener('change', event => setSetting('pauseWhenHidden', event.target.checked));
    $('#languageSpeakContinuous')?.addEventListener('change', event => setSetting('speechContinuous', event.target.checked));
    $('#languageRepeatContinuous')?.addEventListener('change', event => { const count = event.target.checked ? 2 : 1; setSetting('repeatCount', count); $('#languageRepeatCount').value = String(count); });
    $('#languageSpeakSentence')?.addEventListener('click', speakSentence);
    $('#languageStopSpeech')?.addEventListener('click', stopSpeech);
    $('#languageOpenSource')?.addEventListener('click', () => openSource());
    $$('.language-tab').forEach(button => button.addEventListener('click', () => switchTab(button.dataset.languageTab)));
    $$('[data-language-mode]').forEach(button => button.addEventListener('click', () => applyMode(button.dataset.languageMode)));
    $('#languageVocabularySearch')?.addEventListener('input', renderVocabulary);
    $('#languageVocabularyFilter')?.addEventListener('change', renderVocabulary);
    $('#languageVocabularyList')?.addEventListener('click', event => { const button = event.target.closest('[data-vocab-action]'); if (button) useVocabularyItem(button.dataset.vocabId, button.dataset.vocabAction); });
    $('#languageExportVocabularyMd')?.addEventListener('click', () => exportVocabulary('md'));
    $('#languageExportVocabularyCsv')?.addEventListener('click', () => exportVocabulary('csv'));
    $('#languageExportVocabularyJson')?.addEventListener('click', () => exportVocabulary('json'));
    $('#languageLearningModal')?.addEventListener('click', event => { if (event.target.closest('[data-close-modal]')) stopSpeech(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && settings.pauseWhenHidden && activeUtterance && !window.speechSynthesis?.paused) {
        speechPausedByApp = true; announceSpeech(false); try { window.speechSynthesis?.pause(); renderPlayerState('Paused while Folio is hidden'); } catch (_) {}
      } else if (!document.hidden && speechPausedByApp) {
        speechPausedByApp = false; announceSpeech(true); try { window.speechSynthesis?.resume(); renderPlayerState('Resumed'); } catch (_) {}
      }
    });
    document.addEventListener('keydown', event => {
      const modal = $('#languageLearningModal'); if (!modal || modal.hidden || event.ctrlKey || event.metaKey || event.altKey) return;
      const tag = event.target?.tagName?.toUpperCase(); if (['INPUT','TEXTAREA','SELECT','BUTTON'].includes(tag) || event.target?.isContentEditable) return;
      if (event.code === 'Space') { event.preventDefault(); pauseResumeSpeech(); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); stopSpeech(); moveSentence(-1); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); stopSpeech(); moveSentence(1); }
      else if (event.key.toLowerCase() === 'r') { event.preventDefault(); stopSpeech(); speakSentence(); }
    });
    $('#pwaInstallCard')?.addEventListener('pointerdown', () => { /* prevent mobile selection from disrupting reader actions */ });
    $('#languageVocabularyCount').textContent = String(vocabulary().length);
    syncSettingsUI();
    try { window.speechSynthesis?.addEventListener?.('voiceschanged', refreshVoices); } catch (_) {}
    if (window.speechSynthesis && !window.speechSynthesis.addEventListener) window.speechSynthesis.onvoiceschanged = refreshVoices;
    if (!('speechSynthesis' in window)) {
      $('#languageSpeakSentence').disabled = true; $('#languageSpeakSentence').title = 'Text-to-speech is not available in this browser.';
      $('#languagePlayerPlay').disabled = true; $('#languagePreviewVoice').disabled = true;
    }
  }
  function openListening(options = {}) {
    open(); switchTab('reader');
    if (settings.mode !== 'listen') setSetting('mode', 'listen');
    if (options.autoplay) {
      if (sentences.length) speakSentence();
      else { pendingAutoplay = true; status('Preparing the listening position…'); void loadSentences(); }
    }
  }
  function play() {
    if (sentences.length) speakSentence();
    else { pendingAutoplay = true; status('Preparing text for listening…'); void loadSentences(); }
  }
  function next() { stopSpeech(); moveSentence(1); }
  function previous() { stopSpeech(); moveSentence(-1); }
  window.FolioLanguageLearning = { open, openListening, play, pause: pauseResumeSpeech, stop: stopSpeech, next, previous, render, loadSentences, vocabulary, splitSentences, exportVocabulary, getState: () => ({ sentenceCount: sentences.length, sentenceIndex, activeDocument: activeDocument?.key || null, mode: settings.mode, voices: availableVoices.length, speaking: Boolean(activeUtterance && !window.speechSynthesis?.paused), sentence: sentences[sentenceIndex] ? { ...sentences[sentenceIndex] } : null }) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true }); else bind();
})();
