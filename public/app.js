(() => {
  'use strict';

  const LAST_HTML_KEY = 'folio-last-html-id-v1';
  let restoringHtmlPosition=false;
  const STORAGE = {
    settings: 'folio-settings-v1',
    library: 'folio-library-v1',
    bookmarks: 'folio-bookmarks-v1',
    positions: 'folio-positions-v1'
  };
  const defaults = {
    theme: 'zen', trueBlack: false, font: 'serif', fontSize: 19, lineHeight: 1.85,
    textWidth: 680, textAlign: 'left', paragraphSpacing: '1.2',
    letterSpacing: '0em', wordSpacing: '0em', paragraphIndent: true,
    readingPreset: 'comfortable', focusMode: false, dropCap: true
  };
  // Prefer installed local fonts and fall back to widely available system faces. No remote font
  // request is required, so the reader remains fast and usable offline.
  const fontStacks = {
    serif: 'Georgia, "Times New Roman", serif',
    bookerly: 'Bookerly, "Palatino Linotype", "Book Antiqua", Georgia, serif',
    literata: '"Literata Variable", Literata, "Iowan Old Style", "Palatino Linotype", Georgia, serif',
    palatino: '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif',
    charter: 'Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif',
    sans: 'Arial, Helvetica, sans-serif',
    atkinson: '"Atkinson Hyperlegible", "Trebuchet MS", Arial, sans-serif',
    dyslexic: 'Verdana, Arial, sans-serif'
  };
  const readerPresets = {
    kindle: { font: 'bookerly', fontSize: 19, lineHeight: 1.82, textWidth: 660, textAlign: 'left', paragraphSpacing: '1.2', letterSpacing: '0em', wordSpacing: '0.03em', paragraphIndent: true, dropCap: false },
    comfortable: { font: 'serif', fontSize: 19, lineHeight: 1.85, textWidth: 680, textAlign: 'left', paragraphSpacing: '1.2', letterSpacing: '0em', wordSpacing: '0em', paragraphIndent: true, dropCap: true },
    'large-print': { font: 'palatino', fontSize: 24, lineHeight: 1.78, textWidth: 720, textAlign: 'left', paragraphSpacing: '1.2', letterSpacing: '0em', wordSpacing: '0.03em', paragraphIndent: false, dropCap: false },
    'easy-tracking': { font: 'atkinson', fontSize: 19, lineHeight: 1.9, textWidth: 700, textAlign: 'left', paragraphSpacing: '1.7', letterSpacing: '0.015em', wordSpacing: '0.06em', paragraphIndent: false, dropCap: false }
  };
  const typographyKeys = new Set(['font', 'fontSize', 'lineHeight', 'textWidth', 'textAlign', 'paragraphSpacing', 'letterSpacing', 'wordSpacing', 'paragraphIndent', 'dropCap']);
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const safeParse = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) { return fallback; }
  };
  const save = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private browsing or quota; the reader still works */ }
  };
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const safeId = (value) => String(value || '').replace(/[^a-zA-Z0-9_-]/g, '-');
  const formatNumber = (value) => new Intl.NumberFormat().format(value || 0);
  const titleCase = (value) => String(value || '').replace(/\s+/g, ' ').trim();

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  }

  function normalizeSettings(value = {}) {
    const raw = value && typeof value === 'object' ? value : {};
    const normalized = { ...defaults, ...raw };
    const legacyTheme = String(normalized.theme || '');
    const themeAliases = { paper: 'zen', sepia: 'library', night: 'moonlit', black: 'moonlit' };
    normalized.theme = ['washi', 'xuan', 'library', 'zen', 'moonlit'].includes(legacyTheme) ? legacyTheme : (themeAliases[legacyTheme] || defaults.theme);
    normalized.trueBlack = typeof raw.trueBlack === 'boolean' ? raw.trueBlack : legacyTheme === 'black';
    normalized.font = Object.prototype.hasOwnProperty.call(fontStacks, normalized.font) ? normalized.font : defaults.font;
    normalized.fontSize = Math.round(clampNumber(normalized.fontSize, 15, 30, defaults.fontSize));
    normalized.lineHeight = clampNumber(normalized.lineHeight, 1.45, 2.25, defaults.lineHeight);
    // The previous build accepted unvalidated localStorage values. Clamp those legacy values
    // before they become CSS, so an old 20px width can never create a one-letter column.
    normalized.textWidth = Math.round(clampNumber(normalized.textWidth, 520, 860, defaults.textWidth) / 20) * 20;
    normalized.textAlign = ['left', 'justify'].includes(normalized.textAlign) ? normalized.textAlign : defaults.textAlign;
    normalized.paragraphSpacing = ['0.8', '1.2', '1.7'].includes(String(normalized.paragraphSpacing)) ? String(normalized.paragraphSpacing) : defaults.paragraphSpacing;
    normalized.letterSpacing = ['0em', '0.015em', '0.03em', '0.05em'].includes(String(normalized.letterSpacing)) ? String(normalized.letterSpacing) : defaults.letterSpacing;
    normalized.wordSpacing = ['0em', '0.03em', '0.06em', '0.1em'].includes(String(normalized.wordSpacing)) ? String(normalized.wordSpacing) : defaults.wordSpacing;
    normalized.paragraphIndent = raw.paragraphIndent !== false;
    const knownPreset = ['kindle', 'comfortable', 'large-print', 'easy-tracking', 'custom'].includes(raw.readingPreset);
    const hasLegacyTypography = ['font', 'fontSize', 'lineHeight', 'textWidth', 'textAlign', 'paragraphSpacing'].some(key => Object.prototype.hasOwnProperty.call(raw, key));
    normalized.readingPreset = knownPreset ? raw.readingPreset : (hasLegacyTypography ? 'custom' : defaults.readingPreset);
    normalized.focusMode = Boolean(normalized.focusMode);
    normalized.dropCap = normalized.dropCap !== false;
    return normalized;
  }

  let settings = normalizeSettings(safeParse(STORAGE.settings, {}));
  let book = null;
  let isLoading = false;
  let currentBlockId = '';
  let currentBlockIndex = 0;
  let currentSection = '';
  let scrollRaf = 0;
  let lastPositionWrite = 0;
  let activeModal = null;
  let pendingSearch = '';
  let htmlSearchMatches = [];
  let htmlSearchMatchIndex = -1;
  let htmlDiscoverOrigin = null;
  const textPaginationPromise=import('/text-pagination.mjs').catch(()=>null);
  let textPagination=null,textBookMode=false,textImmersive=false,textExtent=0,textLayoutToken=0,textAnchor=null,textLayoutPending=false,textResizeTimer=0,textMeasuredGeometry='',pendingTextTurn=0;
  const textViewport=()=>$('#htmlBookViewport');
  function htmlActive(){return Boolean(book)&&document.body.classList.contains('universal-html-mode')&&!document.body.classList.contains('pdf-mode');}
  function captureTextPlace(){return textPagination?.captureTextAnchor(renderedBlockElements,textViewport(),textBookMode)||null;}
  function textControls(){
    const v=textViewport(),previous=$('#htmlBookPrev'),next=$('#htmlBookNext'),counter=$('#htmlBookCounter');
    $('#htmlBookToggle').textContent=textBookMode?'Continuous reading':'Book pages';
    $('#htmlBookToggle').setAttribute('aria-pressed',String(textBookMode));
    previous.hidden=next.hidden=counter.hidden=!textBookMode;
    $('#htmlExitImmersive').hidden=!textImmersive;
    v.setAttribute('aria-busy',String(textLayoutPending));
    // Preserve the last committed controls during a relayout. A turn on those
    // controls is queued, not discarded; only a book with no measured extent
    // yet has no usable navigation.
    if(textLayoutPending){
      if(!textExtent){previous.disabled=next.disabled=true;counter.textContent='…';}
      return;
    }
    const width=v.clientWidth||1,pages=Math.max(1,Math.round(textExtent/width));
    counter.textContent=Math.min(Math.max(1,Math.round(v.scrollLeft/width)+1),pages)+' / '+pages;
    previous.disabled=!textExtent||v.scrollLeft<2;
    next.disabled=!textExtent||v.scrollLeft>=textExtent-width-2;
  }
  function setTextClasses(){document.body.classList.toggle('html-book-mode',textBookMode&&htmlActive());document.body.classList.toggle('html-reader-immersive',textImmersive&&htmlActive());textControls();}
  function textGeometry(){const v=textViewport();return v.clientWidth+'x'+v.clientHeight;}
  function measureTextBook(){const v=textViewport(),article=$('#readingContent'),w=v.clientWidth,h=v.clientHeight;if(!w||!h)return false;const side=Math.max(14,Math.round((w-Math.min(settings.textWidth,w-28))/2));article.style.setProperty('--html-book-width',w+'px');article.style.setProperty('--html-book-height',h+'px');article.style.setProperty('--html-book-side',side+'px');article.style.setProperty('--html-book-extent',w+'px');const origin=v.getBoundingClientRect().left-v.scrollLeft;const last=renderedBlockElements.at(-1);const rect=last?.getClientRects();const right=rect?.length?rect[rect.length-1].right-origin+side:w;textExtent=textPagination.pageExtent(right,w);article.style.setProperty('--html-book-extent',textExtent+'px');textMeasuredGeometry=textGeometry();return true;}
  function textBookPosition(){const v=textViewport();return textBookMode&&v.clientWidth&&v.clientHeight?{column:Math.round(v.scrollLeft/v.clientWidth),layout:JSON.stringify([v.clientWidth,v.clientHeight,settings.font,settings.fontSize,settings.lineHeight,settings.textWidth,settings.textAlign,settings.paragraphSpacing,settings.letterSpacing,settings.wordSpacing,settings.paragraphIndent,settings.dropCap,textImmersive])}:null;}
  function jumpTextPlace(anchor){const found=textPagination?.locateTextAnchor(anchor);if(!found?.rect)return false;if(textBookMode){const v=textViewport(),w=v.clientWidth;const left=v.scrollLeft+found.rect.left-v.getBoundingClientRect().left;v.scrollTo({left:Math.max(0,Math.min(textExtent-w,Math.floor(Math.max(0,left)/w)*w)),top:0,behavior:'instant'});}else{window.scrollTo({top:Math.max(0,window.scrollY+found.rect.top-64),behavior:'instant'});}return true;}
  async function layoutTextReader(anchor=textAnchor,savedColumn=null){
    const token=++textLayoutToken,source=book?.sourceUrl;
    clearTimeout(textResizeTimer);textResizeTimer=0;
    textLayoutPending=true;
    let completed=false;
    try{
      setTextClasses();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      if(token!==textLayoutToken||source!==book?.sourceUrl||!htmlActive())return false;
      if(textBookMode&&!measureTextBook())return false;
      const v=textViewport();
      const sameLayout=textBookMode&&savedColumn&&savedColumn.layout===textBookPosition()?.layout&&Number.isInteger(savedColumn.column)&&savedColumn.column>=0&&savedColumn.column*v.clientWidth<=textExtent-v.clientWidth+1;
      if(sameLayout)v.scrollTo({left:savedColumn.column*v.clientWidth,top:0,behavior:'instant'});
      else if(anchor)jumpTextPlace(anchor);
      else if(textBookMode)v.scrollLeft=0;
      textAnchor=captureTextPlace()||anchor;
      completed=true;
      return true;
    }finally{
      // Only the current document/layout owner can release the busy state.
      // Resize/font observers must not invalidate an in-flight measurement.
      if(token===textLayoutToken&&source===book?.sourceUrl){
        textLayoutPending=false;
        const turn=pendingTextTurn;pendingTextTurn=0;
        textControls();
        if(completed){lastPositionWrite=0;updateProgress();}
        if(completed&&turn&&textBookMode)turnTextBook(turn);
      }
    }
  }
  async function toggleTextBook(){if(!htmlActive()||restoringHtmlPosition)return;textPagination=await textPaginationPromise;if(!textPagination){toast('Book pagination unavailable.',false);return;}const anchor=captureTextPlace()||textAnchor;textBookMode=!textBookMode;pendingTextTurn=0;textMeasuredGeometry='';$('#htmlBookToggle').closest('details').open=false;await layoutTextReader(anchor);}
  function turnTextBook(direction){if(!htmlActive()||!textBookMode||activeModal||document.querySelector('dialog[open]'))return;if(textLayoutPending){pendingTextTurn=Math.sign(direction);return;}const v=textViewport();v.scrollTo({left:textPagination.pageTarget(v.scrollLeft,v.clientWidth,textExtent,direction),top:0,behavior:'instant'});textAnchor=captureTextPlace();lastPositionWrite=0;updateProgress();textControls();}
  function queueTextLayout(force=false){
    if(!htmlActive()||!textBookMode||restoringHtmlPosition||textLayoutPending)return;
    if(!force&&textGeometry()===textMeasuredGeometry)return;
    // Schedule once rather than invalidate/restart the task on each resize.
    // Measurements read live geometry after two frames, so notifications that
    // arrive while this job is queued or running are already covered.
    const anchor=textAnchor;
    textLayoutPending=true;textControls();
    textResizeTimer=setTimeout(()=>{textResizeTimer=0;void layoutTextReader(anchor);},100);
  }
  function setTextImmersive(value){if(!htmlActive()||restoringHtmlPosition)return;const anchor=captureTextPlace()||textAnchor;textImmersive=Boolean(value);$('#htmlEnterImmersive').closest('details').open=false;if(textImmersive)window.FolioImport?.closeLibrary();void layoutTextReader(anchor);}
  let showOnlySaved = false;
  let renderGeneration = 0;
  let loadGeneration = 0;
  let renderedBlockElements = [];
  let blockIndexById = new Map();
  let chapterMarkers = [];
  let currentRenderPromise = Promise.resolve();
  let resolveActiveRender = null;
  const CACHE_DB_NAME = 'folio-reader-local-books';
  const CACHE_STORE_NAME = 'books';
  const CACHE_MAX_BOOKS = 30;
  const CACHE_MAX_ESTIMATED_BYTES = 64 * 1024 * 1024;
  const CACHE_REFRESH_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
  let bookCacheDbPromise = null;
  const memoryBookCache = new Map();
  const memoryPolicy=import('/reader-performance.mjs').catch(()=>null);
  function rememberBook(key,record){
    record.lastAccess=Date.now();if(!Number.isFinite(record.estimatedBytes))record.estimatedBytes=estimateBookBytes(record.book);
    memoryBookCache.set(key,record);
    void memoryPolicy.then(policy=>policy?.trimBookMemory(memoryBookCache,key));
  }

  const modalBackdrop = $('#modalBackdrop');
  const modalMap = {
    settings: $('#settingsModal'),
    search: $('#searchModal'),
    contents: $('#contentsModal'),
    library: $('#libraryModal'),
    bookmarks: $('#bookmarksModal'),
    progress: $('#progressModal'),
    study: $('#studyDeskModal'),
    language: $('#languageLearningModal')
  };

  function cacheUrlKey(rawUrl) {
    try {
      const url = new URL(String(rawUrl || '').trim(), window.location.href);
      url.hash = '';
      return url.toString();
    } catch (_) { return String(rawUrl || '').trim(); }
  }

  function estimateBookBytes(value) {
    if (!value || !Array.isArray(value.blocks)) return 0;
    // Include embedded image payloads and other structured metadata in the quota estimate.
    return JSON.stringify(value).length * 2;
  }

  function openBookCache() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is unavailable.'));
    if (!bookCacheDbPromise) {
      bookCacheDbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(CACHE_DB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) {
            const store = db.createObjectStore(CACHE_STORE_NAME, { keyPath: 'key' });
            store.createIndex('aliases', 'aliases', { unique: false, multiEntry: true });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Could not open local book storage.'));
        request.onblocked = () => reject(new Error('Local book storage is blocked by another tab.'));
      }).catch(error => {
        bookCacheDbPromise = null;
        throw error;
      });
    }
    return bookCacheDbPromise;
  }

  async function getCachedBook(rawUrl) {
    const key = cacheUrlKey(rawUrl);
    const memory = memoryBookCache.get(key);
    if (memory) {rememberBook(key,memory);return memory;}
    try {
      const db = await openBookCache();
      const record = await new Promise((resolve, reject) => {
        const transaction = db.transaction(CACHE_STORE_NAME, 'readonly');
        const store = transaction.objectStore(CACHE_STORE_NAME);
        let result = null;
        const direct = store.get(key);
        direct.onsuccess = () => {
          if (direct.result) result = direct.result;
          else {
            const alias = store.index('aliases').get(key);
            alias.onsuccess = () => { result = alias.result || null; };
          }
        };
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error || new Error('Could not read local book storage.'));
        transaction.onabort = () => reject(transaction.error || new Error('Local book storage read was interrupted.'));
      });
      if (record?.book) {
        const cached = { book: record.book, cachedAt: record.cachedAt || 0, persistent:true, estimatedBytes:record.estimatedBytes||estimateBookBytes(record.book) };
        for (const alias of record.aliases || []) memoryBookCache.set(alias, cached);
        rememberBook(record.key,cached);
        return cached;
      }
    } catch (_) { /* Browser storage can be disabled; the reader must still work. */ }
    return memoryBookCache.get(key) || null;
  }

  async function cacheBook(rawUrl, value) {
    if (!value || !Array.isArray(value.blocks)) return false;
    const requestedKey = cacheUrlKey(rawUrl);
    const sourceKey = cacheUrlKey(value.sourceUrl || rawUrl);
    const size = estimateBookBytes(value);
    if (!sourceKey || size > CACHE_MAX_ESTIMATED_BYTES) return false;
    const cached = { book: value, cachedAt: Date.now(),persistent:false,estimatedBytes:size };
    memoryBookCache.set(requestedKey, cached);
    rememberBook(sourceKey,cached);
    if (size < 1) return false;

    try {
      const db = await openBookCache();
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(CACHE_STORE_NAME, 'readwrite');
        const store = transaction.objectStore(CACHE_STORE_NAME);
        const existingRequest = store.get(sourceKey);
        existingRequest.onsuccess = () => {
          let existing = existingRequest.result || null;
          const writeRecord = record => {
            const aliases = Array.from(new Set([...(record?.aliases || []), requestedKey, sourceKey].filter(Boolean)));
            const recordKey = sourceKey;
            const oldKey = record?.key;
            const nextRecord = { key: recordKey, aliases, book: value, cachedAt: Date.now(), estimatedBytes: size };
            const write = store.put(nextRecord);
            write.onsuccess = () => {
              if (oldKey && oldKey !== recordKey) store.delete(oldKey);
              const records=[];
              const all=store.openCursor();
              all.onsuccess=()=>{
                const cursor=all.result;
                if(cursor){const {key,estimatedBytes,cachedAt,book}=cursor.value;records.push({key,estimatedBytes,cachedAt,localImport:Boolean(book?.localImport)});cursor.continue();return;}
                let total = records.reduce((sum, item) => sum + (item.estimatedBytes || 0), 0);
                const removable = records.filter(item => item.key !== recordKey && !item.localImport).sort((a, b) => (a.cachedAt || 0) - (b.cachedAt || 0));
                let count = records.length;
                for (const item of removable) {
                  if (count <= CACHE_MAX_BOOKS && total <= CACHE_MAX_ESTIMATED_BYTES) break;
                  store.delete(item.key);
                  count -= 1;
                  total -= item.estimatedBytes || 0;
                }
                if (count > CACHE_MAX_BOOKS || total > CACHE_MAX_ESTIMATED_BYTES) transaction.abort();
              };
            };
          };
          if (existing) { writeRecord(existing); return; }
          const aliasRequest = store.index('aliases').get(requestedKey);
          aliasRequest.onsuccess = () => writeRecord(aliasRequest.result || null);
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Could not save the book locally.'));
        transaction.onabort = () => reject(transaction.error || new Error('Local book save was interrupted.'));
      });
      cached.persistent=true;rememberBook(sourceKey,cached);
      return true;
    } catch (_) {
      // The in-memory copy still avoids repeat parsing in this tab if IndexedDB is unavailable.
      return false;
    }
  }

  function setImportStatus(message) {
    const element = $('#importStatus');
    if (!element) return;
    element.textContent = message || '';
    element.classList.toggle('show', Boolean(message));
  }

  function setImportBusy(busy, label = 'Fetching…') {
    const button = $('#importButton');
    button.disabled = Boolean(busy);
    button.querySelector('.import-button-text').textContent = busy ? label : 'Fetch book';
  }

  function scheduleIdleWork(callback) {
    if ('requestIdleCallback' in window) window.requestIdleCallback(callback, { timeout: 90 });
    else window.setTimeout(callback, 0);
  }

  function resetBookIndexes() {
    blockIndexById = new Map();
    (book?.blocks || []).forEach((block, index) => blockIndexById.set(safeId(block.id || `block-${index}`), index));
    chapterMarkers = (book?.chapters || []).map(chapter => ({
      id: chapter.id,
      index: blockIndexById.get(safeId(chapter.id)) ?? -1
    })).filter(item => item.index >= 0).sort((a, b) => a.index - b.index);
  }

  function getChapterForBlockId(blockId) {
    const blockIndex = blockIndexById.get(safeId(blockId));
    if (blockIndex == null) return null;
    let low = 0, high = chapterMarkers.length - 1, found = null;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (chapterMarkers[middle].index <= blockIndex) {
        found = chapterMarkers[middle];
        low = middle + 1;
      } else high = middle - 1;
    }
    return found;
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(window.location.protocol)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* offline shell is an enhancement, not a requirement */ });
  }

  function getLibrary() { return safeParse(STORAGE.library, []); }
  function getBookmarks() { return safeParse(STORAGE.bookmarks, []); }
  function getPositions() { return safeParse(STORAGE.positions, {}); }

  function applySettings() {
    const layoutAnchor=htmlActive()&&textBookMode&&!textLayoutPending?(captureTextPlace()||textAnchor):textAnchor;
    document.body.dataset.theme = settings.theme;
    document.body.dataset.trueBlack = String(Boolean(settings.trueBlack && settings.theme === 'moonlit'));
    const themeColor = ({ washi: '#f3efe5', xuan: '#f1e7d3', library: '#eee3cc', zen: '#f0f3ee', moonlit: settings.trueBlack ? '#000000' : '#1b2225' })[settings.theme] || '#f0f3ee';
    const themeMeta = document.querySelector('meta[name="theme-color"]'); if (themeMeta) themeMeta.content = themeColor;
    const trueBlackWrap = $('#themeTrueBlackWrap'); if (trueBlackWrap) trueBlackWrap.hidden = settings.theme !== 'moonlit';
    const trueBlackInput = $('#themeTrueBlack'); if (trueBlackInput) trueBlackInput.checked = Boolean(settings.trueBlack);
    document.body.classList.remove('font-sans', 'font-dyslexic');
    document.body.classList.toggle('focus-mode', Boolean(settings.focusMode));
    const reader = $('#readingContent');
    reader.style.setProperty('--reader-size', `${settings.fontSize}px`);
    reader.style.setProperty('--reader-leading', `${settings.lineHeight}`);
    reader.style.setProperty('--reader-width', `${settings.textWidth}px`);
    reader.style.setProperty('--reader-align', settings.textAlign);
    reader.style.setProperty('--reader-spacing', settings.paragraphSpacing);
    reader.style.setProperty('--reader-font-family', fontStacks[settings.font] || fontStacks.serif);
    reader.style.setProperty('--reader-letter-spacing', settings.letterSpacing);
    reader.style.setProperty('--reader-word-spacing', settings.wordSpacing);
    reader.style.setProperty('--reader-indent', settings.paragraphIndent ? '1.3em' : '0');
    reader.classList.toggle('drop-cap-enabled', Boolean(settings.dropCap));

    $$('#themeOptions [data-theme-choice]').forEach(button => {
      const selected = button.dataset.themeChoice === settings.theme;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    $$('#fontOptions [data-font]').forEach(button => {
      const selected = button.dataset.font === settings.font;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    $('#fontSize').value = settings.fontSize;
    $('#fontSizeOutput').textContent = `${settings.fontSize} px`;
    $('#lineHeight').value = settings.lineHeight;
    $('#lineHeightOutput').textContent = `${Number(settings.lineHeight).toFixed(2)}×`;
    $('#textWidth').value = settings.textWidth;
    $('#textWidthOutput').textContent = `${settings.textWidth} px`;
    $('#textAlign').value = settings.textAlign;
    $('#paragraphSpacing').value = settings.paragraphSpacing;
    $('#letterSpacing').value = settings.letterSpacing;
    $('#wordSpacing').value = settings.wordSpacing;
    $('#paragraphIndent').checked = Boolean(settings.paragraphIndent);
    $('#focusMode').checked = Boolean(settings.focusMode);
    $('#dropCap').checked = Boolean(settings.dropCap);
    $$('#readingPresets [data-reader-preset]').forEach(button => {
      const selected = button.dataset.readerPreset === settings.readingPreset;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    if(htmlActive()&&textBookMode&&!restoringHtmlPosition){textAnchor=layoutAnchor;queueTextLayout(true);}
  }

  function updateSetting(key, value) {
    const next = { ...settings, [key]: value };
    if (typographyKeys.has(key)) next.readingPreset = 'custom';
    settings = normalizeSettings(next);
    save(STORAGE.settings, settings);
    applySettings();
    if (key === 'theme' || key === 'trueBlack') window.dispatchEvent(new CustomEvent('folio:theme-change', { detail: { theme: settings.theme, trueBlack: settings.trueBlack } }));
  }

  function applyReaderPreset(name) {
    const preset = readerPresets[name];
    if (!preset) return;
    settings = normalizeSettings({ ...settings, ...preset, readingPreset: name });
    save(STORAGE.settings, settings);
    applySettings();
  }

  function setFeatureMenuOpen(open) {
    const menu = $('#topFeatureMenu');
    if (!menu) return;
    menu.classList.toggle('is-open', Boolean(open));
    menu.setAttribute('aria-hidden', String(!open && window.matchMedia('(max-width: 900px)').matches));
    const toggle = $('#mobileFeatureToggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(Boolean(open)));
      toggle.setAttribute('aria-label', open ? 'Close reader features' : 'Open reader features');
    }
    const dockMore = $('#dockMore');
    if (dockMore) dockMore.setAttribute('aria-expanded', String(Boolean(open)));
  }

  function openModal(name) {
    setFeatureMenuOpen(false);
    closeModal(false);
    const modal = modalMap[name];
    if (!modal) return;
    activeModal = name;
    modalBackdrop.hidden = false;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    if (name === 'library') renderLibrary();
    if (name === 'bookmarks') renderBookmarks();
    if (name === 'progress') window.FolioProgress?.renderDashboard();
    if (name === 'study') window.FolioStudyDesk?.render();
    if (name === 'language') window.FolioLanguageLearning?.render();
    if (name === 'contents') {
      htmlDiscoverOrigin = null; $('#discoverReturnWrap').hidden = true;
      renderToc($('#modalToc'), true);
      renderHtmlSkim();
      setHtmlDiscoverTab('outline');
    }
    if (name === 'search') {
      htmlDiscoverOrigin = null; $('#discoverReturnWrap').hidden = true;
      renderSearchResults(pendingSearch);
      window.setTimeout(() => $('#searchInput').focus(), 40);
    }
    const focusable = $('button, input, select, [tabindex]:not([tabindex="-1"])', modal);
    if (focusable) window.setTimeout(() => focusable.focus({ preventScroll: true }), 30);
  }

  function closeModal(restoreFocus = true) {
    if (activeModal && modalMap[activeModal]) modalMap[activeModal].hidden = true;
    activeModal = null;
    modalBackdrop.hidden = true;
    document.body.classList.remove('modal-open');
    if (restoreFocus) {
      const focusTarget = htmlActive()?$('#unifiedHtmlSettings'):$('#settingsOpen');
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    }
  }

  function toast(message, icon = true) {
    const node = document.createElement('div');
    node.className = 'toast';
    node.innerHTML = `${icon ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>' : ''}<span>${escapeHtml(message)}</span>`;
    $('#toastRegion').appendChild(node);
    window.setTimeout(() => {
      node.style.opacity = '0';
      node.style.transform = 'translateY(5px)';
      window.setTimeout(() => node.remove(), 180);
    }, 2700);
  }

  function showLoading() {
    $('#loadingState').hidden = false;
    $('#bookIntro').hidden = true;
    $('#readerToolbar').hidden = true;
    $('#readingContent').hidden = true;
    $('#chapterNavigation').hidden = true;
    $('#readingFooter').hidden = true;
    $('#errorState').hidden = true;
  }

  function showError(message) {
    $('#loadingState').hidden = true;
    $('#bookIntro').hidden = true;
    $('#readerToolbar').hidden = true;
    $('#readingContent').hidden = true;
    $('#chapterNavigation').hidden = true;
    $('#readingFooter').hidden = true;
    $('#errorState').hidden = false;
    $('#errorMessage').textContent = message || 'The link could not be fetched.';
  }

  function isLocalDocument(url){
    try{const parsed=new URL(url,location.origin);return parsed.origin===location.origin&&/^\/local-document\/[a-f0-9]{64}$/.test(parsed.pathname)&&!parsed.search&&!parsed.hash;}catch{return false;}
  }
  function supportedDocumentUrl(url){
    if(isLocalDocument(url))return true;
    try{const parsed=new URL(url);return parsed.protocol==='https:'&&!parsed.username&&!parsed.password;}catch{return false;}
  }
  async function loadBook(rawUrl, options = {}) {
    const url=String(rawUrl||'').trim();
    if(!supportedDocumentUrl(url)){toast('Choose a file or a public HTTPS webpage.',false);return null;}
    const requestId=++loadGeneration;
    setImportBusy(true,'Opening…');
    let selected=null,stored=false;
    try{
      const cached=await getCachedBook(url);
      if(requestId!==loadGeneration)return null;
      if(cached?.book&&!options.forceRefresh){selected=cached.book;stored=cached.persistent!==false;}
      else if(isLocalDocument(url)||options.cachedOnly){
        if(!cached?.book)throw new Error('Local document is unavailable. Reimport the original file.');
        selected=cached.book;
      }else{
        if(!window.FolioImport)throw new Error('The import tools have not loaded yet.');
        selected=await window.FolioImport.convertWeb(url);
        if(requestId!==loadGeneration)return null;
        stored=await cacheBook(url,selected);
        if(!stored)rememberBook(cacheUrlKey(url),{book:selected,cachedAt:Date.now(),persistent:false});
      }
      if(requestId!==loadGeneration)return null;
      if(book&&!document.body.classList.contains('pdf-mode')){lastPositionWrite=0;updateProgress();}
      const savedPosition=getPositions()[selected.sourceUrl];
      restoringHtmlPosition=true;
      window.FolioPDFLibrary?.leave();
      book=selected;
      textPagination=await textPaginationPromise;
      if(requestId!==loadGeneration)return null;
      textLayoutToken++;clearTimeout(textResizeTimer);textResizeTimer=0;pendingTextTurn=0;textMeasuredGeometry='';textImmersive=false;textBookMode=Boolean(textPagination&&savedPosition?.readingLayout==='book');textLayoutPending=textBookMode;textAnchor=null;textExtent=0;
      currentBlockId='';currentBlockIndex=0;currentSection='';
      htmlDiscoverOrigin=null;htmlSearchMatches=[];htmlSearchMatchIndex=-1;
      $('#discoverReturnWrap').hidden=true;$('#searchMatchNavigator').hidden=true;
      $('#bookUrl').value=isLocalDocument(selected.sourceUrl)?'':selected.sourceUrl||'';
      window.folioHtmlTitle=selected.title+' — Folio Reader';document.title=window.folioHtmlTitle;
      document.body.classList.add('universal-html-mode');setTextClasses();
      $('#unifiedHtmlTitle').textContent=selected.title;
      try{localStorage.setItem('folio-last-reader-mode-v1','html');localStorage.setItem(LAST_HTML_KEY,selected.sourceUrl);}catch{}
      const renderPromise=renderBook();
      upsertLibrary(book);renderSidebarBook();closeModal(false);
      await renderPromise;
      if(requestId!==loadGeneration)return null;
      const anchor=savedPosition?.blockId&&document.getElementById(safeId(savedPosition.blockId));
      const savedAnchor=options.keepPosition!==false&&savedPosition?textPagination?.normalizeTextAnchor(savedPosition.textAnchor||{blockId:savedPosition.blockId}):null;
      if(textBookMode){if(document.fonts?.ready)await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,1500))]);if(requestId!==loadGeneration)return null;await layoutTextReader(savedAnchor,options.keepPosition!==false?savedPosition?.textBookPosition:null);}
      else if(options.keepPosition!==false&&savedPosition){
        if(!savedAnchor||!jumpTextPlace(savedAnchor)){if(anchor){const target=anchor.getBoundingClientRect().top+window.scrollY-64;window.scrollTo({top:Math.max(0,target),behavior:'instant'});}else window.scrollTo({top:Math.max(0,Number(savedPosition.scrollY)||0),behavior:'instant'});}
      }else window.scrollTo({top:0,behavior:'instant'});
      setImportStatus(stored?'Saved on this device':'Session copy · storage unavailable');
      window.dispatchEvent(new CustomEvent('folio:library-changed'));
      return book;
    }catch(error){if(requestId===loadGeneration){window.FolioHtmlLibrary.lastError=error?.message||'Could not open document.';toast(window.FolioHtmlLibrary.lastError,false);}return null;}
    finally{if(requestId===loadGeneration){if(restoringHtmlPosition&&textLayoutPending){textLayoutPending=false;textControls();}restoringHtmlPosition=false;isLoading=false;setImportBusy(false);lastPositionWrite=0;updateProgress();}}
  }

  function renderBlockMarkup(block, index, isFirstParagraph = false) {
    const id = safeId(block.id || `block-${index}`);
    const page=Number.isInteger(block.sourcePage)&&block.sourcePage>0&&block.sourcePage<=10000?block.sourcePage:null;
    const source=page&&book?.format==='docling'?(/^[a-f0-9]{64}$/.test(book.sourcePdfSha||'')?`<button type="button" class="converted-source-link" data-converted-source-page="${page}">Original PDF · p. ${page}</button>`:`<small class="converted-source-label">Source PDF · p. ${page}</small>`):'';
    if(['conversion-note','source-note','footnote','formula'].includes(block.type)){
      const tag=block.type==='formula'?'pre':'aside';
      return `<${tag} class="converted-${block.type}" id="${id}" data-block-id="${id}">${escapeHtml(block.text||'')}${source}</${tag}>`;
    }
    if (block.type === 'chapter') {
      const label = block.label || 'Chapter';
      const title = block.title || '';
      return `<section class="chapter-block" id="${id}" data-block-id="${id}"><div class="chapter-label">${escapeHtml(label)}</div>${title ? `<h2 class="chapter-title">${block.titleHtml || escapeHtml(title)}</h2>` : `<h2 class="chapter-title">${escapeHtml(label)}</h2>`}</section>`;
    }
    if (block.type === 'heading') {
      const level = Math.min(4, Math.max(1, Number(block.level) || 2));
      return `<h${level} id="${id}" data-block-id="${id}">${block.html || escapeHtml(block.text || '')}</h${level}>`;
    }
    if (block.type === 'paragraph') return `<p class="paragraph${isFirstParagraph ? ' first-paragraph' : ''}" id="${id}" data-block-id="${id}">${block.html || escapeHtml(block.text || '')}</p>`;
    if (block.type === 'blockquote') return `<blockquote id="${id}" data-block-id="${id}">${block.html || escapeHtml(block.text || '')}</blockquote>`;
    if (block.type === 'table' || block.type === 'list') return `<div class="imported-${block.type}" id="${id}" data-block-id="${id}">${block.html || escapeHtml(block.text || '')}${source}</div>`;
    if (block.type === 'separator') return `<hr id="${id}" data-block-id="${id}">`;
    if (block.type === 'pre') return `<pre id="${id}" data-block-id="${id}">${block.html || escapeHtml(block.text || '')}</pre>`;
    if (block.type === 'list-item') return `<div class="list-item" id="${id}" data-block-id="${id}">${block.html || escapeHtml(block.text || '')}</div>`;
    if (block.type === 'caption') return `<p class="image-caption" id="${id}" data-block-id="${id}">${block.html || escapeHtml(block.text || '')}</p>`;
    if (block.type === 'image') return `<figure id="${id}" data-block-id="${id}"><img loading="lazy" decoding="async" src="${escapeHtml(block.src || '')}" alt="${escapeHtml(block.alt || 'Book illustration')}"><figcaption class="image-caption">${escapeHtml(block.alt || '')}</figcaption>${source}</figure>`;
    return '';
  }

  function renderBook() {
    if (!book) return Promise.resolve();
    if (resolveActiveRender) resolveActiveRender();
    let resolveThisRender;
    const completion = new Promise(resolve => { resolveThisRender = resolve; });
    resolveActiveRender = resolveThisRender;
    currentRenderPromise = completion;
    $('#loadingState').hidden = true;
    $('#bookIntro').hidden = false;
    $('#readerToolbar').hidden = false;
    $('#readingContent').hidden = false;
    $('#chapterNavigation').hidden = false;
    $('#readingFooter').hidden = false;
    $('#errorState').hidden = true;

    const prettyTitle = book.title || 'Untitled document';
    $('#bookTitle').textContent = prettyTitle;
    $('#bookSubtitle').textContent = book.author ? `by ${book.author}` : 'Imported document';
    $('#wordCount').textContent = `${formatNumber(book.wordCount)} words`;
    $('#readingTime').textContent = `${Math.max(1, Math.ceil((book.wordCount || 0) / 220))} min read`;
    $('#bookDescription').textContent = 'A reading-first edition with adjustable type, spacing, themes, and a clean table of contents.';
    $('#sourceLink').hidden = isLocalDocument(book.sourceUrl); if (!isLocalDocument(book.sourceUrl)) $('#sourceLink').href = book.sourceUrl || '#';
    $('#mobileBookTitle').textContent = prettyTitle;
    $('#sidebarBookTitle').textContent = prettyTitle;
    $('#sidebarBookAuthor').textContent = book.author || 'Document';
    $('#sidebarCoverTitle').innerHTML = escapeHtml(prettyTitle.toUpperCase()).replace(/\s+/g, '<br>');
    $('#sidebarCoverTitle').style.fontSize = prettyTitle.length > 31 ? '6px' : '7px';

    resetBookIndexes();
    const blocks = Array.isArray(book.blocks) ? book.blocks : [];
    const savedReadingPosition = getPositions()[book.sourceUrl] || {};
    window.FolioProgress?.setBook({
      id: book.sourceUrl, url: book.sourceUrl, title: prettyTitle, author: book.author || '', type: 'html',
      progress: Number(savedReadingPosition.progress) || 0,
      position: Number(savedReadingPosition.position) || 0,
      total: blocks.length,
      positionLabel: savedReadingPosition.section || (savedReadingPosition.progress ? 'Resume reading' : 'Beginning of book')
    });
    const firstParagraphIndices = new Set();
    let nextParagraphIsFirst = true;
    blocks.forEach((block, blockIndex) => {
      if (block.type === 'chapter' || block.type === 'heading') nextParagraphIsFirst = true;
      else if (block.type === 'paragraph') {
        if (nextParagraphIsFirst) firstParagraphIndices.add(blockIndex);
        nextParagraphIsFirst = false;
      } else if (block.type === 'blockquote' || block.type === 'pre') nextParagraphIsFirst = true;
      else if (block.type === 'list-item') nextParagraphIsFirst = false;
      else if (block.type === 'image') nextParagraphIsFirst = true;
    });
    const article = $('#readingContent');
    const generation = ++renderGeneration;
    article.replaceChildren();
    article.setAttribute('aria-busy', 'true');
    renderedBlockElements = [];
    let index = 0;
    const batchSize = 110;

    // Paint an initial slice immediately, then append smaller slices during idle time.
    // This avoids a single huge innerHTML operation freezing lower-powered phones.
    const appendBatch = () => {
      if (generation !== renderGeneration) {
        resolveThisRender();
        return;
      }
      const end = Math.min(blocks.length, index + batchSize);
      const markup = blocks.slice(index, end).map((block, offset) => {
        const blockIndex = index + offset;
        return renderBlockMarkup(block, blockIndex, firstParagraphIndices.has(blockIndex));
      }).filter(Boolean).join('\n');
      if (markup) {
        const template = document.createElement('template');
        template.innerHTML = markup;
        const newElements = Array.from(template.content.querySelectorAll('[data-block-id]'));
        article.append(template.content);
        renderedBlockElements.push(...newElements);
      }
      index = end;
      if (index < blocks.length) scheduleIdleWork(appendBatch);
      else {
        article.setAttribute('aria-busy', 'false');
        updateProgress();
        if (resolveActiveRender === resolveThisRender) resolveActiveRender = null;
        resolveThisRender();
      }
    };

    renderToc($('#tocNav'));
    renderSidebarBook();
    renderChapterNavigation();
    updateSavedCount();
    applySettings();
    $('#saveBookButton').classList.toggle('saved', isBookSaved(book.sourceUrl));
    $('#saveBookButton').querySelector('span').textContent = isBookSaved(book.sourceUrl) ? 'Saved to library' : 'Save to library';
    appendBatch();
    return completion;
  }

  function getChapterTitle(chapter) {
    return (chapter.title || chapter.label || 'Section').replace(/^CHAPTER\s+/i, 'Chapter ');
  }

  function renderToc(container, mobile = false) {
    if (!container || !book) return;
    const chapters = book.chapters || [];
    if (!chapters.length) {
      container.innerHTML = '<div class="toc-loading">No chapter headings were found in this edition.</div>';
      $('#chapterCount').textContent = '0';
      return;
    }
    $('#chapterCount').textContent = chapters.length;
    container.innerHTML = chapters.map((chapter, index) => {
      const title = getChapterTitle(chapter);
      const ordinal = String(index + 1).padStart(2, '0');
      return `<button class="toc-item" type="button" data-jump-id="${safeId(chapter.id)}"><span class="toc-number">${ordinal}</span><span class="toc-title">${escapeHtml(title)}</span><svg class="toc-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>`;
    }).join('');
    if (currentBlockId) markActiveToc(currentBlockId);
  }

  function blockPlainText(block) {
    if (!block) return '';
    const source = block.text || block.html || '';
    return String(source).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/\s+/g, ' ').trim();
  }

  function firstSentence(text, maxLength = 230) {
    const normalized = String(text || '').replace(/\s+/g, ' ').trim();
    if (!normalized) return 'No text preview is available for this section.';
    const match = normalized.match(/^.{12,}?[.!?](?=\s|$)/);
    const sentence = (match ? match[0] : normalized).replace(/\s+/g, ' ').trim();
    return sentence.length > maxLength ? `${sentence.slice(0, maxLength - 1).trimEnd()}…` : sentence;
  }

  function buildHtmlDiscoverItems() {
    if (!book || !Array.isArray(book.blocks)) return [];
    const blocks = book.blocks;
    const candidates = [];
    const addCandidate = (id, title, index, type = 'section') => {
      if (!id || index < 0) return;
      let excerpt = '';
      for (let i = index + 1; i < Math.min(blocks.length, index + 16); i++) {
        const block = blocks[i];
        if (i > index && ['chapter', 'heading'].includes(block.type)) break;
        if (['paragraph', 'blockquote', 'list-item'].includes(block.type)) {
          excerpt = blockPlainText(block);
          if (excerpt.length > 25) break;
        }
      }
      candidates.push({ id, title: String(title || 'Untitled section').replace(/\s+/g, ' ').trim(), index, excerpt: firstSentence(excerpt), type });
    };
    const headings = (book.chapters || []).map(chapter => ({
      id: chapter.id,
      title: getChapterTitle(chapter),
      index: blockIndexById.get(safeId(chapter.id)) ?? blocks.findIndex(block => safeId(block.id) === safeId(chapter.id)),
      type: 'chapter'
    })).filter(item => item.index >= 0);
    if (headings.length) headings.forEach(item => addCandidate(item.id, item.title, item.index, item.type));
    else {
      blocks.forEach((block, index) => {
        if (block.type === 'heading' || block.type === 'chapter') addCandidate(block.id, blockPlainText(block) || block.title || block.label, index, block.type);
      });
    }
    if (!candidates.length) {
      // For books without detected headings, provide safe, navigable starting points every
      // few content blocks rather than pretending the document has a real chapter structure.
      const stride = Math.max(8, Math.ceil(blocks.length / 35));
      for (let index = 0; index < blocks.length; index += stride) {
        const block = blocks[index];
        if (!block || !['paragraph', 'blockquote'].includes(block.type)) continue;
        candidates.push({ id: block.id, title: `Reading point ${candidates.length + 1}`, index, excerpt: firstSentence(blockPlainText(block)), type: 'reading-point' });
      }
    }
    return candidates;
  }

  function renderHtmlSkim() {
    const container = $('#modalSkim');
    if (!container) return;
    if (!book) { container.innerHTML = '<div class="discover-empty">Open a book to build a skim guide.</div>'; return; }
    const items = buildHtmlDiscoverItems();
    if (!items.length) {
      container.innerHTML = '<div class="discover-empty">No navigable sections were detected in this edition.</div>';
      return;
    }
    container.innerHTML = `<div class="discover-skim-intro"><strong>${items.length} reading points</strong><span>Headings and opening sentences · jump to any point</span></div>` + items.map((item, index) => `
      <button type="button" class="discover-skim-item" data-jump-id="${safeId(item.id)}">
        <span class="discover-skim-index">${String(index + 1).padStart(2, '0')}</span>
        <span class="discover-skim-copy"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.excerpt)}</span></span>
        <span class="discover-source-link">Go ↗</span>
      </button>`).join('');
  }

  function setHtmlDiscoverTab(tab) {
    const selected = tab === 'skim' ? 'skim' : 'outline';
    $$('[data-html-discover-tab]').forEach(button => {
      const active = button.dataset.htmlDiscoverTab === selected;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    $('#modalToc').hidden = selected !== 'outline';
    $('#modalSkim').hidden = selected !== 'skim';
  }

  function captureHtmlDiscoverOrigin() {
    if (!book) return;
    if (!htmlDiscoverOrigin || htmlDiscoverOrigin.url !== book.sourceUrl) {
      htmlDiscoverOrigin = { url: book.sourceUrl, scrollY: window.scrollY, blockId: currentBlockId,textAnchor:captureTextPlace() };
    }
    $('#discoverReturnWrap').hidden = false;
    $('#discoverReturnButton').textContent = '↶ Return to previous place';
  }

  function renderSearchMatchNavigator() {
    const host = $('#searchMatchNavigator');
    if (!host || document.body.classList.contains('pdf-mode')) return;
    const visible = htmlSearchMatches.length > 0 && htmlSearchMatchIndex >= 0;
    host.hidden = !visible;
    if (visible) $('#searchMatchCounter').textContent = `Passage ${htmlSearchMatchIndex + 1} of ${htmlSearchMatches.length}`;
    host.dataset.owner = 'html';
  }

  function navigateHtmlSearchMatch(index, captureOrigin = false) {
    if (!htmlSearchMatches.length) return;
    htmlSearchMatchIndex = (index + htmlSearchMatches.length) % htmlSearchMatches.length;
    const block = htmlSearchMatches[htmlSearchMatchIndex];
    if (captureOrigin) captureHtmlDiscoverOrigin();
    renderSearchMatchNavigator();
    closeModal(false);
    jumpToId(block.id, true, { closeModal: false });
  }

  function markActiveToc(id) {
    $$('.toc-item').forEach(item => {
      const active = item.dataset.jumpId === id;
      item.classList.toggle('active', active);
      if (active) item.setAttribute('aria-current', 'location');
      else item.removeAttribute('aria-current');
    });
  }

  function renderSidebarBook() {
    if (!book) return;
    $('#sidebarBookTitle').textContent = book.title;
    $('#sidebarBookAuthor').textContent = book.author || 'Document';
    $('#mobileBookTitle').textContent = book.title;
    $('#savedCount').textContent = getBookmarks().filter(item => item.url === book.sourceUrl).length;
    const positions = getPositions();
    const progress = positions[book.sourceUrl]?.progress || 0;
    $('#sidebarProgressFill').style.width = `${Math.max(0, Math.min(100, progress))}%`;
    $('#sidebarProgressText').textContent = `${Math.round(progress)}%`;
  }

  function renderChapterNavigation() {
    const chapters = book?.chapters || [];
    if (!chapters.length) {
      $('#chapterNavigation').hidden = true;
      return;
    }
    let activeIndex = chapters.findIndex(item => item.id === currentBlockId);
    if (activeIndex < 0) activeIndex = chapters.findIndex(item => item.id === nearestChapterId(currentBlockId));
    if (activeIndex < 0) activeIndex = 0;
    const previous = chapters[Math.max(0, activeIndex - 1)];
    const next = chapters[Math.min(chapters.length - 1, activeIndex + 1)];
    $('#previousTitle').textContent = previous ? getChapterTitle(previous) : 'Beginning of book';
    $('#nextTitle').textContent = next ? getChapterTitle(next) : 'End of book';
    $('#previousChapter').disabled = !previous || activeIndex === 0;
    $('#nextChapter').disabled = !next || activeIndex >= chapters.length - 1;
    $('#previousChapter').dataset.jumpId = previous?.id || '';
    $('#nextChapter').dataset.jumpId = next?.id || '';
  }

  function getCurrentSectionForId(id) {
    const marker = getChapterForBlockId(id);
    if (!marker) return 'Opening pages';
    const chapter = (book?.chapters || []).find(item => safeId(item.id) === safeId(marker.id));
    return chapter ? getChapterTitle(chapter) : 'Opening pages';
  }

  function updateProgress() {
    if (!book || restoringHtmlPosition || textLayoutPending || document.body.classList.contains('pdf-mode')) return;
    const doc = document.documentElement;
    const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
    const v=textViewport();const progress=textBookMode?Math.min(100,100*(v.scrollLeft+v.clientWidth)/Math.max(1,textExtent)):Math.max(0, Math.min(100, (window.scrollY / maxScroll) * 100));
    $('#topProgress').style.width = `${progress}%`;
    $('#sidebarProgressFill').style.width = `${progress}%`;
    $('#sidebarProgressText').textContent = `${Math.round(progress)}%`;

    const targetY = 165;
    // Binary-search the rendered anchors instead of measuring every paragraph on each scroll frame.
    const candidates = renderedBlockElements;
    let current = null;
    let low = 0, high = candidates.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const candidate = candidates[middle];
      if (candidate.getBoundingClientRect().top <= targetY) {
        current = candidate;
        low = middle + 1;
      } else high = middle - 1;
    }
    if(textPagination){textAnchor=captureTextPlace()||textAnchor;if(textAnchor)current=document.getElementById(textAnchor.blockId)||current;}
    if (!current && candidates.length) current = candidates[0];
    if (current) {
      const changed = current.id !== currentBlockId;
      currentBlockId = current.id;
      currentBlockIndex = blockIndexById.get(safeId(currentBlockId)) ?? 0;
      if (changed) {
        currentSection = getCurrentSectionForId(currentBlockId);
        $('#currentSectionLabel').textContent = currentSection;
        markActiveToc(nearestChapterId(currentBlockId));
        renderChapterNavigation();
      }
    }
    const now = Date.now();
    if (now - lastPositionWrite > 1200) {
      lastPositionWrite = now;
      const positions = getPositions();
      positions[book.sourceUrl] = { scrollY: window.scrollY, readingLayout:textBookMode?'book':'continuous',textAnchor,textBookPosition:textBookPosition(), progress, blockId: currentBlockId, position: currentBlockIndex + 1, total: book.blocks?.length || 0, section: currentSection, updatedAt: now };
      save(STORAGE.positions, positions);
      window.FolioProgress?.updatePosition({ progress, position: currentBlockIndex + 1, total: book.blocks?.length || 0, positionLabel: currentSection || 'Reading' });
    }
  }

  function nearestChapterId(blockId) {
    return getChapterForBlockId(blockId)?.id || '';
  }

  function upsertLibrary(newBook) {
    const items = getLibrary();
    const existing = items.find(item => item.url === newBook.sourceUrl);
    const entry = {
      url: newBook.sourceUrl,
      title: newBook.title,
      author: newBook.author || '',
      wordCount: newBook.wordCount || 0,
      openedAt: Date.now(),
      saved: Boolean(existing?.saved),
      format:newBook.format || 'html', localImport:Boolean(newBook.localImport)
    };
    const next = [entry, ...items.filter(item => item.url !== newBook.sourceUrl)].slice(0, 100);
    save(STORAGE.library, next);
  }

  function isBookSaved(url) {
    return getLibrary().some(item => item.url === url && item.saved);
  }

  function toggleBookSaved() {
    if (!book) return;
    let items = getLibrary();
    const entry = items.find(item => item.url === book.sourceUrl) || { url: book.sourceUrl, title: book.title, author: book.author || '', wordCount: book.wordCount || 0, openedAt: Date.now() };
    entry.saved = !entry.saved;
    items = [entry, ...items.filter(item => item.url !== book.sourceUrl)].slice(0, 100);
    save(STORAGE.library, items);
    $('#saveBookButton').classList.toggle('saved', entry.saved);
    $('#saveBookButton').querySelector('span').textContent = entry.saved ? 'Saved to library' : 'Save to library';
    toast(entry.saved ? 'Added to your library.' : 'Removed from saved books.');
  }

  function renderLibrary() {
    const container = $('#libraryList');
    const items = getLibrary();
    if (!items.length) {
      container.innerHTML = '<div class="library-empty"><strong>Your shelf is empty.</strong>Fetch a book using the link field above. It will appear here for next time.</div>';
      return;
    }
    container.innerHTML = items.map(item => `<div class="library-item"><div class="library-cover" aria-hidden="true">${item.saved ? '✳' : '◈'}</div><div class="library-book-text"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.author || 'Document')} · ${formatNumber(item.wordCount)} words${item.saved ? ' · Saved' : ''}</small></div><div class="library-item-actions"><button type="button" class="small-action" data-open-library-url="${escapeHtml(item.url)}">Open</button><button type="button" class="small-action remove" title="Remove from library" aria-label="Remove ${escapeHtml(item.title)}" data-remove-library-url="${escapeHtml(item.url)}"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5"/></svg></button></div></div>`).join('');
  }

  function removeLibraryItem(url) {
    save(STORAGE.library, getLibrary().filter(item => item.url !== url));
    renderLibrary();
    if (book?.sourceUrl === url) {
      $('#saveBookButton').classList.remove('saved');
      $('#saveBookButton').querySelector('span').textContent = 'Save to library';
    }
    toast('Removed from your library.');
  }

  function updateSavedCount() {
    $('#savedCount').textContent = getBookmarks().filter(item => !book || item.url === book.sourceUrl).length;
  }

  function saveCurrentSpot() {
    if(htmlActive()&&!textLayoutPending)updateProgress();
    if (!book) { toast('Open a book before saving a place.', false); return; }
    const node = document.getElementById(safeId(currentBlockId));
    const block = book.blocks[currentBlockIndex] || {};
    const snippet = (block.text || node?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 150);
    const section = currentSection || getCurrentSectionForId(currentBlockId);
    const bookmarks = getBookmarks();
    const anchor=captureTextPlace();
    const duplicate = bookmarks.find(item => item.url === book.sourceUrl && item.blockId === currentBlockId && (item.textAnchor?.offset||0)===(anchor?.offset||0));
    if (duplicate) {
      toast('This place is already saved.');
      return;
    }
    bookmarks.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, url: book.sourceUrl, title: book.title, author: book.author || '', blockId: currentBlockId, textAnchor:anchor, scrollY: window.scrollY, section, snippet, createdAt: Date.now() });
    save(STORAGE.bookmarks, bookmarks.slice(0, 100));
    updateSavedCount();
    $('#bookmarkSpot').classList.add('is-saved');
    toast('Reading place saved.');
  }

  function renderBookmarks() {
    const container = $('#bookmarksList');
    const bookmarks = getBookmarks();
    if (!bookmarks.length) {
      container.innerHTML = '<div class="library-empty"><strong>No saved places yet.</strong>Use “Save place” while reading to keep a chapter or passage close at hand.</div>';
      return;
    }
    container.innerHTML = bookmarks.map(item => `<div class="bookmark-item"><div class="bookmark-mark"><svg viewBox="0 0 24 24"><path d="M6 4.5h12v16l-6-3.8-6 3.8z"/></svg></div><div class="bookmark-copy" role="button" tabindex="0" data-open-bookmark="${escapeHtml(item.id)}"><strong>${escapeHtml(item.section || item.title)}</strong><small>${escapeHtml(item.title)}${item.snippet ? ` · “${escapeHtml(item.snippet)}”` : ''}</small></div><button class="bookmark-delete" type="button" data-delete-bookmark="${escapeHtml(item.id)}" aria-label="Delete saved place"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>`).join('');
  }

  async function openBookmark(id) {
    const item = getBookmarks().find(b => b.id === id);
    if (!item) return;
    closeModal(false);
    if (!book || book.sourceUrl !== item.url) {
      $('#bookUrl').value = item.url;
      const loaded = await loadBook(item.url, { keepPosition: true });
      if (!loaded) return;
    }
    await currentRenderPromise;
    window.setTimeout(() => {
      const target = item.blockId && document.getElementById(safeId(item.blockId));
      if (target) {if(textBookMode)jumpTextPlace(item.textAnchor||{blockId:target.id});else if(!item.textAnchor||!jumpTextPlace(item.textAnchor))target.scrollIntoView({ behavior: 'smooth', block: 'start' });lastPositionWrite=0;updateProgress();textControls();}
      else window.scrollTo({ top: item.scrollY || 0, behavior: 'smooth' });
    }, 20);
  }

  function makeSnippet(text, query) {
    const source = String(text || '').replace(/\s+/g, ' ').trim();
    const at = source.toLowerCase().indexOf(query.toLowerCase());
    if (at < 0) return escapeHtml(source.slice(0, 170));
    const start = Math.max(0, at - 70);
    const end = Math.min(source.length, at + query.length + 95);
    let snippet = escapeHtml(source.slice(start, end));
    const escapedQuery = escapeHtml(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (escapedQuery) snippet = snippet.replace(new RegExp(escapedQuery, 'ig'), match => `<mark>${match}</mark>`);
    return `${start > 0 ? '…' : ''}${snippet}${end < source.length ? '…' : ''}`;
  }

  function renderSearchResults(query) {
    const results = $('#searchResults');
    const q = String(query || '').trim();
    htmlSearchMatches = [];
    htmlSearchMatchIndex = -1;
    htmlDiscoverOrigin = null;
    if ($('#searchMatchNavigator') && !document.body.classList.contains('pdf-mode')) $('#searchMatchNavigator').hidden = true;
    if (!q) {
      $('#searchMeta').textContent = 'Search across the imported text.';
      results.innerHTML = '<div class="search-empty">Try a name or phrase from the book.</div>';
      return;
    }
    if (!book) {
      $('#searchMeta').textContent = 'Fetch a book before searching.';
      results.innerHTML = '<div class="search-empty">No book is open yet.</div>';
      return;
    }
    const found = [];
    const lower = q.toLocaleLowerCase();
    for (const block of book.blocks) {
      const text = String(block.text || '');
      if (!text.toLocaleLowerCase().includes(lower)) continue;
      found.push(block);
      if (found.length >= 50) break;
    }
    htmlSearchMatches = found;
    $('#searchMeta').textContent = found.length ? `${found.length}${found.length === 50 ? '+' : ''} matching passage${found.length === 1 ? '' : 's'} shown` : 'No matches found. Try a shorter phrase.';
    if (!found.length) {
      results.innerHTML = '<div class="search-empty">Nothing matched that phrase. Check the spelling or try a shorter word.</div>';
      return;
    }
    results.innerHTML = found.map((block, index) => {
      const containingMarker = getChapterForBlockId(block.id);
      const containingChapter = containingMarker ? (book.chapters || []).find(ch => safeId(ch.id) === safeId(containingMarker.id)) : null;
      const label = containingChapter ? getChapterTitle(containingChapter) : (block.type === 'heading' ? block.text : 'Opening pages');
      return `<button type="button" class="search-result" data-search-jump="${safeId(block.id)}" data-search-index="${index}"><span class="search-result-head"><span class="search-result-section">${escapeHtml(label)}</span><span class="search-result-count">Match ${index + 1}</span></span><span class="search-result-snippet">${makeSnippet(block.text, q)}</span></button>`;
    }).join('');
  }

  function jumpToId(id, smooth = true, options = {}) {
    if (!id) return;
    const targetId = safeId(id);
    const element = document.getElementById(targetId);
    if (!element) {
      if (book && blockIndexById.has(targetId) && $('#readingContent').getAttribute('aria-busy') === 'true') {
        currentRenderPromise.then(() => jumpToId(targetId, smooth));
        return;
      }
      toast('That location is not available in this edition.', false);
      return;
    }
    if (options.closeModal !== false) closeModal(false);
    if(textBookMode){jumpTextPlace({blockId:targetId,offset:0});textAnchor=captureTextPlace();lastPositionWrite=0;updateProgress();textControls();return;}
    element.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block: 'start' });
  }

  function navigateChapter(direction) {
    if (!book) return;
    const chapters = book.chapters || [];
    if (!chapters.length) return;
    let index = chapters.findIndex(ch => ch.id === currentBlockId);
    if (index < 0) index = chapters.findIndex(ch => ch.id === nearestChapterId(currentBlockId));
    if (index < 0) index = 0;
    const newIndex = Math.min(chapters.length - 1, Math.max(0, index + direction));
    jumpToId(chapters[newIndex].id);
  }

  function bindEvents() {
    window.addEventListener('folio:pdf-theme-change', event => { const theme = event.detail?.theme; if (['washi','xuan','library','zen','moonlit'].includes(theme)) { if (typeof event.detail.trueBlack === 'boolean') settings.trueBlack = event.detail.trueBlack; updateSetting('theme', theme); } });
    $('#importForm').addEventListener('submit', event => {
      event.preventDefault();
      loadBook($('#bookUrl').value);
    });
    $('#retryImport').addEventListener('click', () => window.FolioImport?.openLibrary());
    $('#continueReading').addEventListener('click', () => {
      const first = book?.chapters?.[0];
      if (first) jumpToId(first.id);
      else $('#readingContent').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#saveBookButton').addEventListener('click', toggleBookSaved);
    $('#bookmarkSpot').addEventListener('click', saveCurrentSpot);
    $('#dockBookmark').addEventListener('click', saveCurrentSpot);
    $('#bookmarkListOpen').addEventListener('click', () => openModal('bookmarks'));
    $('#dockContents').addEventListener('click', () => openModal('contents'));
    $('#mobileContentsOpen').addEventListener('click', () => openModal('contents'));
    $('#dockType').addEventListener('click', () => openModal('settings'));
    $('#dockTop').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    $('#settingsOpen').addEventListener('click', () => openModal('settings'));
    $('#settingsOpenInline').addEventListener('click', () => openModal('settings'));
    $('#mobileFeatureToggle').addEventListener('click', () => setFeatureMenuOpen(!$('#topFeatureMenu').classList.contains('is-open')));
    $('#dockMore').addEventListener('click', () => setFeatureMenuOpen(!$('#topFeatureMenu').classList.contains('is-open')));
    $('#dockTopMenu').addEventListener('click', () => { window.scrollTo({ top: 0, behavior: 'smooth' }); setFeatureMenuOpen(false); });
    $('#topFeatureMenu').addEventListener('click', event => {
      if (event.target.closest('button')) setFeatureMenuOpen(false);
    });
    window.addEventListener('resize', () => { if (!window.matchMedia('(max-width: 900px)').matches) setFeatureMenuOpen(false); });
    document.addEventListener('click', event => {
      if (!event.target.closest('.top-actions') && !event.target.closest('#dockMore')) setFeatureMenuOpen(false);
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') setFeatureMenuOpen(false); });
    $('#searchOpen').addEventListener('click', () => openModal('search'));
    $('#libraryOpen').addEventListener('click', () => window.FolioImport ? window.FolioImport.openLibrary() : openModal('library'));
    $('#progressOpen').addEventListener('click', () => openModal('progress'));
    $('#studyDeskOpen').addEventListener('click', () => window.FolioStudyDesk?.open() || openModal('study'));
    $('#studyDeskInline').addEventListener('click', () => window.FolioStudyDesk?.open() || openModal('study')); 
    $('#libraryOpenSecondary').addEventListener('click', () => window.FolioImport ? window.FolioImport.openLibrary() : openModal('library'));
    $('#sidebarCollapse').addEventListener('click', () => {
      document.body.classList.add('sidebar-hidden');
      $('#sidebarRestore').hidden = false;
    });
    $('#themeOptions').addEventListener('click', event => {
      const button = event.target.closest('[data-theme-choice]');
      if (button) updateSetting('theme', button.dataset.themeChoice);
    });
    $('#fontOptions').addEventListener('click', event => {
      const button = event.target.closest('[data-font]');
      if (button) updateSetting('font', button.dataset.font);
    });
    $('#fontSize').addEventListener('input', event => updateSetting('fontSize', Number(event.target.value)));
    $('#lineHeight').addEventListener('input', event => updateSetting('lineHeight', Number(event.target.value)));
    $('#textWidth').addEventListener('input', event => updateSetting('textWidth', Number(event.target.value)));
    $('#textAlign').addEventListener('change', event => updateSetting('textAlign', event.target.value));
    $('#paragraphSpacing').addEventListener('change', event => updateSetting('paragraphSpacing', event.target.value));
    $('#letterSpacing').addEventListener('change', event => updateSetting('letterSpacing', event.target.value));
    $('#wordSpacing').addEventListener('change', event => updateSetting('wordSpacing', event.target.value));
    $('#paragraphIndent').addEventListener('change', event => updateSetting('paragraphIndent', event.target.checked));
    $('#readingPresets').addEventListener('click', event => {
      const button = event.target.closest('[data-reader-preset]');
      if (button) applyReaderPreset(button.dataset.readerPreset);
    });
    $('#focusMode').addEventListener('change', event => updateSetting('focusMode', event.target.checked));
    $('#dropCap').addEventListener('change', event => updateSetting('dropCap', event.target.checked));
    $('#themeTrueBlack').addEventListener('change', event => updateSetting('trueBlack', event.target.checked));
    $('#resetSettings').addEventListener('click', () => {
      settings = normalizeSettings({ ...defaults });
      save(STORAGE.settings, settings);
      applySettings();
      toast('Reading settings reset.');
    });
    $('#searchForm').addEventListener('submit', event => {
      event.preventDefault();
      pendingSearch = $('#searchInput').value;
      renderSearchResults(pendingSearch);
    });
    $$('[data-html-discover-tab]').forEach(button => button.addEventListener('click', () => setHtmlDiscoverTab(button.dataset.htmlDiscoverTab)));
    $('#discoverReturnButton').addEventListener('click', () => {
      if (document.body.classList.contains('pdf-mode')) {
        window.dispatchEvent(new CustomEvent('folio:discover-return-pdf'));
        return;
      }
      const origin = htmlDiscoverOrigin;
      $('#discoverReturnWrap').hidden = true;
      htmlDiscoverOrigin = null;
      if (origin && book?.sourceUrl === origin.url) {
        if(!origin.textAnchor||!jumpTextPlace(origin.textAnchor))window.scrollTo({ top: Math.max(0, origin.scrollY || 0), behavior: 'smooth' });
        lastPositionWrite=0;updateProgress();textControls();
      }
    });
    $('#searchMatchPrevious').addEventListener('click', () => {
      if (document.body.classList.contains('pdf-mode')) window.dispatchEvent(new CustomEvent('folio:pdf-search-navigate', { detail: { direction: -1 } }));
      else navigateHtmlSearchMatch(htmlSearchMatchIndex - 1);
    });
    $('#searchMatchNext').addEventListener('click', () => {
      if (document.body.classList.contains('pdf-mode')) window.dispatchEvent(new CustomEvent('folio:pdf-search-navigate', { detail: { direction: 1 } }));
      else navigateHtmlSearchMatch(htmlSearchMatchIndex + 1);
    });
    $('#searchMatchClose').addEventListener('click', () => {
      if (document.body.classList.contains('pdf-mode')) window.dispatchEvent(new CustomEvent('folio:pdf-search-close'));
      $('#searchMatchNavigator').hidden = true;
      htmlSearchMatches = []; htmlSearchMatchIndex = -1;
    });
    $('#searchInput').addEventListener('input', event => {
      pendingSearch = event.target.value;
      renderSearchResults(pendingSearch);
    });
    $('#previousChapter').addEventListener('click', () => navigateChapter(-1));
    $('#nextChapter').addEventListener('click', () => navigateChapter(1));

    document.addEventListener('click', event => {
      const jump = event.target.closest('[data-jump-id]');
      if (jump && jump.dataset.jumpId) {
        if (activeModal === 'contents' || activeModal === 'search') captureHtmlDiscoverOrigin();
        jumpToId(jump.dataset.jumpId); return;
      }
      const searchJump = event.target.closest('[data-search-jump]');
      if (searchJump) { navigateHtmlSearchMatch(Number(searchJump.dataset.searchIndex) || 0, true); return; }
      const openLibrary = event.target.closest('[data-open-library-url]');
      if (openLibrary) { $('#bookUrl').value = openLibrary.dataset.openLibraryUrl; loadBook(openLibrary.dataset.openLibraryUrl); return; }
      const removeLibrary = event.target.closest('[data-remove-library-url]');
      if (removeLibrary) { removeLibraryItem(removeLibrary.dataset.removeLibraryUrl); return; }
      const openSavedBookmark = event.target.closest('[data-open-bookmark]');
      if (openSavedBookmark) { openBookmark(openSavedBookmark.dataset.openBookmark); return; }
      const deleteBookmark = event.target.closest('[data-delete-bookmark]');
      if (deleteBookmark) {
        save(STORAGE.bookmarks, getBookmarks().filter(item => item.id !== deleteBookmark.dataset.deleteBookmark));
        renderBookmarks(); updateSavedCount(); toast('Saved place deleted.'); return;
      }
      const close = event.target.closest('[data-close-modal]');
      if (close) { closeModal(); return; }
      if (event.target === modalBackdrop) closeModal();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && activeModal) closeModal();
      const tag = document.activeElement?.tagName?.toLowerCase();
      const typing = ['input', 'textarea', 'select'].includes(tag) || document.activeElement?.isContentEditable;
      if(document.body.classList.contains('pdf-mode'))return;
      if (!typing && !activeModal && event.key === '/') { event.preventDefault(); openModal('search'); }
      if (!typing && !activeModal && event.key === 'ArrowLeft' && !event.altKey && !event.ctrlKey && !event.metaKey) navigateChapter(-1);
      if (!typing && !activeModal && event.key === 'ArrowRight' && !event.altKey && !event.ctrlKey && !event.metaKey) navigateChapter(1);
    });
    window.addEventListener('folio:close-modals', () => closeModal(false));
    window.addEventListener('folio:apply-reading-preset', event => {
      const nextSettings = event.detail?.htmlSettings;
      if (!nextSettings) return;
      settings = normalizeSettings({ ...settings, ...nextSettings });
      save(STORAGE.settings, settings);
      applySettings();
      toast(`${event.detail?.title || 'Reading profile'} applied.`);
    });
    window.addEventListener('folio:resume-reading', event => {
      const item = event.detail || {};
      if (item.type === 'pdf') return;
      const url = item.url || item.id;
      if (!url) return;
      closeModal(false);
      if (book?.sourceUrl === url) {
        const saved = getPositions()[url];
        if (saved && Number.isFinite(Number(saved.scrollY))) window.scrollTo({ top: Number(saved.scrollY), behavior: 'smooth' });
        return;
      }
      $('#bookUrl').value = url;
      void loadBook(url, { keepPosition: true });
    });
    window.addEventListener('scroll', () => {
      if (scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(() => { scrollRaf = 0; updateProgress(); });
    }, { passive: true });
    window.addEventListener('resize', () => {if(textBookMode)queueTextLayout();else updateProgress();}, { passive: true });
  }

  function createSidebarRestoreButton() {
    const button = document.createElement('button');
    button.id = 'sidebarRestore';
    button.type = 'button';
    button.className = 'sidebar-restore';
    button.hidden = true;
    button.setAttribute('aria-label', 'Show table of contents');
    button.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>Contents</span>';
    button.addEventListener('click', () => {
      document.body.classList.remove('sidebar-hidden');
      button.hidden = true;
    });
    $('.reader-main').appendChild(button);
  }

  function startup() {
    save(STORAGE.settings, settings);
    applySettings();
    setFeatureMenuOpen(false);
    bindEvents();
    window.dispatchEvent(new CustomEvent('folio:theme-change', { detail: { theme: settings.theme, trueBlack: settings.trueBlack } }));
    createSidebarRestoreButton();
    renderToc($('#tocNav'));
    registerServiceWorker();
    // Let the PDF reader restore its last saved document without also downloading the default HTML book.
    let lastMode = 'pdf';
    try { lastMode = localStorage.getItem('folio-last-reader-mode-v1') || 'pdf'; } catch (_) { /* default mode */ }
    $('#loadingState').hidden = true;
    // Do not fetch a default Gutenberg book on startup. Existing HTML books remain in the library.
    if (lastMode === 'html') {let last='';try{last=localStorage.getItem(LAST_HTML_KEY)||'';}catch{}document.body.classList.add('universal-html-mode');if(last)void loadBook(last,{keepPosition:true,cachedOnly:true}).then(opened=>{if(!opened)window.FolioImport?.openLibrary();});else window.addEventListener('DOMContentLoaded',()=>window.FolioImport?.openLibrary(),{once:true});}
  }

  // Small stable bridge for the research desk. It exposes navigation and current-document
  // metadata without leaking the reader's mutable internal state.
  window.FolioReaderStudyApi = {
    getCurrentDocument() {
      if (!book) return null;
      return {
        key: `html:${cacheUrlKey(book.sourceUrl)}`,
        id: cacheUrlKey(book.sourceUrl),
        type: 'html',
        title: book.title || 'Untitled book',
        author: book.author || '',
        sourceUrl: book.sourceUrl || '',
        section: currentSection || getCurrentSectionForId(currentBlockId),
        blockId: currentBlockId,
        blockIndex: currentBlockIndex,
        updatedAt: Date.now()
      };
    },
    getSectionForBlock(blockId) { return book ? getCurrentSectionForId(safeId(blockId || '')) : ''; },
    getLanguageContent() {
      if (!book) return null;
      const document = {
        key: `html:${cacheUrlKey(book.sourceUrl)}`, id: cacheUrlKey(book.sourceUrl), type: 'html',
        title: book.title || 'Untitled book', author: book.author || '', sourceUrl: book.sourceUrl || ''
      };
      const blocks = (book.blocks || []).map((block, index) => ({
        id: safeId(block.id || `block-${index}`), type: block.type || 'paragraph',
        text: blockPlainText(block), section: getCurrentSectionForId(safeId(block.id || `block-${index}`)) || block.label || block.title || '',
        page: null
      })).filter(block => block.text && !['image'].includes(block.type));
      return { document, blocks };
    },
    openStudyDesk() { openModal('study'); },
    openLanguageMode() { openModal('language'); },
    async navigateToStudyEntry(entry) {
      if (!entry || entry.type === 'pdf') return false;
      const url = String(entry.sourceUrl || '');
      if (!supportedDocumentUrl(url)) return false;
      if (!book || cacheUrlKey(book.sourceUrl) !== cacheUrlKey(url)) {
        $('#bookUrl').value = url;
        const opened = await loadBook(url, { keepPosition: true });
        if (!opened) return false;
      }
      closeModal(false);
      const target = safeId(entry.blockId || '');
      if (target) {
        await currentRenderPromise.catch(() => undefined);
        jumpToId(target, true);
      }
      return true;
    }
  };

  document.addEventListener('click',async event=>{const link=event.target.closest?.('[data-converted-source-page]');if(!link||book?.format!=='docling'||!/^[a-f0-9]{64}$/.test(book.sourcePdfSha||''))return;const page=Number(link.dataset.convertedSourcePage);if(!Number.isInteger(page)||page<1||page>10000)return;try{const opened=await window.FolioPDFLibrary?.openSource('pdf-'+book.sourcePdfSha,page);if(!opened)toast('Import the matching original PDF into your library first.',false);}catch{toast('Could not open the matching source PDF.',false);}});
  window.addEventListener('pagehide',()=>{if(book&&!restoringHtmlPosition&&!document.body.classList.contains('pdf-mode')){lastPositionWrite=0;updateProgress();}});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&book&&!restoringHtmlPosition&&!document.body.classList.contains('pdf-mode')){lastPositionWrite=0;updateProgress();}});
  window.FolioHtmlLibrary={
    list:()=>getLibrary().map(item=>({...item,progress:getPositions()[item.url]?.progress||0})),
    open:(url,options={})=>loadBook(url,{keepPosition:true,...options}),
    async openPrepared(value){const stored=await cacheBook(value.sourceUrl,value);rememberBook(cacheUrlKey(value.sourceUrl),{book:value,cachedAt:Date.now(),persistent:stored});const opened=await loadBook(value.sourceUrl,{keepPosition:true});return Boolean(stored&&opened);},
    async remove(url){const key=cacheUrlKey(url);for(const [alias,value] of memoryBookCache)if(alias===key||cacheUrlKey(value.book?.sourceUrl)===key)memoryBookCache.delete(alias);const db=await openBookCache();await new Promise((resolve,reject)=>{const tx=db.transaction(CACHE_STORE_NAME,'readwrite');tx.objectStore(CACHE_STORE_NAME).delete(key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});removeLibraryItem(url);window.dispatchEvent(new CustomEvent('folio:library-changed'));},
    savePosition(){if(book&&!document.body.classList.contains('pdf-mode')){lastPositionWrite=0;updateProgress();}},
    closePanels:()=>{closeModal(false);textLayoutToken++;clearTimeout(textResizeTimer);textResizeTimer=0;textLayoutPending=false;pendingTextTurn=0;textMeasuredGeometry='';textImmersive=false;document.body.classList.remove('html-book-mode','html-reader-immersive');}
  };
  $('#htmlBookToggle').addEventListener('click',()=>void toggleTextBook());
  $('#htmlBookPrev').addEventListener('click',()=>turnTextBook(-1));
  $('#htmlBookNext').addEventListener('click',()=>turnTextBook(1));
  $('#htmlEnterImmersive').addEventListener('click',()=>setTextImmersive(true));
  $('#htmlExitImmersive').addEventListener('click',()=>setTextImmersive(false));
  let textTouch=null;
  textViewport().addEventListener('touchstart',event=>{if(textBookMode&&event.touches.length===1&&!event.target.closest('button,input,textarea,select,a,.imported-table,pre'))textTouch={x:event.touches[0].clientX,y:event.touches[0].clientY};else textTouch=null;},{passive:true});
  textViewport().addEventListener('touchcancel',()=>{textTouch=null;},{passive:true});
  textViewport().addEventListener('touchend',event=>{const start=textTouch;textTouch=null;if(!start||!textBookMode||!event.changedTouches.length||!window.getSelection()?.isCollapsed)return;const dx=event.changedTouches[0].clientX-start.x,dy=event.changedTouches[0].clientY-start.y;if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.5)turnTextBook(dx<0?1:-1);},{passive:true});
  textViewport().addEventListener('scroll',()=>{if(textBookMode&&!textLayoutPending){updateProgress();textControls();}},{passive:true});
  if('ResizeObserver' in window)new ResizeObserver(()=>queueTextLayout()).observe(textViewport());
  document.fonts?.addEventListener?.('loadingdone',()=>queueTextLayout(true));
  $('#readingContent').addEventListener('load',event=>{if(event.target.tagName==='IMG')queueTextLayout(true);},true);
  document.addEventListener('keydown',event=>{if(!htmlActive()||activeModal||document.querySelector('dialog[open]')||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;if(event.key==='Escape'&&textImmersive){setTextImmersive(false);event.preventDefault();return;}if(!textBookMode||event.defaultPrevented||event.target.closest?.('input,textarea,select,button,summary,[contenteditable]'))return;if(['ArrowRight','PageDown',' '].includes(event.key)){event.preventDefault();turnTextBook(1);}else if(['ArrowLeft','PageUp'].includes(event.key)){event.preventDefault();turnTextBook(-1);}});
  $('#unifiedHtmlSearch').addEventListener('click',()=>openModal('search'));
  $('#unifiedHtmlSettings').addEventListener('click',()=>openModal('settings'));
  $('#unifiedHtmlSave').addEventListener('click',saveCurrentSpot);
  $('#unifiedHtmlContents').addEventListener('click',()=>openModal('contents'));
  $('#unifiedHtmlMarkers').addEventListener('click',()=>openModal('bookmarks'));
  $('#unifiedHtmlTools').addEventListener('click',()=>openModal('progress'));
  startup();
})();
