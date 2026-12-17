import { chooseRenderPage } from './reader-performance.mjs';
import {bookWindow,bookColumn,columnForRect,restoreBookColumn} from './book-pagination.mjs';
import { inferFontStyle, collectStyleSpans, styledSlice } from './document-formatting.mjs';
import { assessOcrResult } from './document-quality.mjs';
import { normalizeAnchor, resolveTextOffset, lineAwareTurn, recordJump, traverseJump } from './reading-navigation.mjs';
import { buildProsePage, canJoinSourceBlocks, planIllustratedPage, clusterVectorRegions } from './document-engine.mjs';
/* Folio PDF Reader — lazy PDF.js loading, page rendering, local cache and reflow mode. */
const PDFJS_ASSET = '/vendor/pdfjs/';
// The same-origin Netlify endpoint is preferred. If its buffered function response is
// rejected by platform limits, fall back to a version-pinned CDN module.
const PDFJS_CDN_BASES = [
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/build/',
  'https://unpkg.com/pdfjs-dist@6.4.299/build/'
];
const PDF_DB_NAME = 'folio-pdf-library-v1';
const PDF_STORE = 'pdfs';
const PDF_TEXT_STORE = 'pdfText';
const MAX_REFLOW_CACHE_BYTES = 8 * 1024 * 1024;
const PDF_SETTINGS_KEY = 'folio-pdf-settings-v1';
const PDF_STATES_KEY = 'folio-pdf-states-v1';
const LAST_MODE_KEY = 'folio-last-reader-mode-v1';
const LAST_PDF_KEY = 'folio-last-pdf-id-v1';
const PDFJS_VERSION = '6.4.299';
const MAX_OPEN_BYTES = 80 * 1024 * 1024;
const MAX_SINGLE_CACHE_BYTES = 55 * 1024 * 1024;
const MAX_CACHE_BYTES = 130 * 1024 * 1024;
const MAX_CACHE_DOCUMENTS = 12;
const MAX_PAGES = 10000;
const MAX_CANVAS_PIXELS = 5_000_000;
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const clamp = (n, low, high) => Math.min(high, Math.max(low, Number.isFinite(Number(n)) ? Number(n) : low));
const formatBytes = (bytes) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const safeFileName = (value) => String(value || 'document.pdf').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 180) || 'document.pdf';

const FONT_CHOICES = [
  { value: 'literary', label: 'Literata (book serif)', sample: 'Aa', stack: '"Literata Variable", Georgia, Cambria, serif' },
  { value: 'georgia', label: 'Georgia', sample: 'Aa', stack: 'Georgia, \"Times New Roman\", serif' },
  { value: 'palatino', label: 'Palatino', sample: 'Aa', stack: '\"Palatino Linotype\", Palatino, \"Book Antiqua\", Georgia, serif' },
  { value: 'baskerville', label: 'Baskerville', sample: 'Aa', stack: 'Baskerville, \"Baskerville Old Face\", Georgia, serif' },
  { value: 'garamond', label: 'Garamond', sample: 'Aa', stack: 'Garamond, \"Adobe Garamond Pro\", \"Times New Roman\", serif' },
  { value: 'times', label: 'Times New Roman', sample: 'Aa', stack: '\"Times New Roman\", Times, serif' },
  { value: 'charter', label: 'Charter / book serif', sample: 'Aa', stack: 'Charter, \"Bitstream Charter\", Georgia, serif' },
  { value: 'system', label: 'System sans', sample: 'Aa', stack: 'system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif' },
  { value: 'arial', label: 'Arial', sample: 'Aa', stack: 'Arial, Helvetica, sans-serif' },
  { value: 'verdana', label: 'Verdana', sample: 'Aa', stack: 'Verdana, Geneva, sans-serif' },
  { value: 'tahoma', label: 'Tahoma', sample: 'Aa', stack: 'Tahoma, Geneva, sans-serif' },
  { value: 'trebuchet', label: 'Trebuchet', sample: 'Aa', stack: '\"Trebuchet MS\", sans-serif' },
  { value: 'bookman', label: 'Bookman', sample: 'Aa', stack: '"Bookman Old Style", "URW Bookman", Georgia, serif' },
  { value: 'noto-serif', label: 'Noto Serif', sample: 'Aa', stack: '"Noto Serif", "Droid Serif", Georgia, serif' },
  { value: 'roboto', label: 'Roboto', sample: 'Aa', stack: 'Roboto, "Segoe UI", Arial, sans-serif' },
  { value: 'mono', label: 'Monospace', sample: 'Aa', stack: 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace' },
  { value: 'dyslexic', label: 'High legibility', sample: 'Aa', stack: 'Verdana, Tahoma, sans-serif' }
];
const FONT_BY_VALUE = Object.fromEntries(FONT_CHOICES.map(font => [font.value, font]));
const defaultSettings = {
  theme: 'zen', trueBlack: false, font: 'literary', fontSize: 19, lineHeight: 1.6,
  textWidth: 720, textAlign: 'left', paragraphSpacing: 1.35, pageTurns: true, readingMargins: 'normal', bookLayout: false
};
function safeParse(key, fallback) {
  try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; }
  catch (_) { return fallback; }
}
function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (_) { return false; }
}
function normalizeSettings(value) {
  const raw = value && typeof value === 'object' ? value : {};
  return {
    theme: ['washi','xuan','library','zen','moonlit'].includes(raw.theme) ? raw.theme : ({paper:'zen',sepia:'library',night:'moonlit',black:'moonlit'}[raw.theme] || defaultSettings.theme),
    trueBlack: typeof raw.trueBlack === 'boolean' ? raw.trueBlack : raw.theme === 'black',
    font: Object.hasOwn(FONT_BY_VALUE, raw.font) ? raw.font : defaultSettings.font,
    fontSize: Math.round(clamp(raw.fontSize ?? defaultSettings.fontSize, 14, 34)),
    lineHeight: clamp(raw.lineHeight ?? defaultSettings.lineHeight, 1.25, 2.3),
    textWidth: Math.round(clamp(raw.textWidth ?? defaultSettings.textWidth, 320, 1000) / 20) * 20,
    textAlign: ['left', 'justify'].includes(raw.textAlign) ? raw.textAlign : 'left',
    paragraphSpacing: clamp(raw.paragraphSpacing ?? defaultSettings.paragraphSpacing, 0.5, 2.2),
    pageTurns: raw.pageTurns !== false,
    bookLayout: raw.bookLayout === true,
    readingMargins: ['narrow','normal','wide'].includes(raw.readingMargins) ? raw.readingMargins : 'normal'
  };
}
let pdfSettings = normalizeSettings(safeParse(PDF_SETTINGS_KEY, defaultSettings));
let pdfJsPromise = null;
let dbPromise = null;
let pdfDocument = null;
let loadingTask = null;
let currentRecord = null;
let currentBlob = null;
let currentFileArrayBuffer = null;
let currentPage = 1;
let visitedPdfPages = new Set();
let jumpHistory={back:[],forward:[]}, pendingResume=null, restoringAnchor=false, navigationGeneration=0;
let bookState={start:0,end:0,token:0,promise:null}, layoutTimer=0, layoutAnchor=null;
let zoomMode = 'width';
let viewMode = 'scroll';
let technicalRenderToken = 0;
const technicalForcePages = new Set();
let rotation = 0;
let activePanel = null;
let outlineEntries = [];
let pageObserver = null;
let reflowObserver = null;
let reflowLazyObserver = null;
let reflowObservedTargets = new Map();
let reflowLoadPromises = new Map();
let pageRenderTasks = new Map();
const renderQueue=new Map(), renderJobs=new Map();
let activeRenderCount=0;
function pumpRenderQueue(){
  while(activeRenderCount<2&&renderQueue.size){
    const page=chooseRenderPage(renderQueue.keys(),currentPage),job=renderQueue.get(page);renderQueue.delete(page);
    if(job.generation!==openGeneration||!['scroll','single'].includes(viewMode)||Math.abs(page-currentPage)>4){job.resolve();continue;}
    activeRenderCount++;void performPageRender(page,job.promise).catch(error=>console.warn('PDF render queue:',error)).finally(()=>{activeRenderCount--;job.resolve();pumpRenderQueue();});
  }
}
function cancelQueuedRenders(){for(const job of renderQueue.values())job.resolve();renderQueue.clear();}
let observedFrames = new Map();
let renderedPageKeys = new Map();
let textByPage = new Map();
let textBlocks = [];
let extractionGeneration = 0;
let openGeneration = 0;
let positionSaveTimer = 0;
let textCacheWriteTimer = 0;
let currentDownloadController = null;
let pendingPasswordUpdate = null;
let sourceHtmlTitle = document.title;
let pdfCacheAvailable = false;
let reflowPromise = null;
let pendingAnnotationAnchor = null;
let pdfSelectionToolbar = null;
let tesseractLoadPromise = null;
let ocrWorkerPromise = null;
let ocrBusyPages = new Set();
let activeSearchQuery = '';
let discoverTab = 'outline';
let pdfSkimItems = [];
let pdfGeneratedOutline = [];
let pdfSkimCacheFor = '';
let pdfSkimBuildToken = 0;
let pdfSkimBuildPromise = null;
let pdfDiscoverOrigin = null;
let pdfSearchMatches = [];
let pdfSearchMatchIndex = -1;

function setStatus(message) {
  const node = $('#pdfStatusMessage');
  if (node) node.textContent = message || '';
}
function setLoading(show, title = 'Preparing document…', message = 'This may take a moment for a large file.', progress = null) {
  $('#pdfEmptyState').hidden = true;
  $('#pdfErrorState').hidden = true;
  $('#pdfLoadingState').hidden = !show;
  if (show) {
    $('#pdfLoadingTitle').textContent = title;
    $('#pdfLoadingMessage').textContent = message;
    $('#pdfLoadingProgressFill').style.width = progress == null ? '16%' : `${clamp(progress, 0, 100)}%`;
  }
}
function showPdfError(message) {
  $('#pdfEmptyState').hidden = true;
  $('#pdfLoadingState').hidden = true;
  $('#pdfViewport').hidden = true;
  $('#pdfErrorState').hidden = false;
  $('#pdfErrorMessage').textContent = message || 'The PDF could not be opened.';
  setStatus('PDF could not be opened');
}
function setPdfMode(active, persistMode = true) {
  if (active && !document.body.classList.contains('pdf-mode')) {window.FolioHtmlLibrary?.savePosition();window.FolioHtmlLibrary?.closePanels();sourceHtmlTitle = window.folioHtmlTitle || document.title;}
  if(active)document.body.classList.remove('universal-html-mode');
  else{clearTimeout(layoutTimer);layoutAnchor=null;clearBookLayout();document.body.classList.remove('reader-immersive');$('#readerExitImmersive').hidden=true;}
  document.body.classList.toggle('pdf-mode', Boolean(active));
  $('#pdfReaderShell').hidden = !active;
  $('.reader-inner').hidden = Boolean(active);
  $('#mobileBookbar').hidden = Boolean(active);
  $('.reading-progress-track').hidden = Boolean(active);
  $('.mobile-dock').hidden = Boolean(active);
  $('#pdfMobileDock').hidden = !active;
  if (persistMode && active) {
    try { localStorage.setItem(LAST_MODE_KEY, 'pdf'); } catch (_) { /* storage is optional */ }
  } else if (persistMode && !active) {
    try { localStorage.setItem(LAST_MODE_KEY, 'html'); } catch (_) { /* storage is optional */ }
    document.title = window.folioHtmlTitle || sourceHtmlTitle || 'Folio — A calmer way to read';
  } else if (!active) {
    document.title = window.folioHtmlTitle || sourceHtmlTitle || 'Folio — A calmer way to read';
  }
}
function updatePdfTheme() {
  const shell = $('#pdfReaderShell');
  shell.dataset.pdfTheme = pdfSettings.theme; shell.dataset.trueBlack = String(Boolean(pdfSettings.trueBlack && pdfSettings.theme === 'moonlit'));
  shell.style.setProperty('--pdf-text-size', `${pdfSettings.fontSize}px`);
  shell.style.setProperty('--pdf-line-height', String(pdfSettings.lineHeight));
  shell.style.setProperty('--pdf-reflow-width', `${pdfSettings.textWidth}px`);
  shell.style.setProperty('--pdf-paragraph-gap', `${pdfSettings.paragraphSpacing * 0.48}em`);
  shell.style.setProperty('--pdf-text-align', pdfSettings.textAlign);
  shell.dataset.pdfFont = pdfSettings.font;
  shell.dataset.readingMargins = pdfSettings.readingMargins;
  updateReadingControls();
  const themeFont = ({ washi: '"Yu Mincho","Hiragino Mincho ProN","Noto Serif CJK JP",Georgia,serif', xuan: '"Songti SC",STSong,SimSun,"Noto Serif CJK SC",Georgia,serif', library: '"Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif', zen: 'Georgia,"Times New Roman",serif', moonlit: 'Georgia,"Times New Roman",serif' })[pdfSettings.theme];
  shell.style.setProperty('--pdf-font-family', pdfSettings.font === 'literary' ? '"Literata Variable", Georgia, Cambria, serif' : (FONT_BY_VALUE[pdfSettings.font]?.stack || themeFont));
  shell.classList.toggle('pdf-font-accessible', pdfSettings.font === 'dyslexic');
}
function applyPdfSettings() {
  updatePdfTheme();
  $$('.pdf-theme-choice').forEach(button => button.classList.toggle('selected', button.dataset.value === (pdfSettings.theme === 'moonlit' && pdfSettings.trueBlack ? 'oled' : pdfSettings.theme)));
}
function savePdfSettings() {
  const anchor=layoutAnchor||((pdfDocument&&readingReflow()&&!bookState.promise&&!restoringAnchor)?captureReadingAnchor():null);
  writeLocal(PDF_SETTINGS_KEY, pdfSettings);
  if (currentRecord) {
    const states = safeParse(PDF_STATES_KEY, {});
    const state = states[currentRecord.id] && typeof states[currentRecord.id] === 'object' ? states[currentRecord.id] : {};
    states[currentRecord.id] = { ...state, settings: { ...pdfSettings }, updatedAt: Date.now() };
    writeLocal(PDF_STATES_KEY, states);
  }
  applyPdfSettings();
  if(bookActive())measureBookLayout();
  scheduleLayoutRestore(anchor);
}
function notify(message) {
  setStatus(message);
  const region = $('#toastRegion');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  region.appendChild(toast);
  window.setTimeout(() => { toast.style.opacity = '0'; window.setTimeout(() => toast.remove(), 180); }, 2600);
}

function openPdfDb() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('This browser does not support local document storage.'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(PDF_DB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PDF_STORE)) {
          const store = db.createObjectStore(PDF_STORE, { keyPath: 'id' });
          store.createIndex('lastOpenedAt', 'lastOpenedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(PDF_TEXT_STORE)) db.createObjectStore(PDF_TEXT_STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open the PDF library.'));
      request.onblocked = () => reject(new Error('PDF storage is blocked by another tab. Close other Folio tabs and retry.'));
    }).catch(error => { dbPromise = null; throw error; });
  }
  return dbPromise;
}
async function getPdfRecord(id) {
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PDF_STORE, 'readonly');
    const request = transaction.objectStore(PDF_STORE).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not read the PDF library.'));
  });
}
async function listPdfRecords() {
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PDF_STORE, 'readonly');
    const records=[],request=transaction.objectStore(PDF_STORE).openCursor();
    request.onsuccess=()=>{const cursor=request.result;if(cursor){const {blob,...metadata}=cursor.value;records.push(metadata);cursor.continue();}else resolve(records.sort((a,b)=>(b.lastOpenedAt||b.addedAt||0)-(a.lastOpenedAt||a.addedAt||0)));};
    request.onerror = () => reject(request.error || new Error('Could not list the PDF library.'));
  });
}
async function getPdfTextCache(id) {
  if (!id) return null;
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(PDF_TEXT_STORE)) return resolve(null);
    const transaction = db.transaction(PDF_TEXT_STORE, 'readonly');
    const request = transaction.objectStore(PDF_TEXT_STORE).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not read the text cache.'));
  });
}
async function cachePdfText(id, blocks) {
  if (!id || !Array.isArray(blocks)) return false;
  let serialized;
  try { serialized = JSON.stringify(blocks); } catch (_) { return false; }
  if (serialized.length > MAX_REFLOW_CACHE_BYTES) return false;
  try {
    const db = await openPdfDb();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(PDF_TEXT_STORE, 'readwrite');
      transaction.objectStore(PDF_TEXT_STORE).put({ id, schemaVersion: 9, blocks, cachedAt: Date.now(), chars: serialized.length });
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error('Could not cache extracted text.'));
      transaction.onabort = () => reject(transaction.error || new Error('Could not cache extracted text.'));
    });
    return true;
  } catch (error) {
    console.warn('Folio could not cache extracted PDF text:', error?.message || error);
    return false;
  }
}
async function removePdfRecord(id) {
  const db = await openPdfDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(PDF_STORE, 'readwrite');
    transaction.objectStore(PDF_STORE).delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Could not remove the PDF.'));
  });
  try {
    const db = await openPdfDb();
    if (db.objectStoreNames.contains(PDF_TEXT_STORE)) await new Promise(resolve => {
      const transaction = db.transaction(PDF_TEXT_STORE, 'readwrite');
      transaction.objectStore(PDF_TEXT_STORE).delete(id);
      transaction.oncomplete = resolve; transaction.onerror = resolve; transaction.onabort = resolve;
    });
  } catch (_) { /* Text cache cleanup is best-effort. */ }
  const states = safeParse(PDF_STATES_KEY, {});
  delete states[id];
  writeLocal(PDF_STATES_KEY, states);
  if (localStorage.getItem(LAST_PDF_KEY) === id) {
    localStorage.removeItem(LAST_PDF_KEY);
    if (localStorage.getItem(LAST_MODE_KEY) === 'pdf') localStorage.setItem(LAST_MODE_KEY, 'html');
  }
}
async function cachePdfRecord(record) {
  if(!record?.blob||!record.id||record.size>MAX_SINGLE_CACHE_BYTES)return false;
  try{
    const db=await openPdfDb();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(PDF_STORE,'readwrite'),store=tx.objectStore(PDF_STORE);
      const records=[],request=store.openCursor();
      request.onsuccess=()=>{
        const cursor=request.result;if(cursor){const {blob,...metadata}=cursor.value;records.push(metadata);cursor.continue();return;}
        const other=records.filter(x=>x.id!==record.id),old=records.find(x=>x.id===record.id)||{};
        // Never evict existing documents or their reading states to open another file.
        if(other.length+1>MAX_CACHE_DOCUMENTS||other.reduce((sum,x)=>sum+(x.size||0),0)+record.size>MAX_CACHE_BYTES){tx.abort();return;}
        store.put({...old,...record,blob:record.blob,lastOpenedAt:Date.now(),addedAt:old.addedAt||record.addedAt||Date.now()});
      };
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('Local PDF storage is full.'));tx.onabort=()=>reject(tx.error||new Error('Local PDF storage is full.'));
    });
    return true;
  }catch(error){console.warn('Could not save PDF:',error?.message||error);return false;}
}
async function touchPdfRecord(id) {
  if (!id) return;
  try {
    const record = await getPdfRecord(id);
    if (record) {
      record.lastOpenedAt = Date.now();
      const db = await openPdfDb();
      const transaction = db.transaction(PDF_STORE, 'readwrite');
      transaction.objectStore(PDF_STORE).put(record);
    }
  } catch (_) { /* The open document still works if its recency cannot be saved. */ }
}
function readPdfState(id) {
  const states = safeParse(PDF_STATES_KEY, {});
  return states && typeof states[id] === 'object' ? states[id] : {};
}
function persistPdfState() {
  if (!currentRecord || !pdfDocument || pendingResume || restoringAnchor || layoutAnchor || bookState.promise || $('#pdfViewport').hidden || !document.body.classList.contains('pdf-mode')) return;
  const states = safeParse(PDF_STATES_KEY, {});
  const previous = states[currentRecord.id] && typeof states[currentRecord.id] === 'object' ? states[currentRecord.id] : {};
  const readingAnchor=captureReadingAnchor();
  states[currentRecord.id] = {
    ...previous,
    page: readingAnchor?.page || currentPage,
    readingAnchor: readingAnchor || previous.readingAnchor || null,
    jumpHistory,
    visitedPages: [...new Set([...(Array.isArray(previous.visitedPages) ? previous.visitedPages : []), ...visitedPdfPages])].filter(n => Number.isInteger(n) && n > 0 && n <= pdfDocument.numPages).slice(0, MAX_PAGES).sort((a,b)=>a-b),
    zoomMode,
    viewMode,
    rotation,
    settings: { ...pdfSettings },
    bookmarks: Array.isArray(previous.bookmarks) ? previous.bookmarks : [],
    annotations: Array.isArray(previous.annotations) ? previous.annotations : [],
    updatedAt: Date.now()
  };
  const bounded = Object.entries(states).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0)).slice(0, 40);
  writeLocal(PDF_STATES_KEY, Object.fromEntries(bounded));
  if(pdfCacheAvailable)try { localStorage.setItem(LAST_PDF_KEY, currentRecord.id); } catch (_) { /* storage is optional */ }
}
function queuePositionSave() {
  if (positionSaveTimer) clearTimeout(positionSaveTimer);
  positionSaveTimer = window.setTimeout(() => { positionSaveTimer = 0; persistPdfState(); }, 500);
}
function stablePdfId(buffer, fallback = '') {
  if (window.crypto?.subtle) {
    return window.crypto.subtle.digest('SHA-256', buffer).then(hash => `pdf-${Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')}`);
  }
  let hash = 2166136261;
  const view = new Uint8Array(buffer);
  for (let i = 0; i < Math.min(view.length, 1_000_000); i++) hash = Math.imul(hash ^ view[i], 16777619);
  return Promise.resolve(`pdf-${(hash >>> 0).toString(16)}-${view.length}-${encodeURIComponent(fallback).slice(0, 40)}`);
}

async function loadPdfJs() {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const sources = [
        { name: 'same-origin function', base: PDFJS_ASSET },
        ...PDFJS_CDN_BASES.map((base, index) => ({ name: index === 0 ? 'jsDelivr CDN' : 'unpkg CDN', base }))
      ];
      const failures = [];
      for (const source of sources) {
        try {
          // This remains a dynamic import so HTML-only readers don't download PDF.js.
          const module = await import(`${source.base}pdf.mjs`);
          if (!module?.getDocument || !module?.GlobalWorkerOptions) {
            throw new Error('The downloaded module did not expose the expected PDF.js API.');
          }
          module.GlobalWorkerOptions.workerSrc = `${source.base}pdf.worker.mjs`;
          window.__folioPdfJsSource = source.name;
          if (source.base !== PDFJS_ASSET) {
            console.warn(`Folio PDF.js loaded from ${source.name}; same-origin asset endpoint was unavailable.`);
          }
          return module;
        } catch (error) {
          failures.push(`${source.name}: ${error?.message || 'load failed'}`);
        }
      }
      throw new Error(`All PDF rendering engine sources failed. ${failures.join(' | ')}`);
    })().catch(error => {
      pdfJsPromise = null;
      const detail = error?.message || 'network error';
      throw new Error(`Could not load the PDF rendering engine. Check that the Netlify PDF.js function is deployed and that your network allows jsDelivr or unpkg, then retry. (${detail})`);
    });
  }
  return pdfJsPromise;
}
function validatePdfBlob(blob, name) {
  if (!blob || !Number.isFinite(blob.size) || blob.size < 8) throw new Error('That file is empty or too small to be a PDF.');
  if (blob.size > MAX_OPEN_BYTES) throw new Error(`This PDF is ${formatBytes(blob.size)}. Folio currently limits PDFs to ${formatBytes(MAX_OPEN_BYTES)} to reduce mobile memory crashes.`);
  return blob.slice(0, 1024).arrayBuffer().then(buffer => {
    const prefix = new TextDecoder('latin1').decode(buffer);
    if (!prefix.includes('%PDF-')) throw new Error(`“${name || 'This file'}” does not appear to be a valid PDF. Choose a real .pdf file.`);
    return true;
  });
}
function showImportProgress(message, percent = 8) {
  $('#pdfLoadingProgressFill').style.width = `${clamp(percent, 0, 100)}%`;
  $('#pdfLoadingTitle').textContent = 'Opening PDF…';
  $('#pdfLoadingMessage').textContent = message;
  const panelFill = $('#pdfImportProgressFill');
  const panelMessage = $('#pdfImportProgressText');
  if (panelFill) panelFill.style.width = `${clamp(percent, 0, 100)}%`;
  if (panelMessage) panelMessage.textContent = message;
  setStatus(message);
}
async function fetchPdfUrl(rawUrl) {
  let url;
  try { url = new URL(String(rawUrl || '').trim()); }
  catch (_) { throw new Error('Paste a full HTTPS URL pointing directly to a PDF file.'); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) {
    throw new Error('For security, remote PDFs must use a public HTTPS URL without embedded credentials.');
  }
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || /^127\./.test(host) || host === '::1' || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    throw new Error('Private or local network addresses cannot be imported as remote PDFs.');
  }
  url.hash = '';
  if (currentDownloadController) currentDownloadController.abort();
  currentDownloadController = new AbortController();
  const timeout = window.setTimeout(() => currentDownloadController?.abort(), 90_000);
  try {
    const response = await fetch(url.toString(), { signal: currentDownloadController.signal, mode: 'cors', credentials: 'omit', redirect: 'follow' });
    if (!response.ok) throw new Error(`The PDF server responded with ${response.status}.`);
    if (!response.url.startsWith('https://')) throw new Error('The PDF redirected to an insecure URL and was stopped.');
    const contentType = response.headers.get('content-type') || '';
    const extensionLooksPdf = new URL(response.url).pathname.toLowerCase().endsWith('.pdf');
    if (!/application\/pdf/i.test(contentType) && !extensionLooksPdf && !/octet-stream/i.test(contentType)) {
      throw new Error('That URL did not return a PDF. Use the direct PDF download link, not a webpage containing a PDF.');
    }
    const announcedLength = Number(response.headers.get('content-length') || 0);
    if (announcedLength > MAX_OPEN_BYTES) throw new Error(`This PDF is larger than Folio’s ${formatBytes(MAX_OPEN_BYTES)} limit for mobile-safe loading.`);
    let blob;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > MAX_OPEN_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error(`This PDF exceeded Folio’s ${formatBytes(MAX_OPEN_BYTES)} limit while downloading.`);
        }
        chunks.push(value);
        showImportProgress(`Downloading PDF · ${formatBytes(received)}${announcedLength ? ` of ${formatBytes(announcedLength)}` : ''}`, announcedLength ? 5 + 70 * received / announcedLength : 12);
      }
      blob = new Blob(chunks, { type: 'application/pdf' });
    } else {
      blob = await response.blob();
      if (blob.size > MAX_OPEN_BYTES) throw new Error(`This PDF exceeded Folio’s ${formatBytes(MAX_OPEN_BYTES)} limit.`);
    }
    return { blob, name: safeFileName(decodeURIComponent(new URL(response.url).pathname.split('/').pop() || 'document.pdf')), sourceUrl: response.url };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The PDF download timed out or was cancelled. Try a smaller file or a faster connection.');
    if (error instanceof TypeError) throw new Error('The browser could not fetch that PDF. The host may block cross-origin downloads (CORS). Download the file to your device and use Open PDF instead.');
    throw error;
  } finally {
    clearTimeout(timeout);
    currentDownloadController = null;
  }
}

function clearPageObservers() {
  if (pageObserver) pageObserver.disconnect();
  if (reflowObserver) reflowObserver.disconnect();
  if (reflowLazyObserver) reflowLazyObserver.disconnect();
  pageObserver = null;
  reflowObserver = null;
  reflowLazyObserver = null;
  reflowObservedTargets = new Map();
  reflowLoadPromises.clear();
  observedFrames.clear();
  cancelQueuedRenders();
  for (const job of renderJobs.values())job.cancelled=true;
  renderJobs.clear();
  for (const task of pageRenderTasks.values()) {
    try { task.cancel(); } catch (_) { /* already completed */ }
  }
  pageRenderTasks.clear();
  renderedPageKeys.clear();
  for(const frame of $$('.pdf-page-frame', $('#pdfPages'))){if(frame.querySelector('canvas')||frame.dataset.rendering==='true')resetFrameCanvas(frame,Number(frame.dataset.page));}
}
function resetFrameCanvas(frame,pageNumber){
  // Preserve the rendered CSS dimensions so recycling offscreen canvases does not
  // move the reader's scroll anchor. A cancelled task may still own its canvas.
  frame.classList.remove('is-rendered','is-rendering');frame.dataset.rendering='false';
  frame.innerHTML=`<div class="pdf-page-placeholder"><span class="pdf-placeholder-spinner"></span><span>Page ${pageNumber}</span></div>`;
}
function placeholderFrame(frame, pageNumber) {
  const width = Number(frame.dataset.baseWidth || 0);
  const height = Number(frame.dataset.baseHeight || 0);
  frame.style.width = '100%';
  frame.style.height = 'auto';
  const displayWidth = rotation % 180 ? height : width;
  const displayHeight = rotation % 180 ? width : height;
  frame.style.aspectRatio = displayWidth > 0 && displayHeight > 0 ? `${displayWidth} / ${displayHeight}` : '0.707 / 1';
  frame.classList.remove('is-rendered', 'is-rendering');
  frame.innerHTML = `<div class="pdf-page-placeholder"><span class="pdf-placeholder-spinner"></span><span>Page ${pageNumber}</span></div>`;
}
function releasePage(pageNumber) {
  const frame = $(`.pdf-page-frame[data-page="${pageNumber}"]`);
  if (!frame) return;
  const pending=renderQueue.get(pageNumber);if(pending){renderQueue.delete(pageNumber);pending.resolve();}
  const job=renderJobs.get(pageNumber);if(job){job.cancelled=true;renderJobs.delete(pageNumber);}
  const task = pageRenderTasks.get(pageNumber);
  if (task) { try { task.cancel(); } catch (_) { /* ignore */ } pageRenderTasks.delete(pageNumber); }
  renderedPageKeys.delete(pageNumber);
  if (frame.querySelector('canvas')||frame.dataset.rendering==='true') resetFrameCanvas(frame,pageNumber);
}
function getScaleForPage(page) {
  const natural = page.getViewport({ scale: 1, rotation });
  const maxWidth = Math.max(180, $('#pdfViewport').clientWidth - 38);
  if (zoomMode === 'width') return clamp(maxWidth / natural.width, 0.28, 3.0);
  if (zoomMode === 'page') {
    const maxHeight = Math.max(220, $('#pdfViewport').clientHeight - 38);
    return clamp(Math.min(maxWidth / natural.width, maxHeight / natural.height), 0.28, 3.0);
  }
  return clamp(Number(zoomMode) || 1, 0.28, 3.0);
}
function renderPage(pageNumber){
  if(!pdfDocument||!['scroll','single'].includes(viewMode)||pageNumber<1||pageNumber>pdfDocument.numPages||Math.abs(pageNumber-currentPage)>4)return Promise.resolve();
  if(renderJobs.has(pageNumber))return renderJobs.get(pageNumber).promise;
  if(renderQueue.has(pageNumber))return renderQueue.get(pageNumber).promise;
  let resolve;const promise=new Promise(r=>{resolve=r;});renderQueue.set(pageNumber,{generation:openGeneration,promise,resolve});pumpRenderQueue();return promise;
}
async function performPageRender(pageNumber,promise) {
  if (!pdfDocument || !['scroll','single'].includes(viewMode) || pageNumber < 1 || pageNumber > pdfDocument.numPages) return;
  if (viewMode === 'single' && pageNumber !== currentPage) return;
  const frame = $(`.pdf-page-frame[data-page="${pageNumber}"]`);
  if (!frame || frame.hidden || frame.dataset.rendering === 'true') return;
  const baseKey = `${zoomMode}:${rotation}:${Math.round($('#pdfViewport').clientWidth)}:${window.devicePixelRatio || 1}`;
  if (renderedPageKeys.get(pageNumber) === baseKey && frame.querySelector('canvas')) return;
  const oldTask = pageRenderTasks.get(pageNumber);
  if (oldTask) { try { oldTask.cancel(); } catch (_) { /* cancelled */ } pageRenderTasks.delete(pageNumber); }
  frame.dataset.rendering = 'true';
  frame.classList.add('is-rendering');
  const generation=openGeneration,doc=pdfDocument,job={cancelled:false,promise};renderJobs.set(pageNumber,job);
  const valid=()=>!job.cancelled&&renderJobs.get(pageNumber)===job&&generation===openGeneration&&doc===pdfDocument&&frame.isConnected&&['scroll','single'].includes(viewMode);
  let task=null;
  try {
    const page = await doc.getPage(pageNumber);
    if (!valid()) return;
    const scale = getScaleForPage(page);
    const viewport = page.getViewport({ scale, rotation });
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.7, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, viewport.width * viewport.height)));
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-page-canvas';
    canvas.width = Math.max(1, Math.floor(viewport.width * pixelRatio));
    canvas.height = Math.max(1, Math.floor(viewport.height * pixelRatio));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('Your browser could not allocate a canvas for this page. Try a smaller zoom.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    frame.innerHTML = '';
    const paper = document.createElement('div');
    paper.className = 'pdf-page-paper';
    paper.style.width = `${Math.floor(viewport.width)}px`;
    paper.style.height = `${Math.floor(viewport.height)}px`;
    paper.appendChild(canvas);
    frame.appendChild(paper);
    frame.style.width = `${Math.floor(viewport.width)}px`;
    frame.style.height = `${Math.floor(viewport.height)}px`;
    frame.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
    const transform = pixelRatio !== 1 ? [pixelRatio, 0, 0, pixelRatio, 0, 0] : null;
    task = page.render({ canvas, canvasContext: ctx, viewport, transform, annotationMode: 0 });
    pageRenderTasks.set(pageNumber, task);
    await task.promise;
    if (!valid()) return;
    frame.classList.remove('is-rendering');
    frame.classList.add('is-rendered');
    frame.dataset.rendering = 'false';
    renderedPageKeys.set(pageNumber, baseKey);
  } catch (error) {
    if (valid()&&error?.name !== 'RenderingCancelledException' && error?.name !== 'AbortException') {
      const frameNow = $(`.pdf-page-frame[data-page="${pageNumber}"]`);
      if (frameNow) frameNow.innerHTML = `<div class="pdf-page-error">Page ${pageNumber} could not be rendered. <button type="button" data-pdf-retry-page="${pageNumber}">Retry</button></div>`;
      console.warn('PDF page render failed:', error?.message || error);
    }
  } finally {
    if(renderJobs.get(pageNumber)===job){renderJobs.delete(pageNumber);frame.dataset.rendering='false';frame.classList.remove('is-rendering');}
    if(task&&pageRenderTasks.get(pageNumber)===task)pageRenderTasks.delete(pageNumber);
  }
}
function visiblePageCandidate() {
  const viewport = $('#pdfViewport');
  if (!viewport || !pdfDocument) return currentPage;
  const bounds = viewport.getBoundingClientRect();
  let bestPage = currentPage;
  let bestVisible = -1;
  for (const [pageNumber, frame] of observedFrames.entries()) {
    if (!frame?.isConnected || frame.hidden) continue;
    const rect = frame.getBoundingClientRect();
    const overlap = Math.max(0, Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top));
    if (!overlap) continue;
    const visibleFraction = overlap / Math.max(1, Math.min(rect.height, bounds.height));
    if (visibleFraction > bestVisible) { bestVisible = visibleFraction; bestPage = pageNumber; }
  }
  return bestPage;
}
function updateCurrentPage(pageNumber, save = true) {
  if (!pdfDocument) return;
  const previousPage = currentPage;
  const next = Math.round(clamp(pageNumber, 1, pdfDocument.numPages));
  if (next !== currentPage) currentPage = next;
  visitedPdfPages.add(currentPage);
  $('#pdfPageInput').value = String(currentPage);
  const percent = pdfDocument.numPages ? Math.round(currentPage / pdfDocument.numPages * 100) : 0;
  setStatus(`Page ${currentPage} of ${pdfDocument.numPages} · ${percent}%`);
  window.FolioProgress?.updatePosition({ progress: percent, position: currentPage, total: pdfDocument.numPages, positionLabel: `Page ${currentPage} of ${pdfDocument.numPages}` });
  if (save) queuePositionSave();
  if (viewMode === 'technical' && previousPage !== currentPage) void renderTechnicalPage(currentPage);
  refreshNearbyPages();
}
function refreshNearbyPages() {
  if (!pdfDocument || ['reflow', 'smart', 'technical'].includes(viewMode)) return;
  const start = viewMode === 'single' ? currentPage : Math.max(1, currentPage - 2);
  const end = viewMode === 'single' ? currentPage : Math.min(pdfDocument.numPages, currentPage + 3);
  const nearby=Array.from({length:end-start+1},(_,i)=>start+i).sort((a,b)=>Math.abs(a-currentPage)-Math.abs(b-currentPage)||a-b);
  for (const page of nearby) void renderPage(page);
  for (const page of new Set([...renderedPageKeys.keys(),...renderJobs.keys(),...renderQueue.keys()])) {
    if ((viewMode === 'single' && page !== currentPage) || Math.abs(page - currentPage) > 4) releasePage(page);
  }
}
function attachPageObserver() {
  clearPageObservers();
  const viewport = $('#pdfViewport');
  if (!('IntersectionObserver' in window)) {
    for (let page = Math.max(1, currentPage - 1); page <= Math.min(pdfDocument.numPages, currentPage + 2); page++) void renderPage(page);
    viewport.addEventListener('scroll', fallbackScrollHandler, { passive: true });
    return;
  }
  pageObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const page = Number(entry.target.dataset.page);
      if (entry.isIntersecting) {
        observedFrames.set(page, entry.target);
        if (viewMode === 'scroll' || page === currentPage) void renderPage(page);
      } else {
        observedFrames.delete(page);
        if (Math.abs(page - currentPage) > 4) releasePage(page);
      }
    }
    if (viewMode === 'scroll') updateCurrentPage(visiblePageCandidate());
  }, { root: viewport, rootMargin: '1000px 0px', threshold: [0, 0.1, 0.35, 0.6, 0.9] });
  $$('.pdf-page-frame', $('#pdfPages')).forEach(frame => pageObserver.observe(frame));
}
let fallbackScrollRaf = 0;
function fallbackScrollHandler() {
  if (fallbackScrollRaf) return;
  fallbackScrollRaf = requestAnimationFrame(() => {
    fallbackScrollRaf = 0;
    const viewport = $('#pdfViewport');
    const estimate = pdfDocument ? Math.round(viewport.scrollTop / Math.max(1, viewport.scrollHeight / pdfDocument.numPages)) + 1 : 1;
    updateCurrentPage(estimate);
    refreshNearbyPages();
  });
}
async function buildPageFrames() {
  const generation = openGeneration;
  const documentForFrames = pdfDocument;
  if (!documentForFrames) return;
  const firstPage = await documentForFrames.getPage(1);
  if (generation !== openGeneration || documentForFrames !== pdfDocument) return;
  const firstViewport = firstPage.getViewport({ scale: 1, rotation });
  const naturalFirstViewport = firstPage.getViewport({ scale: 1, rotation: 0 });
  const pages = $('#pdfPages');
  pages.innerHTML = '';
  let fragment = document.createDocumentFragment();
  for (let n = 1; n <= documentForFrames.numPages; n++) {
    if (generation !== openGeneration || documentForFrames !== pdfDocument) return;
    const frame = document.createElement('section');
    frame.className = 'pdf-page-frame';
    frame.dataset.page = String(n);
    // The first page provides a lightweight initial estimate. Each page adopts its real size on render.
    frame.dataset.baseWidth = String(naturalFirstViewport.width);
    frame.dataset.baseHeight = String(naturalFirstViewport.height);
    frame.setAttribute('aria-label', `Page ${n}`);
    frame.style.aspectRatio = `${firstViewport.width} / ${firstViewport.height}`;
    frame.innerHTML = `<div class="pdf-page-placeholder"><span class="pdf-placeholder-spinner"></span><span>Page ${n}</span></div>`;
    fragment.appendChild(frame);
    if (n % 200 === 0 || n === documentForFrames.numPages) {
      pages.appendChild(fragment);
      fragment = document.createDocumentFragment();
      if (n < documentForFrames.numPages) await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }
  if (generation !== openGeneration || documentForFrames !== pdfDocument) return;
  $('#pdfPageTotal').textContent = String(documentForFrames.numPages);
  $('#pdfPageInput').max = String(pdfDocument.numPages);
  $('#pdfViewport').hidden = false;
  $('#pdfPages').hidden = false;
  $('#pdfReflowContent').hidden = true;
  $('#pdfEmptyState').hidden = true;
  $('#pdfLoadingState').hidden = true;
  $('#pdfErrorState').hidden = true;
  // The frame builder must never initiate a second navigation while the saved
  // reflow/book anchor is waiting for text extraction. The view initializer owns
  // that navigation. Original-page restores likewise own their initial jump.
  if(!readingReflow()&&viewMode!=='technical')attachPageObserver();
  setPageVisibilityForMode();
  updateCurrentPage(currentPage, false);
  if(!readingReflow()&&viewMode!=='technical'&&!pendingResume){
    window.requestAnimationFrame(() => {
      if(generation!==openGeneration||documentForFrames!==pdfDocument||pendingResume||restoringAnchor||readingReflow()||viewMode==='technical')return;
      goToPage(currentPage, false);
      refreshNearbyPages();
    });
  }
}
function reflowPageAnchor(section) {
  if (!section) return null;
  if (section.dataset.rendered === 'true' && section.dataset.flow === 'prose') {
    return $('.pdf-reflow-paragraph', section) || section;
  }
  return section;
}
function observeReflowAnchor(section) {
  if (!section || !reflowObserver) return;
  const page = Number(section.dataset.page);
  const target = reflowPageAnchor(section);
  if (!target) return;
  const previous = reflowObservedTargets.get(page);
  if (previous && previous !== target) {
    try { reflowObserver.unobserve(previous); } catch (_) { /* observer may already be disconnected */ }
  }
  target.dataset.page = String(page);
  reflowObserver.observe(target);
  reflowObservedTargets.set(page, target);
}
function observeReflowPages() {
  if(wantsBook())return;
  if (reflowObserver) reflowObserver.disconnect();
  if (reflowLazyObserver) reflowLazyObserver.disconnect();
  reflowObservedTargets = new Map();
  reflowObserver = null;
  reflowLazyObserver = null;
  if (!pdfDocument) return;
  const viewport = $('#pdfViewport');
  const sections = $$('.pdf-reflow-page', $('#pdfReflowContent'));
  if (!('IntersectionObserver' in window)) {
    const start = Math.max(1, currentPage - 1);
    const end = Math.min(pdfDocument.numPages, currentPage + 3);
    for (let page = start; page <= end; page++) void ensureReflowPage(page);
    return;
  }
  reflowObserver = new IntersectionObserver(entries => {
    if (!['reflow', 'smart'].includes(viewMode)) return;
    const candidates = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
    if (candidates.length) updateCurrentPage(Number(candidates[0].target.dataset.page));
  }, { root: viewport, rootMargin: '-12% 0px -72% 0px', threshold: [0, 0.1, 0.4] });
  // Page placeholders are observed until text is ready. Prose pages then expose their
  // first paragraph as the page anchor, since flattened sections have no layout box.
  reflowLazyObserver = new IntersectionObserver(entries => {
    if (!['reflow', 'smart'].includes(viewMode)) return;
    for (const entry of entries) {
      if (entry.isIntersecting) void ensureReflowPage(Number(entry.target.dataset.page));
    }
  }, { root: viewport, rootMargin: '1000px 0px', threshold: 0 });
  sections.forEach(section => {
    observeReflowAnchor(section);
    if (section.dataset.rendered !== 'true') reflowLazyObserver.observe(section);
  });
}
function setPageVisibilityForMode() {
  const frames = $$('.pdf-page-frame', $('#pdfPages'));
  frames.forEach(frame => { frame.hidden = viewMode === 'single' && Number(frame.dataset.page) !== currentPage; });
  $('#pdfReflowContent').hidden = !['reflow', 'smart'].includes(viewMode);
  $('#pdfTechnicalLayout').hidden = viewMode !== 'technical';
  $('#pdfPages').hidden = ['reflow', 'smart', 'technical'].includes(viewMode);
  if (pageObserver) {
    frames.forEach(frame => {
      try { pageObserver.unobserve(frame); } catch (_) { /* ignore */ }
      if (!frame.hidden) pageObserver.observe(frame);
    });
  }
}
let reflowJumpToken = 0;
function readingReflow(){return ['reflow','smart'].includes(viewMode);}
function updateReadingControls(){
  const turns=readingReflow()&&pdfSettings.pageTurns;
  const screenSetting=$('#pdfPageTurns');if(screenSetting)screenSetting.disabled=pdfSettings.bookLayout;
  for(const [id,direction] of [['pdfPreviousPage','Previous'],['pdfNextPage','Next']]){
    const button=$('#'+id);if(button){const label=direction+(readingReflow()&&pdfSettings.bookLayout?' book page':turns?' screen':' PDF page');button.title=label;button.setAttribute('aria-label',label);}
  }
  const field=$('#pdfPageInput');if(field){field.title='Jump to original PDF page';field.setAttribute('aria-label','Original PDF page');}
}
function paragraphTextNodes(element){
  const nodes=[];const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){const node=walker.currentNode;if(!node.parentElement?.closest('button'))nodes.push(node);}
  return nodes;
}
function textRangeAt(nodes,offset){
  let left=Math.max(0,offset);
  for(const node of nodes){if(left<node.length){const range=document.createRange();range.setStart(node,left);range.setEnd(node,left+1);return range;}left-=node.length;}
  return null;
}
function bookActive(){return $('#pdfViewport').classList.contains('pdf-book-active');}
function wantsBook(){return readingReflow()&&pdfSettings.bookLayout;}
function clearBookLayout(){
  bookState={start:0,end:0,token:bookState.token+1,promise:null};
  const viewport=$('#pdfViewport');
  viewport.classList.remove('pdf-book-active');viewport.removeAttribute('aria-busy');viewport.scrollLeft=0;
  for(const section of $$('.pdf-reflow-page[data-book-outside]', $('#pdfReflowContent')))delete section.dataset.bookOutside;
}
function measureBookLayout(){
  const viewport=$('#pdfViewport'),host=$('#pdfReflowContent');
  host.style.setProperty('--book-height',Math.max(100,viewport.clientHeight)+'px');
  host.style.setProperty('--book-width',Math.max(1,viewport.clientWidth)+'px');
  const minimum=({narrow:12,normal:20,wide:30})[pdfSettings.readingMargins]||20;
  host.style.setProperty('--book-side',Math.max(minimum,(viewport.clientWidth-Math.min(pdfSettings.textWidth,viewport.clientWidth-2*minimum))/2)+'px');
  alignBookExtent();
}
function alignBookExtent(){
  if(!bookActive())return;
  const v=$('#pdfViewport'),host=$('#pdfReflowContent'),width=v.clientWidth,left=v.scrollLeft;
  if(!width)return;
  host.style.removeProperty('--book-extent');
  const extent=Math.ceil(v.scrollWidth/width)*width;
  host.style.setProperty('--book-extent',extent+'px');
  v.scrollLeft=bookColumn(left,width,v.scrollWidth-width);
}
function bookScrollTo(rect){
  const v=$('#pdfViewport');
  if(!rect)return;
  v.scrollTo({left:columnForRect(rect,v.getBoundingClientRect(),v.scrollLeft,v.clientWidth,v.scrollWidth-v.clientWidth),top:0,behavior:'instant'});
}
function currentBookPosition(){
  const v=$('#pdfViewport');if(!bookActive()||!v.clientWidth||!bookState.start)return null;
  const layout=JSON.stringify([v.clientWidth,v.clientHeight,pdfSettings.font,pdfSettings.fontSize,pdfSettings.lineHeight,pdfSettings.textWidth,pdfSettings.textAlign,pdfSettings.paragraphSpacing,pdfSettings.readingMargins,pdfSettings.theme,Boolean(pdfSettings.trueBlack),Boolean(document.body.classList.contains('reader-immersive'))]);
  return {start:bookState.start,end:bookState.end,column:Math.round(v.scrollLeft/v.clientWidth),layout};
}
function captureBookAnchor(){
  const v=$('#pdfViewport'),frame=v.getBoundingClientRect(),bookPosition=currentBookPosition();
  const visible=r=>r.width>0&&r.height>0&&r.right>frame.left+1&&r.left<frame.right-1&&r.bottom>frame.top&&r.top<frame.bottom;
  const candidates=[];
  for(const section of $$('.pdf-reflow-page:not([data-book-outside])', $('#pdfReflowContent'))){
    for(const element of section.querySelectorAll('.pdf-reflow-paragraph,.pdf-reading-figure')){
      if(element.matches('.pdf-reflow-paragraph')&&element.closest('figure'))continue;
      const rect=[...element.getClientRects()].filter(visible).sort((a,b)=>a.top-b.top||a.left-b.left)[0];
      if(rect)candidates.push({element,rect,page:Number(section.dataset.page)});
    }
  }
  candidates.sort((a,b)=>a.rect.top-b.rect.top||a.rect.left-b.rect.left);
  for(const entry of candidates){
    const {element,page}=entry;
    if(element.matches('figure')){
      const figures=[...element.closest('.pdf-reflow-page').querySelectorAll('.pdf-reading-figure')];
      return normalizeAnchor({page,kind:'source',paragraph:figures.indexOf(element),fraction:0,bookPosition},pdfDocument.numPages);
    }
    const nodes=paragraphTextNodes(element),text=nodes.map(n=>n.textContent).join('');
    if(!text.length)continue;
    let lo=0,hi=text.length-1;
    while(lo<hi){const mid=Math.floor((lo+hi)/2),r=textRangeAt(nodes,mid)?.getBoundingClientRect();if(r&&r.right<=frame.left+1)lo=mid+1;else hi=mid;}
    const rect=textRangeAt(nodes,lo)?.getBoundingClientRect();
    if(rect&&visible(rect))return normalizeAnchor({page,kind:'text',paragraph:Number(element.dataset.paragraphIndex),offset:lo,quote:text.slice(lo,lo+64),fraction:0,inset:0,bookPosition},pdfDocument.numPages);
  }
  return normalizeAnchor({page:currentPage,kind:'source',fraction:0,bookPosition},pdfDocument.numPages);
}
async function prepareBookWindow(page){
  if(!wantsBook()||!pdfDocument||!textBlocks.length)return false;
  const {start,end}=bookWindow(page,pdfDocument.numPages);
  if(bookActive()&&bookState.start===start&&bookState.end===end){if(bookState.promise)await bookState.promise;return bookActive()&&bookState.start===start;}
  const doc=pdfDocument,token=bookState.token+1,v=$('#pdfViewport');
  bookState={start,end,token,promise:null};
  reflowObserver?.disconnect();reflowObserver=null;
  reflowLazyObserver?.disconnect();reflowLazyObserver=null;
  v.classList.add('pdf-book-active');v.setAttribute('aria-busy','true');v.scrollLeft=0;v.scrollTop=0;
  for(const section of $$('.pdf-reflow-page', $('#pdfReflowContent'))){
    const outside=Number(section.dataset.page)<start||Number(section.dataset.page)>end;
    if(outside)section.dataset.bookOutside='true';else delete section.dataset.bookOutside;
  }
  measureBookLayout();
  const work=(async()=>{
    for(let n=start;n<=end;n++){
      if(doc!==pdfDocument||bookState.token!==token||!wantsBook())return false;
      await ensureReflowPage(n);
    }
    if(doc!==pdfDocument||bookState.token!==token||!wantsBook())return false;
    if(document.fonts?.ready)await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,2000))]);
    if(bookState.token!==token||doc!==pdfDocument)return false;
    measureBookLayout();
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if(bookState.token!==token||doc!==pdfDocument)return false;
    alignBookExtent();
    return true;
  })();
  bookState.promise=work;
  try{return await work;}finally{if(bookState.token===token){bookState.promise=null;v.removeAttribute('aria-busy');}}
}
async function restoreBookAnchor(anchor,token=navigationGeneration){
  const doc=pdfDocument;
  if(!await prepareBookWindow(anchor.page)||doc!==pdfDocument||token!==navigationGeneration||!wantsBook()||anchor.page<bookState.start||anchor.page>bookState.end)return false;
  const v=$('#pdfViewport');
  alignBookExtent();
  const savedColumn=restoreBookColumn(anchor.bookPosition,currentBookPosition(),v.clientWidth,Math.max(0,v.scrollWidth-v.clientWidth));
  if(savedColumn!==null){v.scrollTo({left:savedColumn,top:0,behavior:'instant'});updateCurrentPage(anchor.page,false);return true;}
  const section=$('.pdf-reflow-page[data-page="'+anchor.page+'"]', $('#pdfReflowContent'));
  if(!section)return;
  let rect=null;
  if(anchor.kind==='text'){
    let para=section.querySelector('.pdf-reflow-paragraph[data-paragraph-index="'+anchor.paragraph+'"]');
    if(anchor.quote&&(!para||!para.textContent.includes(anchor.quote))){
      const matches=[...section.querySelectorAll('.pdf-reflow-paragraph')].filter(p=>p.textContent.includes(anchor.quote));
      if(matches.length===1)para=matches[0];
    }
    if(para){const nodes=paragraphTextNodes(para),text=nodes.map(n=>n.textContent).join('');rect=textRangeAt(nodes,resolveTextOffset(text,anchor))?.getBoundingClientRect();}
  }
  if(!rect){
    const element=anchor.kind==='source'&&anchor.paragraph!==null?section.querySelectorAll('.pdf-reading-figure')[anchor.paragraph]:null;
    const target=element||reflowPageAnchor(section)||section;
    rect=target.getClientRects()[0]||target.getBoundingClientRect();
  }
  bookScrollTo(rect);updateCurrentPage(anchor.page,false);return true;
}
function scheduleLayoutRestore(anchor){
  if(!anchor||!pdfDocument)return;
  layoutAnchor=anchor;
  clearTimeout(layoutTimer);
  layoutTimer=setTimeout(()=>{const target=layoutAnchor;layoutAnchor=null;if(!pdfDocument)return;
    if(bookActive()&&!wantsBook()){clearBookLayout();observeReflowPages();}
    void restoreReadingAnchor(target).catch(()=>notify('Reading position could not be restored exactly.'));
  },120);
}
function setReaderImmersive(active){
  const anchor=pdfDocument&&!bookState.promise?captureReadingAnchor():null;
  document.body.classList.toggle('reader-immersive',Boolean(active));
  $('#readerExitImmersive').hidden=!active;
  $('#pdfViewport').focus({preventScroll:true});
  if(bookActive())measureBookLayout();
  scheduleLayoutRestore(anchor);
}
function captureReadingAnchor(){
  if(!pdfDocument)return null;
  if(bookActive())return captureBookAnchor();
  const viewport=$('#pdfViewport'),v=viewport.getBoundingClientRect();
  const fallback={page:currentPage,kind:'source',fraction:0};
  if(!v.height||viewport.hidden)return normalizeAnchor(fallback,pdfDocument.numPages);
  const lineY=v.top+Math.min(18,v.height*.08);
  if(readingReflow()){
    const visibleFigure=document.elementFromPoint(v.left+v.width*.5,lineY)?.closest('.pdf-reading-figure');
    if(visibleFigure){const section=visibleFigure.closest('.pdf-reflow-page'),r=visibleFigure.getBoundingClientRect();const figures=[...section.querySelectorAll('.pdf-reading-figure')];return normalizeAnchor({page:Number(section.dataset.page),kind:'source',paragraph:figures.indexOf(visibleFigure),fraction:Math.max(0,Math.min(1,(lineY-r.top)/Math.max(1,r.height)))},pdfDocument.numPages);}
    // Sample the viewport and adjacent source sections. Source page counters are
    // not assumed to be exact when a paragraph spans many screen heights.
    const candidates=new Set();
    for(const delta of [0,18,45,90,150,250]){
      if(lineY+delta>=v.bottom)break;
      for(const fraction of [.3,.5,.7]){
        const hit=document.elementFromPoint(v.left+v.width*fraction,lineY+delta);
        const para=hit?.closest('.pdf-reflow-paragraph');if(para)candidates.add(para);
        const section=hit?.closest('.pdf-reflow-page');if(section)for(const p of section.querySelectorAll('.pdf-reflow-paragraph'))candidates.add(p);
      }
    }
    for(let n=Math.max(1,currentPage-2);n<=Math.min(pdfDocument.numPages,currentPage+2);n++){
      const section=$('#pdfReflowContent .pdf-reflow-page[data-page="'+n+'"]');
      if(section)for(const p of section.querySelectorAll('.pdf-reflow-paragraph'))candidates.add(p);
    }
    const visible=[...candidates].map(el=>({el,rect:el.getBoundingClientRect()})).filter(x=>x.rect.bottom>lineY&&x.rect.top<v.bottom).sort((a,b)=>Math.max(a.rect.top,lineY)-Math.max(b.rect.top,lineY));
    const entry=visible[0];
    if(entry){
      const nodes=paragraphTextNodes(entry.el),text=nodes.map(n=>n.textContent).join('');
      if(text.length){
        let lo=0,hi=text.length-1;
        while(lo<hi){const mid=Math.floor((lo+hi)/2),rect=textRangeAt(nodes,mid)?.getBoundingClientRect();if(rect&&rect.bottom<=lineY)lo=mid+1;else hi=mid;}
        const rect=textRangeAt(nodes,lo)?.getBoundingClientRect();
        return normalizeAnchor({page:Number(entry.el.dataset.page),kind:'text',paragraph:Number(entry.el.dataset.paragraphIndex),offset:lo,quote:text.slice(lo,lo+64),fraction:Math.max(0,(lineY-entry.rect.top)/Math.max(1,entry.rect.height)),inset:rect?rect.top-v.top:0},pdfDocument.numPages);
      }
    }
    const source=$('#pdfReflowContent .pdf-reflow-page[data-page="'+currentPage+'"] .pdf-reading-figure');
    if(source){const r=source.getBoundingClientRect();fallback.fraction=Math.max(0,Math.min(1,(lineY-r.top)/Math.max(1,r.height)));}
  }else{
    const frame=$('#pdfPages .pdf-page-frame[data-page="'+currentPage+'"]');
    if(frame){const r=frame.getBoundingClientRect();fallback.fraction=Math.max(0,Math.min(1,(lineY-r.top)/Math.max(1,r.height)));}
  }
  return normalizeAnchor(fallback,pdfDocument.numPages);
}
async function restoreReadingAnchor(raw){
  const anchor=normalizeAnchor(raw,pdfDocument?.numPages||0);
  if(!anchor||!pdfDocument)return;
  const doc=pdfDocument,token=++navigationGeneration;
  restoringAnchor=true;
  let completed=false;
  try{
    if(wantsBook()){completed=await restoreBookAnchor(anchor,token)===true;return;}
    if(readingReflow()){await ensureReflowPage(anchor.page);if(doc!==pdfDocument||token!==navigationGeneration)return;}
    goToPage(anchor.page,false);
    if(!readingReflow()&&viewMode!=='technical')await renderPage(anchor.page);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(doc!==pdfDocument||token!==navigationGeneration)return;
    const viewport=$('#pdfViewport'),v=viewport.getBoundingClientRect();
    let element=null,rect=null;
    if(readingReflow()){
      const section=$('#pdfReflowContent .pdf-reflow-page[data-page="'+anchor.page+'"]');
      if(anchor.kind==='text'&&section){
        element=section.querySelector('.pdf-reflow-paragraph[data-paragraph-index="'+anchor.paragraph+'"]');
        // Cache upgrades may shift paragraph indices. Prefer a unique quote match.
        if(anchor.quote&&(!element||!element.textContent.includes(anchor.quote))){
          const matches=[...section.querySelectorAll('.pdf-reflow-paragraph')].filter(p=>p.textContent.includes(anchor.quote));
          if(matches.length===1)element=matches[0];
        }
        if(element){const nodes=paragraphTextNodes(element),text=nodes.map(n=>n.textContent).join('');rect=textRangeAt(nodes,resolveTextOffset(text,anchor))?.getBoundingClientRect();}
      }
      if(!element)element=section?.querySelectorAll('.pdf-reading-figure')[anchor.kind==='source'&&anchor.paragraph!==null?anchor.paragraph:0]||reflowPageAnchor(section);
    }else element=$('#pdfPages .pdf-page-frame[data-page="'+anchor.page+'"]');
    if(element&&element.getClientRects().length){const r=element.getBoundingClientRect();const top=rect?rect.top-anchor.inset:r.top+r.height*anchor.fraction-18;viewport.scrollTop+=top-v.top;}
    updateCurrentPage(anchor.page,false);
    completed=true;
  }finally{if(token===navigationGeneration){restoringAnchor=false;if(completed){pendingResume=null;queuePositionSave();}}}
}
function resumeAfterPreparation(){
  const anchor=pendingResume;
  if(anchor&&!restoringAnchor)void restoreReadingAnchor(anchor).catch(error=>{restoringAnchor=false;console.warn('Saved reading position could not be restored:',error);notify('Could not restore saved reading position. Use a page jump to continue.');});
}
function jumpToPage(page){
  if(!pdfDocument||!Number.isFinite(page))return;
  clearTimeout(layoutTimer);layoutAnchor=null;
  const from=captureReadingAnchor();
  const target={page:Math.round(clamp(page,1,pdfDocument.numPages)),kind:'source'};
  jumpHistory=recordJump(jumpHistory,from,target,pdfDocument.numPages);
  pendingResume=null;navigationGeneration++;restoringAnchor=false;
  goToPage(target.page,false);queuePositionSave();
}
function moveReadingHistory(direction){
  if(!pdfDocument)return;
  const result=traverseJump(jumpHistory,captureReadingAnchor(),direction,pdfDocument.numPages);
  if(!result.target)return;
  jumpHistory=result.history;closePdfPanel();void restoreReadingAnchor(result.target).catch(()=>notify('Could not restore this reading position. Use the original page field to jump back.'));
}
function visibleReadingBoxes(viewport){
  const frame=viewport.getBoundingClientRect(),host=$('#pdfReflowContent'),sections=new Set();
  for(let n=Math.max(1,currentPage-3);n<=Math.min(pdfDocument.numPages,currentPage+3);n++){
    const section=host.querySelector('.pdf-reflow-page[data-page="'+n+'"]');if(section)sections.add(section);
  }
  // Sampling also covers long source pages whose first paragraph is offscreen.
  for(const y of [.04,.25,.5,.75,.96])for(const x of [.3,.5,.7]){
    const hit=document.elementFromPoint(frame.left+frame.width*x,frame.top+frame.height*y);
    const section=hit?.closest('.pdf-reflow-page');if(section&&host.contains(section))sections.add(section);
  }
  const boxes=[],origin=viewport.scrollTop-frame.top-viewport.clientTop;
  const near=r=>r.height>0&&r.bottom>=frame.top-frame.height*1.2&&r.top<=frame.bottom+frame.height*1.2;
  for(const section of sections){
    for(const figure of section.querySelectorAll('.pdf-reading-figure,.pdf-inline-original-wrap')){
      const r=figure.getBoundingClientRect();if(near(r))boxes.push({top:r.top+origin,bottom:r.bottom+origin,kind:'figure'});
    }
    for(const para of section.querySelectorAll('.pdf-reflow-paragraph')){
      if(para.closest('figure')||!near(para.getBoundingClientRect()))continue;
      // Each Range rectangle corresponds to actual text layout; exclude navigation
      // buttons and preserve annotation spans without measuring each character.
      for(const node of paragraphTextNodes(para)){
        if(!node.length||!node.textContent.trim())continue;
        const range=document.createRange();range.selectNodeContents(node);
        for(const rect of range.getClientRects())if(near(rect))boxes.push({top:rect.top+origin,bottom:rect.bottom+origin,kind:'line'});
      }
    }
  }
  return boxes;
}
function turnReadingScreen(direction){
  if(!pdfDocument)return;
  if(wantsBook()){void turnBookPage(direction).catch(()=>notify('Book page could not be prepared.'));return;}
  if(!readingReflow()||!pdfSettings.pageTurns){jumpToPage(currentPage+direction);return;}
  const viewport=$('#pdfViewport');
  const top=lineAwareTurn(viewport.scrollTop,viewport.clientHeight,viewport.scrollHeight-viewport.clientHeight,direction,visibleReadingBoxes(viewport));
  viewport.scrollTo({top,behavior:'auto'});queuePositionSave();
}
async function turnBookPage(direction){
  if(restoringAnchor||layoutAnchor||bookState.promise||!await prepareBookWindow(currentPage))return;
  alignBookExtent();
  const v=$('#pdfViewport'),width=v.clientWidth,max=Math.max(0,v.scrollWidth-width);
  const left=bookColumn(v.scrollLeft,width,max);
  if(direction>0&&left>=max-2){
    if(bookState.end>=pdfDocument.numPages)return;
    const next=bookState.end+1;
    if(await prepareBookWindow(next)){v.scrollLeft=0;updateCurrentPage(next);}
  }else if(direction<0&&left<=2){
    if(bookState.start<=1)return;
    const previous=bookState.start-1;
    if(await prepareBookWindow(previous)){v.scrollLeft=Math.max(0,v.scrollWidth-width);updateCurrentPage(previous);}
  }else v.scrollTo({left:bookColumn(left+direction*width,width,max),top:0,behavior:'instant'});
  persistPdfState();queuePositionSave();
}
function goToPage(pageNumber, smooth = true) {
  if (!pdfDocument) return;
  const page = Math.round(clamp(pageNumber, 1, pdfDocument.numPages));
  if(wantsBook()){void restoreReadingAnchor({page,kind:'source',paragraph:null}).catch(()=>notify('Book page could not be prepared.'));return;}
  currentPage = page;
  $('#pdfPageInput').value = String(page);
  if (viewMode === 'single') setPageVisibilityForMode();
  if (viewMode === 'technical') { void renderTechnicalPage(page); }
  else if (['reflow', 'smart'].includes(viewMode)) {
    const section = $(`.pdf-reflow-page[data-page="${page}"]`);
    const target = section?.dataset.flow === 'prose' ? $('.pdf-reflow-paragraph', section) || section : section;
    if (target) {
      const viewport = $('#pdfViewport');
      const token = ++reflowJumpToken;
      const doc = pdfDocument;
      const scrollToTarget = (node, behavior) => { const offset = node.getBoundingClientRect().top - viewport.getBoundingClientRect().top; viewport.scrollTo({top:Math.max(0,viewport.scrollTop+offset-12),behavior}); };
      scrollToTarget(target, section?.dataset.rendered === 'true' && smooth ? 'smooth' : 'auto');
      if (section?.dataset.rendered !== 'true') void ensureReflowPage(page).then(()=>{if(token!==reflowJumpToken || doc!==pdfDocument || !['smart','reflow'].includes(viewMode))return; const ready=reflowPageAnchor(section);if(ready?.isConnected && Math.abs(ready.getBoundingClientRect().top-viewport.getBoundingClientRect().top)<viewport.clientHeight*2) scrollToTarget(ready,'auto');});
    }
  } else {
    const frame = $(`.pdf-page-frame[data-page="${page}"]`);
    if (frame) {
      const viewport = $('#pdfViewport');
      const offset = frame.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      viewport.scrollTo({ top: Math.max(0, viewport.scrollTop + offset - 12), behavior: smooth ? 'smooth' : 'auto' });
    }
    void renderPage(page);
  }
  updateCurrentPage(page);
}
function zoomBy(delta) {
  let current;
  if (zoomMode === 'width' || zoomMode === 'page') current = getScaleForApproxCurrentPage();
  else current = Number(zoomMode) || 1;
  const next = Math.round(clamp(current + delta, 0.35, 3.0) * 100) / 100;
  zoomMode = String(next);
  $('#pdfZoomMode').value = ['0.5', '0.75', '1', '1.25', '1.5', '2'].includes(zoomMode) ? zoomMode : '1';
  if ($('#pdfZoomMode').value !== zoomMode) {
    const option = document.createElement('option'); option.value = zoomMode; option.textContent = `${Math.round(next * 100)}%`; option.dataset.temp = 'true'; $('#pdfZoomMode').appendChild(option); $('#pdfZoomMode').value = zoomMode;
  }
  rerenderNearbyPages();
  queuePositionSave();
}
function getScaleForApproxCurrentPage() {
  const frame = $(`.pdf-page-frame[data-page="${currentPage}"]`);
  const baseW = Number(frame?.dataset.baseWidth) || 600;
  const baseH = Number(frame?.dataset.baseHeight) || 800;
  const naturalW = rotation % 180 ? baseH : baseW;
  const fitWidth = Math.max(180, $('#pdfViewport').clientWidth - 38) / naturalW;
  if (zoomMode === 'page') {
    const naturalH = rotation % 180 ? baseW : baseH;
    return Math.min(fitWidth, Math.max(220, $('#pdfViewport').clientHeight - 38) / naturalH);
  }
  return fitWidth;
}
function rerenderNearbyPages() {
  for (const page of [...renderedPageKeys.keys()]) releasePage(page);
  const frames = $$('.pdf-page-frame', $('#pdfPages'));
  frames.forEach(frame => {
    const n = Number(frame.dataset.page);
    if (n >= Math.max(1, currentPage - 2) && n <= Math.min(pdfDocument?.numPages || currentPage, currentPage + 3) && !frame.hidden) void renderPage(n);
  });
  queuePositionSave();
}
function rotatePages() {
  rotation = (rotation + 90) % 360;
  if (pdfDocument) {
    const first = $(`.pdf-page-frame[data-page="${currentPage}"]`);
    if (first) {
      const baseW = Number(first.dataset.baseWidth || 600), baseH = Number(first.dataset.baseHeight || 800);
      $$('.pdf-page-frame', $('#pdfPages')).forEach(frame => {
        frame.style.aspectRatio = rotation % 180 ? `${baseH} / ${baseW}` : `${baseW} / ${baseH}`;
        frame.dataset.rendering = 'false';
      });
    }
    rerenderNearbyPages();
  }
  if (viewMode === 'technical') void renderTechnicalPage(currentPage);
  queuePositionSave();
}
function updateViewMode(nextMode) {
  if(bookActive())clearBookLayout();
  viewMode = ['scroll', 'single', 'reflow', 'smart', 'technical'].includes(nextMode) ? nextMode : 'scroll';
  $('#pdfViewMode').value = viewMode;
  updateReadingControls();
  const technical = viewMode === 'technical';
  $('#pdfTechnicalLayout').hidden = !technical;
  $('#pdfViewport').classList.toggle('pdf-technical-active', technical);
  if (technical) {
    clearPageObservers();
    extractionGeneration++;
    $('#pdfPages').hidden = true;
    $('#pdfReflowContent').hidden = true;
    $('#pdfTechnicalLayout').hidden = false;
    void renderTechnicalPage(currentPage);
  } else if (['reflow', 'smart'].includes(viewMode)) {
    clearPageObservers();
    extractionGeneration++;
    $('#pdfPages').hidden = true;
    $('#pdfTechnicalLayout').hidden = true;
    $('#pdfReflowContent').hidden = false;
    if (!textBlocks.length) {
      reflowPromise = buildReflowText().catch(error => {
        $('#pdfReflowContent').innerHTML = `<div class="pdf-reflow-notice"><strong>Reading view could not be prepared.</strong><p>${escapeHtml(error?.message || 'The PDF text could not be extracted.')}</p><button type="button" class="pdf-primary-button" data-pdf-view="scroll">Return to original layout</button></div>`;
      });
    } else { const resumePage=currentPage; renderReflowBlocks(); observeReflowPages(); if(pendingResume)resumeAfterPreparation();else goToPage(resumePage,false); }
  } else {
    extractionGeneration++;
    $('#pdfTechnicalLayout').hidden = true;
    $('#pdfReflowContent').hidden = true;
    $('#pdfPages').hidden = false;
    $('#pdfViewport').classList.remove('pdf-technical-active');
    if(!pageObserver)attachPageObserver();
    setPageVisibilityForMode();
    if(pendingResume)resumeAfterPreparation();
    refreshNearbyPages();
  }
  queuePositionSave();
}

async function renderTechnicalPage(pageNumber) {
  if (!pdfDocument || !currentRecord || viewMode !== 'technical') return;
  const pageNo = Math.round(clamp(pageNumber, 1, pdfDocument.numPages));
  const token = ++technicalRenderToken;
  const pdfAtStart = pdfDocument;
  const recordId = currentRecord.id;
  const layout = $('#pdfTechnicalLayout');
  const canvas = $('#pdfTechnicalCanvas');
  const context = canvas?.getContext('2d', { alpha: false });
  if (!layout || !canvas || !context) return;
  $('#pdfTechnicalPageLabel').textContent = `Page ${pageNo} of ${pdfAtStart.numPages}`;
  $('#pdfTechnicalBlocks').innerHTML = '<p class="pdf-technical-pending">Analyzing page structure…</p>';
  $('#pdfTechnicalConfidence').textContent = 'Analyzing…';
  $('#pdfTechnicalWarning').hidden = true;
  $('#pdfTechnicalTryText').hidden = true;
  $('#pdfTechnicalFallbackBanner').hidden = true;
  layout.classList.remove('is-fallback');
  try {
    const page = await pdfAtStart.getPage(pageNo);
    if (token !== technicalRenderToken || pdfAtStart !== pdfDocument || recordId !== currentRecord?.id) return;
    const base = page.getViewport({ scale: 1, rotation });
    const sourcePane = $('#pdfTechnicalSourceScroll');
    const maxWidth = Math.max(260, (sourcePane?.clientWidth || 620) - 28);
    let scale = Math.min(1.5, maxWidth / Math.max(1, base.width));
    if (zoomMode !== 'width' && zoomMode !== 'page') scale = Math.min(2, Number(zoomMode) || scale);
    if (zoomMode === 'page') scale = Math.min(scale, Math.max(180, (sourcePane?.clientHeight || 700) - 24) / Math.max(1, base.height));
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    let viewport = page.getViewport({ scale: scale * dpr, rotation });
    if (viewport.width * viewport.height > MAX_CANVAS_PIXELS) {
      const downscale = Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height));
      viewport = page.getViewport({ scale: scale * dpr * downscale, rotation });
    }
    canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
    const cssScale = 1 / dpr;
    canvas.style.width = `${Math.floor(viewport.width * cssScale)}px`;
    canvas.style.height = `${Math.floor(viewport.height * cssScale)}px`;
    await page.render({ canvasContext: context, viewport, background: 'rgb(255,255,255)' }).promise;
    if (token !== technicalRenderToken || pdfAtStart !== pdfDocument || recordId !== currentRecord?.id) return;
    const block = await extractPageText(pageNo);
    if (token !== technicalRenderToken || pdfAtStart !== pdfDocument || recordId !== currentRecord?.id) return;
    const analysis = window.FolioTechnicalPDF?.analyze?.(block) || { percent: block?.text ? 70 : 0, tier: block?.text ? 'medium' : 'low', fallback: !block?.text, reasons: [block?.reason || 'Text reconstruction could not be scored.'] };
    $('#pdfTechnicalConfidence').textContent = `${analysis.percent}% confidence`;
    $('#pdfTechnicalConfidence').className = `pdf-confidence is-${analysis.tier}`;
    const forceText = technicalForcePages.has(pageNo);
    const fallback = Boolean(analysis.fallback && !forceText);
    layout.classList.toggle('is-fallback', fallback);
    $('#pdfTechnicalTryText').hidden = !fallback || !block?.text;
    $('#pdfTechnicalFallbackBanner').hidden = !fallback;
    $('#pdfTechnicalFallbackMessage').textContent = `Original page shown: ${analysis.percent}% reconstruction confidence. ${analysis.reasons?.join(' ') || 'Extracted layout may be incomplete.'}`;
    $('#pdfTechnicalFallbackTryText').hidden = !fallback || !block?.text;
    if (fallback) {
      $('#pdfTechnicalWarning').hidden = false;
      $('#pdfTechnicalWarning').textContent = `Folio is showing the original page because reconstruction confidence is low. ${analysis.reasons?.join(' ') || 'Verify complex content against the source.'}`;
      $('#pdfTechnicalBlocks').replaceChildren();
      const safe = document.createElement('p'); safe.className = 'pdf-technical-fallback-copy'; safe.textContent = 'The original page remains the source of truth. Use “Try reconstructed text anyway” only if you are comfortable checking its order yourself.'; $('#pdfTechnicalBlocks').appendChild(safe);
    } else {
      $('#pdfTechnicalWarning').hidden = !analysis.reasons?.length || analysis.tier === 'high';
      $('#pdfTechnicalWarning').textContent = analysis.reasons?.join(' ') || 'Text appears readable.';
      if (window.FolioTechnicalPDF?.render) window.FolioTechnicalPDF.render(block, $('#pdfTechnicalBlocks'));
      else { $('#pdfTechnicalBlocks').textContent = block?.text || 'No selectable text found.'; }
    }
  } catch (error) {
    if (token !== technicalRenderToken) return;
    layout.classList.add('is-fallback');
    $('#pdfTechnicalConfidence').textContent = 'Original page';
    $('#pdfTechnicalConfidence').className = 'pdf-confidence is-low';
    $('#pdfTechnicalWarning').hidden = false;
    $('#pdfTechnicalWarning').textContent = `Could not reconstruct this page: ${error?.message || 'unknown extraction error'}. The original remains available.`;
    $('#pdfTechnicalFallbackBanner').hidden = false;
    $('#pdfTechnicalFallbackMessage').textContent = `Showing the original page because text reconstruction failed. ${error?.message || ''}`;
    $('#pdfTechnicalFallbackTryText').hidden = true;
    $('#pdfTechnicalBlocks').replaceChildren();
  }
}
function median(values) {
  if (!values.length) return 12;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.floor(ordered.length / 2)];
}
function normalizeRunningCandidate(value) {
  return String(value || '').toLocaleLowerCase().replace(/\d+/g, '#').replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}#' -]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
}
// Normalize spacing conservatively; never rewrite words or remove punctuation.
function normalizeReflowProse(text) {
  return String(text || '').replace(/[ \t\u00a0]+/g, ' ')
    .replace(/(\p{L})[ \t]+([,.;:!?])/gu, '$1$2')
    .replace(/(\p{L})[ \t]+([’'])(?=\p{L})/gu, '$1$2')
    .replace(/(\p{L}[’'])[ \t]+(?=(?:s|t|re|ve|ll|d|m)\b)/gu, '$1')
    .replace(/([(\u201c])[ \t]+/g, '$1')
    .replace(/[ \t]+([)\u201d])/g, '$1').trim();
}
function extractParagraphs(textContent, pageWidth = 612, pageHeight = 792, improved = false) {
  const items = (textContent.items || []).filter(item => item && typeof item.str === 'string' && item.str.trim()).map(item => {
    const transform = item.transform || [];
    const x = Number(transform[4]) || 0;
    const y = Number(transform[5]) || 0;
    const fontSize = Math.max(5, Math.abs(Number(transform[3]) || Number(item.height) || 10));
    return { text: item.str.trim(), x, y, right: x + (Number(item.width) || 0), fontSize, leadingSpace: /^\s/u.test(item.str), trailingSpace: /\s$/u.test(item.str) };
  });
  if (!items.length) return { paragraphs: [], paragraphKinds: [], layout: 'image', complex: true, reason: 'No selectable text was found.' };
  // PDF.js item order may follow the content stream, so rebuild visual lines first.
  items.sort((a, b) => Math.abs(a.y - b.y) < 2 ? a.x - b.x : b.y - a.y);
  const lines = [];
  for (const item of items) {
    const previous = lines[lines.length - 1];
    if (previous && Math.abs(previous.y - item.y) < Math.max(2, Math.min(previous.fontSize, item.fontSize) * 0.28)) {
      const gap = item.x - previous.right;
      // PDF.js often emits each column as separate text items on the same baseline.
      // Do not concatenate across a wide horizontal gutter: doing so destroys the
      // very geometry needed to recover multi-column reading order.
      const columnLikeGap = gap > Math.max(Math.max(previous.fontSize, item.fontSize) * 2.8, pageWidth * 0.035);
      if (columnLikeGap) {
        lines.push({ ...item });
        continue;
      }
      const separator = (gap > Math.max(1.5, item.fontSize * (improved ? 0.08 : 0.12)) || (improved && (previous.trailingSpace || item.leadingSpace))) && previous.text && !/[\s\-‐‑]$/.test(previous.text) && !/^[,.;:!?)]/.test(item.text) ? ' ' : '';
      previous.text += `${separator}${item.text}`;
      previous.trailingSpace = item.trailingSpace;
      previous.right = Math.max(previous.right, item.right);
      previous.fontSize = Math.max(previous.fontSize, item.fontSize);
      previous.x = Math.min(previous.x, item.x);
    } else lines.push({ ...item });
  }
  lines.sort((a, b) => Math.abs(a.y - b.y) < 2 ? a.x - b.x : b.y - a.y);
  const usableWidth = Math.max(pageWidth, ...lines.map(line => line.right));
  const typicalFont = median(lines.map(line => line.fontSize));
  const isHeading = line => line.fontSize >= typicalFont * 1.2 && line.text.trim().length < 105 && !/[.!?]$/.test(line.text.trim());
  const leftColumn = lines.filter(line => line.x < usableWidth * 0.43);
  const rightColumn = lines.filter(line => line.x > usableWidth * 0.52 && line.x < usableWidth * 0.9);
  const hasColumns = lines.length >= 10 && leftColumn.length >= 5 && rightColumn.length >= 5 && Math.abs(median(leftColumn.map(x => x.x)) - median(rightColumn.map(x => x.x))) > usableWidth * 0.25;
  const shortLineRatio = lines.length ? lines.filter(line => line.text.length < 32).length / lines.length : 0;
  const likelyTable = !hasColumns && lines.length >= 8 && shortLineRatio > 0.62 && new Set(lines.map(line => Math.round(line.x / 8))).size >= 3;
  let orderedLines = lines;
  let layout = 'prose';
  let reason = '';
  if (hasColumns) {
    layout = 'columns'; reason = 'This page appears to use multiple columns.';
    const leftStart = median(leftColumn.map(line => line.x));
    const rightStart = median(rightColumn.map(line => line.x));
    const columnCut = (leftStart + rightStart) / 2;
    // Wide lines and prominent headings can span both columns. Keep these at their
    // vertical position and read the column segment above/below them in column order.
    const isSpanningLine = line => {
      const width = Math.max(0, line.right - line.x);
      return (line.x < usableWidth * 0.44 && line.right > usableWidth * 0.72) ||
        (isHeading(line) && width > usableWidth * 0.28);
    };
    const spanning = lines.filter(isSpanningLine).sort((a, b) => b.y - a.y);
    const spanningSet = new Set(spanning);
    const regular = lines.filter(line => !spanningSet.has(line));
    const sortColumnSegment = segment => {
      const left = segment.filter(line => line.x < columnCut).sort((a, b) => b.y - a.y);
      const right = segment.filter(line => line.x >= columnCut).sort((a, b) => b.y - a.y);
      return [...left, ...right];
    };
    orderedLines = [];
    let upperBound = Infinity;
    for (const spanLine of spanning) {
      const segment = regular.filter(line => line.y < upperBound && line.y > spanLine.y);
      orderedLines.push(...sortColumnSegment(segment), spanLine);
      upperBound = spanLine.y;
    }
    orderedLines.push(...sortColumnSegment(regular.filter(line => line.y <= upperBound)));
    // Fallback to ordinary column grouping when the heuristic found no spanning rows.
    if (!orderedLines.length) orderedLines = [...leftColumn, ...lines.filter(line => line.x >= usableWidth * 0.43 && line.x <= usableWidth * 0.52), ...rightColumn]
      .sort((a, b) => {
        const aCol = a.x < usableWidth * 0.43 ? 0 : (a.x > usableWidth * 0.52 ? 2 : 1);
        const bCol = b.x < usableWidth * 0.43 ? 0 : (b.x > usableWidth * 0.52 ? 2 : 1);
        return aCol - bCol || b.y - a.y;
      });
  } else if (likelyTable) { layout = 'table'; reason = 'This page may contain aligned table-like content.'; }
  const gaps = [];
  for (let i = 1; i < orderedLines.length; i++) gaps.push(Math.abs(orderedLines[i - 1].y - orderedLines[i].y));
  const normalGap = median(gaps.filter(value => value > 0.2 && value < 80));
  const paragraphs = [];
  const paragraphKinds = [];
  const paragraphBounds = [];
  const bodyLeft = median(lines.filter(line => line.fontSize <= typicalFont * 1.15).map(line=>line.x));
  let paragraphTop = orderedLines[0].y;
  let current = orderedLines[0].text.trim();
  let currentStartX = orderedLines[0].x;
  let currentKind = isHeading(orderedLines[0]) ? 'heading' : 'paragraph';
  for (let i = 1; i < orderedLines.length; i++) {
    const previous = orderedLines[i - 1];
    const line = orderedLines[i];
    const gap = Math.abs(previous.y - line.y);
    const lineBreak = hasColumns && Math.abs(previous.x - line.x) > usableWidth * 0.25;
    const gapBreak = gap > Math.max(normalGap * 1.8, Math.max(previous.fontSize, line.fontSize) * 1.4);
    const indentBreak = improved && layout === 'prose' ? line.x > bodyLeft + Math.max(10,line.fontSize * .8) && previous.x <= bodyLeft + Math.max(5,line.fontSize * .45) : line.x - currentStartX > Math.max(14, line.fontSize * 1.1) && /[.!?…:;]["')\]]?$/.test(previous.text.trim());
    const headingBreak = (isHeading(line) && line.fontSize > previous.fontSize * 1.08) || isHeading(previous);
    if (lineBreak || gapBreak || indentBreak || headingBreak) {
      if (current.trim()) { paragraphs.push(current.trim()); paragraphKinds.push(currentKind); paragraphBounds.push({top:paragraphTop,bottom:previous.y}); }
      paragraphTop = line.y;
      current = line.text.trim();
      currentStartX = line.x;
      currentKind = isHeading(line) ? 'heading' : 'paragraph';
    } else current += `${/[\-‐‑]$/.test(current) ? '' : ' '}${line.text.trim()}`;
  }
  if (current.trim()) { paragraphs.push(current.trim()); paragraphKinds.push(currentKind); paragraphBounds.push({top:paragraphTop,bottom:orderedLines[orderedLines.length-1].y}); }
  const cleanParagraphs = paragraphs.filter(Boolean);
  const cleanKinds = paragraphKinds.slice(0, cleanParagraphs.length);
  const topText = cleanParagraphs[0] || '';
  const bottomText = cleanParagraphs[cleanParagraphs.length - 1] || '';
  const headerCandidate = !hasColumns && !likelyTable && orderedLines[0].y >= pageHeight * 0.88 && topText.length > 2 && topText.length < 80 ? normalizeRunningCandidate(topText) : '';
  const lastLine = orderedLines[orderedLines.length - 1];
  const footerCandidate = !hasColumns && !likelyTable && lastLine.y <= pageHeight * 0.12 && bottomText.length > 2 && bottomText.length < 80 ? normalizeRunningCandidate(bottomText) : '';
  return { paragraphs: cleanParagraphs, paragraphKinds: cleanKinds, paragraphBounds, layout, complex: hasColumns || likelyTable, reason, headerCandidate, footerCandidate };
}
// PDF.js image paint operators provide original image placement. Crop the rendered
// source instead of reconstructing pixels or guessing chart labels.
async function findPageVisuals(page, viewport) {
  const pdfjs = await loadPdfJs();
  const ops = pdfjs.OPS;
  if (!ops) return {regions:[],vectorPaints:0,unsupportedArtwork:true};
  const list = await page.getOperatorList();
  const stack = [];
  let matrix = [1,0,0,1,0,0];
  const multiply = (a,b) => [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
  const found = [];
  let vectorPaints = 0, unsupportedArtwork = false;
  const vectorPaths = [];
  const boxFor = (rect, transform) => {
    const corners=[[rect[0],rect[1]],[rect[2],rect[1]],[rect[0],rect[3]],[rect[2],rect[3]]].map(([x,y])=>viewport.convertToViewportPoint(transform[0]*x+transform[2]*y+transform[4],transform[1]*x+transform[3]*y+transform[5]));
    const x=Math.max(0,Math.min(...corners.map(p=>p[0]))),y=Math.max(0,Math.min(...corners.map(p=>p[1])));
    return {x,y,w:Math.min(viewport.width,Math.max(...corners.map(p=>p[0])))-x,h:Math.min(viewport.height,Math.max(...corners.map(p=>p[1])))-y};
  };
  for (let i=0;i<list.fnArray.length;i++) {
    const op=list.fnArray[i], args=list.argsArray[i] || [];
    const paintOps=[ops.stroke,ops.fill,ops.eoFill,ops.fillStroke,ops.eoFillStroke,ops.closeStroke,ops.closeFillStroke,ops.closeEOFillStroke].filter(Number.isFinite);
    if (paintOps.includes(op)||op===ops.shadingFill||op===ops.constructPath) vectorPaints++;
    if (op===ops.constructPath && paintOps.includes(args[0]) && args[2]?.length===4 && Array.from(args[2]).every(Number.isFinite)) {
      if(vectorPaths.length<601) vectorPaths.push(boxFor(args[2],matrix)); else unsupportedArtwork=true;
    }
    if ([ops.shadingFill,ops.paintImageXObjectRepeat,ops.paintInlineImageXObjectGroup,ops.paintImageMaskXObject,ops.paintImageMaskXObjectGroup,ops.paintImageMaskXObjectRepeat].filter(Number.isFinite).includes(op)) unsupportedArtwork=true;
    if (op === ops.save) stack.push(matrix.slice());
    else if (op === ops.restore) matrix=stack.pop() || [1,0,0,1,0,0];
    else if (op === ops.transform && args.length===6) matrix=multiply(matrix,args);
    else if (op === ops.paintFormXObjectBegin) { stack.push(matrix.slice()); if(args[0]?.length===6) matrix=multiply(matrix,args[0]); }
    else if (op === ops.paintFormXObjectEnd) matrix=stack.pop() || [1,0,0,1,0,0];
    else if (op === ops.paintImageXObject || op === ops.paintInlineImageXObject) {
      const corners=[[0,0],[1,0],[0,1],[1,1]].map(([x,y])=>viewport.convertToViewportPoint(matrix[0]*x+matrix[2]*y+matrix[4],matrix[1]*x+matrix[3]*y+matrix[5]));
      const x=Math.max(0,Math.min(...corners.map(c=>c[0]))), y=Math.max(0,Math.min(...corners.map(c=>c[1])));
      const w=Math.min(viewport.width,Math.max(...corners.map(c=>c[0])))-x, h=Math.min(viewport.height,Math.max(...corners.map(c=>c[1])))-y;
      if(w<=0||h<=0)continue;
      if(w < 22 || h < 18 || w*h < viewport.width*viewport.height*.003){unsupportedArtwork=true;continue;}
      const region={x,y,w,h,sourceY:matrix[5]+Math.max(0,matrix[1],matrix[3],matrix[1]+matrix[3])};
      if(!found.some(r=>Math.abs(r.x-x)<3&&Math.abs(r.y-y)<3&&Math.abs(r.w-w)<3&&Math.abs(r.h-h)<3)) found.push(region);
      if(found.length>=30) {unsupportedArtwork=true;break;}
    }
  }
  const clustered=clusterVectorRegions(vectorPaths,viewport.width,viewport.height);
  for(const region of clustered.regions){
    if(!found.some(r=>r.x<region.x+region.w&&r.x+r.w>region.x&&r.y<region.y+region.h&&r.y+r.h>region.y)) found.push({...region,sourceY:viewport.height-region.y});
    else unsupportedArtwork=true;
  }
  // Do not silently discard meaningful unclassified drawings (including bar patterns).
  const unexplainedVector=vectorPaths.some(r=>r.w*r.h>viewport.width*viewport.height*.003&&!found.some(a=>r.x>=a.x-4&&r.y>=a.y-4&&r.x+r.w<=a.x+a.w+4&&r.y+r.h<=a.y+a.h+4));
  return {regions:found.sort((a,b)=>a.y-b.y),vectorPaints,unsupportedArtwork:unsupportedArtwork||clustered.uncertain||unexplainedVector||(vectorPaints>=5&&!clustered.regions.length)};
}
async function extractPageText(pageNumber) {
  const cached = textByPage.get(pageNumber);
  if (cached && !cached.pending) return cached;
  const page = await pdfDocument.getPage(pageNumber);
  const content = await page.getTextContent({ includeMarkedContent: false });
  const viewport = page.getViewport({ scale: 1 });
  const hasAnchors = (currentPdfState().annotations || []).some(item => item.page === pageNumber);
  let extracted = extractParagraphs(content, viewport.width, viewport.height, !hasAnchors);
  // Do not change paragraph indices or offsets for existing highlights.
  const structured = !hasAnchors ? buildProsePage(content, viewport.width, viewport.height) : null;
  let structuredBlocks=null;
  if (structured?.status === 'prose' && extracted.layout === 'prose' && !extracted.complex) {
    const blocks = structured.blocks;
    structuredBlocks=blocks;
    const first = blocks[0], last = blocks.at(-1);
    extracted = { ...extracted, paragraphs: blocks.map(b=>b.text), paragraphKinds: blocks.map(b=>b.kind), paragraphBounds: blocks.map(b=>({top:b.source.top,bottom:b.source.bottom,left:b.source.left,right:b.source.right,fontSize:b.source.fontSize})),
      headerCandidate: first && first.source.top >= viewport.height*.88 && first.text.length > 2 && first.text.length < 80 ? normalizeRunningCandidate(first.text) : '',
      footerCandidate: last && last.source.bottom <= viewport.height*.12 && last.text.length > 2 && last.text.length < 80 ? normalizeRunningCandidate(last.text) : '' };
  }
  let sourceRequired = !hasAnchors && (structured?.status === 'source' || structured?.status === 'legacy');
  // Keep the old character offsets for existing annotations. Existing OCR and cached
  // text are not discarded by this upgrade.
  if (!hasAnchors && !structured && extracted.layout === 'prose') extracted.paragraphs = extracted.paragraphs.map(normalizeReflowProse);
  const corruptText = /[\uFFFD\uE000-\uF8FF]/u.test(extracted.paragraphs.join('')) && (extracted.paragraphs.join('').match(/[\uFFFD\uE000-\uF8FF]/gu) || []).length >= Math.max(5, extracted.paragraphs.join('').length * .08);
  const visualInfo = await findPageVisuals(page, viewport).catch(()=>({regions:[],vectorPaints:0,unsupportedArtwork:true}));
  const plan=planIllustratedPage(extracted.paragraphs,extracted.paragraphKinds,extracted.paragraphBounds,visualInfo.regions,viewport.height);
  const visuals = plan.figures;
  const fontStyles=Object.create(null);
  // Font metadata may be unavailable for some PDFs. Access it only if resolved,
  // and keep plain text when neither the source name nor descriptor is informative.
  if(structuredBlocks){
    const names=[...new Set(content.items.map(item=>item.fontName).filter(Boolean))].slice(0,128);
    // Operator-list completion and font-object delivery are separate events.
    // Wait concurrently with a bounded deadline; unresolved fonts remain plain.
    let timeout;
    const deadline=new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),1200);});
    try{
      await Promise.all(names.map(async name=>{
        let font=null;
        try{
          if(page.commonObjs?.has(name))font=page.commonObjs.get(name);
          else if(page.commonObjs?.get)font=await Promise.race([new Promise(resolve=>page.commonObjs.get(name,resolve)),deadline]);
        }catch{}
        const inferred=inferFontStyle([name,content.styles?.[name]?.fontFamily,font?.name,font?.fontFamily,font?.systemFontInfo?.baseFontName,font?.systemFontInfo?.css,font?.fallbackName]);
        fontStyles[name]={bold:inferred.bold||font?.bold===true||font?.black===true,italic:inferred.italic||font?.italic===true};
      }));
    }finally{clearTimeout(timeout);}
  }
  const paragraphStyles=structuredBlocks?structuredBlocks.map(block=>collectStyleSpans(block,content.items,fontStyles)):[];
  if(!hasAnchors && (plan.sourceRequired || visualInfo.unsupportedArtwork)) sourceRequired=true;
  const vectorHeavy = visualInfo.vectorPaints >= 35 && !visuals.length && !hasAnchors;
  const value = { page: pageNumber, visuals, vectorHeavy, sourceRequired, sourceReason: plan.reason || structured?.reason || '', engineVersion: 9, paragraphStyles, paragraphBounds: extracted.paragraphBounds || [], corruptText, paragraphs: extracted.paragraphs, paragraphKinds: extracted.paragraphKinds || [], text: extracted.paragraphs.join('\n\n'), layout: extracted.layout, complex: extracted.complex, reason: extracted.reason || '', headerCandidate: extracted.headerCandidate || '', footerCandidate: extracted.footerCandidate || '', ocr: false, pending: false };
  textByPage.set(pageNumber, value);
  // Keep the in-memory extraction cache bounded. Complete text may be stored separately in IndexedDB.
  if (textByPage.size > 120) {
    const protectedPages = new Set([currentPage, currentPage - 1, currentPage + 1, pageNumber]);
    for (const oldPage of textByPage.keys()) {
      if (!protectedPages.has(oldPage)) { textByPage.delete(oldPage); if (textByPage.size <= 100) break; }
    }
  }
  return value;
}
function detectRepeatedRunningMatter(newBlock) {
  // Detect the same short running header/footer in multiple extracted pages, but only
  // suppress it on the newly visited page. Removing text from earlier pages while a
  // reader is scrolling can change heights above the viewport and cause scroll jumps.
  if (!newBlock || newBlock.pending || newBlock.complex || !newBlock.text) return;
  const ready = textBlocks.filter(block => block && !block.pending && block.text && !block.complex);
  if (ready.length < 3) return;
  for (const field of ['headerCandidate', 'footerCandidate']) {
    const candidate = newBlock[field];
    if (!candidate) continue;
    const count = ready.filter(block => block[field] === candidate).length;
    if (count < 3 || count / ready.length < 0.3) continue;
    const index = field === 'headerCandidate' ? 0 : newBlock.paragraphs.length - 1;
    if (newBlock.paragraphs.length < 2 || newBlock.paragraphKinds[index] === 'runningMatter') continue;
    const annotations = currentPdfState().annotations || [];
    if (annotations.some(item => item.page === newBlock.page && item.paragraphIndex === index)) continue;
    // Keep an empty slot instead of splicing so paragraph indices remain stable.
    newBlock.paragraphs[index] = '';
    newBlock.paragraphKinds[index] = 'runningMatter';
    newBlock.text = newBlock.paragraphs.filter(Boolean).join('\n\n');
    newBlock.runningMatterCleaned = true;
    textByPage.set(newBlock.page, newBlock);
  }
}
function pendingTextBlock(page) {
  return { page, paragraphs: [], paragraphKinds: [], text: '', layout: 'pending', complex: false, reason: '', ocr: false, pending: true };
}
function schedulePdfTextCache() {
  if (!currentRecord || !pdfDocument || textBlocks.length !== pdfDocument.numPages) return;
  if (textCacheWriteTimer) clearTimeout(textCacheWriteTimer);
  const id = currentRecord.id;
  const generation = openGeneration;
  textCacheWriteTimer = window.setTimeout(() => {
    textCacheWriteTimer = 0;
    if (generation !== openGeneration || currentRecord?.id !== id || !pdfDocument) return;
    // Persist partial page extraction too, so a long book can resume without reparsing
    // all pages visited before the reader was closed. Pending slots are tiny metadata.
    void cachePdfText(id, textBlocks);
  }, 750);
}
async function cacheTextBlocksIfComplete() {
  if (!currentRecord || !pdfDocument || textBlocks.length !== pdfDocument.numPages) return false;
  if (textBlocks.some(block => !block || block.pending)) { schedulePdfTextCache(); return false; }
  if (textCacheWriteTimer) { clearTimeout(textCacheWriteTimer); textCacheWriteTimer = 0; }
  return cachePdfText(currentRecord.id, textBlocks);
}
async function ensureReflowPage(pageNumber) {
  if (!pdfDocument || !currentRecord || !['reflow', 'smart'].includes(viewMode)) return null;
  const page = Math.round(clamp(pageNumber, 1, pdfDocument.numPages));
  const index = page - 1;
  const sectionSelector = `.pdf-reflow-page[data-page="${page}"]`;
  const ready = textBlocks[index];
  const section = $(sectionSelector, $('#pdfReflowContent'));
  if (ready && !ready.pending) {
    if (section && section.dataset.rendered !== 'true') renderReflowPageContent(section, ready);
    return ready;
  }
  if (reflowLoadPromises.has(page)) return reflowLoadPromises.get(page);
  const generation = openGeneration;
  const documentAtStart = pdfDocument;
  const work = (async () => {
    try {
      const value = await extractPageText(page);
      if (generation !== openGeneration || documentAtStart !== pdfDocument || !['reflow', 'smart'].includes(viewMode)) return null;
      textBlocks[index] = value;
      detectRepeatedRunningMatter(value);
      const target = $(sectionSelector, $('#pdfReflowContent'));
      if (target) renderReflowPageContent(target, value);
      await cacheTextBlocksIfComplete();
      return value;
    } catch (error) {
      if (generation === openGeneration && documentAtStart === pdfDocument) {
        const target = $(sectionSelector, $('#pdfReflowContent'));
        if (target) {
          target.replaceChildren();
          target.dataset.rendered = 'true';
          target.dataset.flow = 'block';
          target.classList.remove('pdf-reflow-page-pending');
          const message = document.createElement('div');
          message.className = 'pdf-reflow-pending pdf-reflow-error';
          message.textContent = `Could not extract page ${page}. Switch to the original layout and back to retry.`;
          target.appendChild(message);
          appendReadingFigure(target,page,null);
          if (reflowLazyObserver) { try { reflowLazyObserver.unobserve(target); } catch (_) { /* observer may have disconnected */ } }
          if (reflowObserver) observeReflowAnchor(target);
        }
      }
      return null;
    } finally { if(reflowLoadPromises.get(page)===work)reflowLoadPromises.delete(page); }
  })();
  reflowLoadPromises.set(page, work);
  return work;
}
async function buildReflowText() {
  if (!pdfDocument || !currentRecord) return;
  const generation = extractionGeneration;
  const host = $('#pdfReflowContent');
  host.innerHTML = '<div class="pdf-reflow-notice"><span class="pdf-spinner"></span><strong>Opening Smart Reading…</strong><p>Pages are analyzed as you read. Scanned or complex pages can remain in their original layout.</p><span id="pdfReflowProgress">Checking local text cache…</span></div>';
  textBlocks = [];
  try {
    const cached = await getPdfTextCache(currentRecord.id);
    if (generation !== extractionGeneration || !pdfDocument) return;
    if ([3,4,5,6,7,8,9].includes(cached?.schemaVersion) && Array.isArray(cached?.blocks) && cached.blocks.length === pdfDocument.numPages) {
      const anchoredPages = new Set((currentPdfState().annotations || []).map(a=>a.page));
      textBlocks = cached.blocks.map((block, index) => block && !block.pending && Array.isArray(block.paragraphs) && (cached.schemaVersion === 9 || block.ocr || anchoredPages.has(index+1)) ? block : pendingTextBlock(index + 1));
      textByPage = new Map(textBlocks.filter(block => !block.pending).map(block => [block.page, block]));
      renderReflowBlocks(); observeReflowPages(); if(pendingResume)resumeAfterPreparation();else goToPage(currentPage,false);
      setStatus(textBlocks.some(block => block.pending) ? 'Saved page text restored · new pages prepare as you read' : 'Reading text restored from local cache');
      return;
    }
  } catch (_) { /* Re-extract visible pages if storage is unavailable. */ }
  textBlocks = Array.from({ length: pdfDocument.numPages }, (_, index) => {
    const existing = textByPage.get(index + 1);
    return existing && !existing.pending ? existing : pendingTextBlock(index + 1);
  });
  renderReflowBlocks();
  observeReflowPages();
  if(pendingResume)resumeAfterPreparation();else goToPage(currentPage,false);
  setStatus(`Smart Reading ready · preparing page ${currentPage} first`);
}
function renderAnnotatedText(text, page, paragraphIndex, styles = []) {
  const state = currentPdfState();
  const annotations = (state.annotations || []).filter(item => item.page === page && item.paragraphIndex === paragraphIndex && Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start);
  const ranges = annotations.map(item => ({ start: clamp(item.start, 0, text.length), end: clamp(item.end, 0, text.length), id: item.id, cls: `pdf-annotation-mark pdf-mark-${item.color || 'yellow'}` }));
  if (activeSearchQuery) {
    const query = activeSearchQuery.toLocaleLowerCase();
    const lower = text.toLocaleLowerCase();
    if (query) {
      let offset = 0, found;
      while ((found = lower.indexOf(query, offset)) !== -1) { ranges.push({ start: found, end: found + query.length, cls: 'pdf-search-mark', id: '' }); offset = found + Math.max(query.length, 1); }
    }
  }
  ranges.sort((a,b) => a.start - b.start || (b.end-b.start) - (a.end-a.start));
  let cursor = 0, html = '';
  for (const range of ranges) {
    if (range.start < cursor || range.end <= range.start || range.start > text.length) continue;
    html += styledSlice(text,cursor,range.start,styles,escapeHtml);
    html += `<mark class="${range.cls}"${range.id ? ` data-annotation-id="${escapeHtml(range.id)}"` : ''}>${styledSlice(text,range.start,range.end,styles,escapeHtml)}</mark>`;
    cursor = range.end;
  }
  return html + styledSlice(text,cursor,text.length,styles,escapeHtml);
}
function shouldJoinPageBoundary(previous, next) {
  if (previous?.sourceRequired || next?.sourceRequired) return false;
  return canJoinSourceBlocks(previous,next);
}
function updateReflowBoundaryFlow(pageNumber) {
  const pages = [Number(pageNumber) - 1, Number(pageNumber), Number(pageNumber) + 1];
  for (const page of pages) {
    if (page < 1 || page > textBlocks.length) continue;
    const section = $(`.pdf-reflow-page[data-page=\"${page}\"]`, $('#pdfReflowContent'));
    if (!section || section.dataset.rendered !== 'true' || section.dataset.flow !== 'prose') continue;
    const block = textBlocks[page - 1];
    const first = $('.pdf-reflow-paragraph', section);
    const paragraphs = $$('.pdf-reflow-paragraph', section);
    const last = paragraphs[paragraphs.length - 1];
    const joinsPrevious = shouldJoinPageBoundary(textBlocks[page - 2], block);
    const joinsNext = shouldJoinPageBoundary(block, textBlocks[page]);
    if (first) first.classList.toggle('pdf-continuation-before', joinsPrevious);
    if (last) {
      last.classList.toggle('pdf-continuation-after', joinsNext);
      const marker = $('.pdf-inline-page-ref', last);
      if (marker) marker.hidden = joinsNext;
    }
  }
}
// Source previews are rendered only on demand, with a single bounded canvas.
let inlinePreviewGeneration = 0;
async function toggleInlineSource(section, pageNumber, trigger) {
  const existing = section.querySelector('.pdf-inline-original-wrap');
  const token = ++inlinePreviewGeneration;
  for (const old of $$('.pdf-inline-original-wrap')) old.remove();
  if (existing) return;
  if (!pdfDocument) return;
  const sourceDoc = pdfDocument;
  const wrapper = document.createElement('figure');
  wrapper.className = 'pdf-inline-original-wrap';
  const caption = document.createElement('figcaption');
  caption.textContent = 'Original page ' + pageNumber + ' · loading…';
  wrapper.append(caption);
  section.append(wrapper);
  try {
    const page = await sourceDoc.getPage(pageNumber);
    if (token !== inlinePreviewGeneration || sourceDoc !== pdfDocument || !wrapper.isConnected) return;
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, base.width * base.height)), 1300 / Math.max(1, base.width));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-inline-original';
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    canvas.setAttribute('aria-label', 'Original PDF page ' + pageNumber);
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    if (token !== inlinePreviewGeneration || sourceDoc !== pdfDocument || !wrapper.isConnected) return;
    caption.textContent = 'Original page ' + pageNumber + ' · figures, maps and layout';
    wrapper.prepend(canvas);
  } catch (_) { if (wrapper.isConnected) caption.textContent = 'Original preview unavailable. Choose original layout from the menu.'; }
}
// Render only near the viewport, release canvases after scrolling away.
let figureObserver;
function appendReadingFigure(section,pageNumber,region,captionText='',captionIndex=null) {
  const figure=document.createElement('figure'); figure.className='pdf-reading-figure';
  const placeholder=document.createElement('div'); placeholder.className='pdf-figure-placeholder';
  placeholder.textContent=region?'Preparing original illustration…':'Preparing original page…';
  placeholder.style.aspectRatio=region ? String(region.w/region.h) : '0.72';
  figure.append(placeholder);
  const caption=captionText?document.createElement('figcaption'):null;
  if(caption){caption.className='pdf-reflow-paragraph pdf-figure-caption';caption.dataset.page=String(pageNumber);caption.dataset.paragraphIndex=String(captionIndex);caption.innerHTML=renderAnnotatedText(captionText,pageNumber,captionIndex);figure.append(caption);}
  const open=document.createElement('button');open.type='button';open.className='pdf-figure-source';open.textContent='View original';open.setAttribute('aria-label','View original PDF page '+pageNumber);open.addEventListener('click',()=>{updateViewMode('scroll');goToPage(pageNumber,false);});figure.append(open);
  section.append(figure);
  const doc=pdfDocument;
  let token=0;
  const render=async()=>{
    if(figure.querySelector('canvas') || figure.dataset.loading==='true' || !figure.isConnected || doc!==pdfDocument) return;
    figure.dataset.loading='true'; const generation=++token;
    try{
      const page=await doc.getPage(pageNumber);
      if(generation!==token||!figure.isConnected||doc!==pdfDocument)return;
      const base=page.getViewport({scale:1});
      const area=region||{x:0,y:0,w:base.width,h:base.height};
      const scale=Math.min(2,1400/Math.max(1,area.w),Math.sqrt(MAX_CANVAS_PIXELS/Math.max(1,area.w*area.h)));
      const viewport=page.getViewport({scale});
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.ceil(area.w*scale)); canvas.height=Math.max(1,Math.ceil(area.h*scale));
      canvas.className='pdf-reading-figure-canvas'; canvas.setAttribute('aria-label',region?'Original illustration from page '+pageNumber:'Original PDF page '+pageNumber);
      await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport,transform:[1,0,0,1,-area.x*scale,-area.y*scale]}).promise;
      if(generation!==token||!figure.isConnected||doc!==pdfDocument)return;
      placeholder.style.aspectRatio=String(canvas.width/canvas.height);
      placeholder.hidden=true; figure.insertBefore(canvas,caption||open);
      if(bookActive()&&!bookState.promise)alignBookExtent();
    }catch(_){if(figure.isConnected)placeholder.textContent='Original image unavailable — use original page view.';}
    finally{if(generation===token)figure.dataset.loading='false';}
  };
  const release=()=>{token++;figure.dataset.loading='false';const canvas=figure.querySelector('canvas');if(canvas){canvas.width=0;canvas.height=0;canvas.remove();}placeholder.hidden=false;if(bookActive()&&!bookState.promise)alignBookExtent();};
  figure._folioRender=render; figure._folioRelease=release;
  if('IntersectionObserver' in window){
    if(!figureObserver)figureObserver=new IntersectionObserver(entries=>{for(const entry of entries){const el=entry.target;if(!el.isConnected){figureObserver.unobserve(el);el._folioRelease();}else if(entry.isIntersecting)void el._folioRender();else el._folioRelease();}}, {root:$('#pdfViewport'),rootMargin:'450px 0px'});
    figureObserver.observe(figure);
  }else void render();
}
function renderReflowPageContent(section, block) {
  if (!section || !block) return;
  section.querySelectorAll('.pdf-reading-figure').forEach(el=>{figureObserver?.unobserve(el);el._folioRelease?.();});
  section.replaceChildren();
  section.classList.toggle('pdf-reflow-page-pending', Boolean(block.pending));
  section.dataset.rendered = block.pending ? 'false' : 'true';
  section.dataset.flow = 'block';
  if (block.pending) {
    const placeholder = document.createElement('div');
    placeholder.className = 'pdf-reflow-pending';
    placeholder.textContent = `Page ${block.page} · text is prepared when you reach it`;
    section.appendChild(placeholder);
    if (reflowObserver) observeReflowAnchor(section);
    return;
  }
  const fallback = (viewMode === 'smart' && block.complex) || !block.text || block.corruptText || block.vectorHeavy || block.sourceRequired || block.layout === 'table';
  const label = document.createElement('div');
  label.className = 'pdf-reflow-page-label';
  const title = document.createElement('span');
  title.textContent = `PAGE ${block.page}${block.ocr ? ' · OCR TEXT' : ''}`;
  const source = document.createElement('button');
  source.type = 'button'; source.className = 'pdf-source-page-link';
  source.dataset.pdfShowOriginalPage = String(block.page);
  source.textContent = 'Show original inline';
  label.append(title, source);
  label.hidden = true;
  section.appendChild(label);
  if (fallback) {
    const note = document.createElement('div');
    note.className = 'pdf-smart-fallback';
    const titleText = block.sourceRequired ? 'Original source layout' : block.vectorHeavy ? 'Original graphic or diagram' : block.corruptText ? 'Text encoding is unreliable' : !block.text ? 'This page has no selectable text' : (block.layout === 'columns' ? 'Multi-column layout detected' : 'Complex page layout detected');
    const message = block.sourceRequired ? 'The original is shown to avoid losing content or displaying incorrect reading order.' : block.vectorHeavy ? 'The source artwork is shown below to preserve labels and lines.' : block.corruptText ? 'The original page is shown below. OCR can recover readable text where possible.' : !block.text ? 'It may be a scan or image. Run OCR to make this page searchable and readable as text.' : (block.reason || 'The original layout is safer to preserve for this page.');
    const strong = document.createElement('strong'); strong.textContent = titleText;
    const paragraph = document.createElement('p'); paragraph.textContent = message;
    const actions = document.createElement('div'); actions.className = 'pdf-fallback-actions';
    const original = document.createElement('button'); original.type = 'button'; original.className = 'pdf-primary-button'; original.dataset.pdfShowOriginalPage = String(block.page); original.textContent = 'Show original inline';
    const ocr = document.createElement('button'); ocr.type = 'button'; ocr.className = 'pdf-secondary-button'; ocr.dataset.pdfOcrPage = String(block.page); ocr.textContent = block.text ? 'OCR this page' : 'Recognize text (OCR)';
    if ((!block.text || block.corruptText || ['unreliable character encoding','fragmented character spacing','barcode-like extracted text'].includes(block.sourceReason)) && !(currentPdfState().annotations||[]).some(a=>a.page===block.page)) actions.append(ocr); note.append(strong, paragraph, actions); section.appendChild(note);
    appendReadingFigure(section, block.page, null);
    section.dataset.flow = 'block';
  } else {
    section.dataset.flow = 'prose';
    if(block.ocr){const notice=document.createElement('div');notice.className='pdf-ocr-notice';notice.textContent='OCR transcription · '+(Number.isFinite(block.ocrConfidence)?Math.round(block.ocrConfidence)+'% estimated confidence':'confidence not recorded')+' · verify against original';const view=document.createElement('button');view.type='button';view.dataset.pdfShowOriginalPage=String(block.page);view.textContent='Show original';notice.append(view);section.append(notice);}
    const visuals = (block.visuals || []).slice();
    const captionIndices=new Set(visuals.map(r=>r.captionIndex).filter(Number.isInteger));
    const renderFigure=region=>appendReadingFigure(section,block.page,region,Number.isInteger(region.captionIndex)?block.paragraphs[region.captionIndex]:'',region.captionIndex);
    block.paragraphs.forEach((paragraph, paragraphIndex) => {
      const bounds = block.paragraphBounds?.[paragraphIndex];
      while (visuals.length && (Number.isInteger(visuals[0].beforeIndex)?visuals[0].beforeIndex<=paragraphIndex:bounds&&visuals[0].sourceY>=bounds.top)) renderFigure(visuals.shift());
      if(captionIndices.has(paragraphIndex))return;
      if (!String(paragraph || '').trim()) return;
      const p = document.createElement('p');
      const isHeading = block.paragraphKinds?.[paragraphIndex] === 'heading';
      const isList = block.paragraphKinds?.[paragraphIndex] === 'list';
      const isCaption = block.paragraphKinds?.[paragraphIndex] === 'caption';
      p.className = `pdf-reflow-paragraph${paragraphIndex === 0 ? ' first' : ''}${isHeading ? ' pdf-reflow-heading' : ''}${isList ? ' pdf-reflow-list-item' : ''}${isCaption ? ' pdf-figure-caption' : ''}`;
      p.dataset.paragraphIndex = String(paragraphIndex);
      p.dataset.page = String(block.page);
      p.innerHTML = renderAnnotatedText(paragraph, block.page, paragraphIndex,block.paragraphStyles?.[paragraphIndex]);
      section.appendChild(p);
    });
    for (const region of visuals) renderFigure(region);
    const lastParagraph = $$('.pdf-reflow-paragraph:not(.pdf-figure-caption)', section).at(-1);
    if (lastParagraph) {
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'pdf-inline-page-ref';
      marker.dataset.pdfShowOriginalPage = String(block.page);
      marker.title = `Open original PDF page ${block.page}`;
      marker.setAttribute('aria-label', `Open original PDF page ${block.page}`);
      marker.textContent = `p.${block.page}`;
      lastParagraph.appendChild(marker);
    }
  }
  // Keep page progress tracking attached to visible content after prose wrappers are
  // flattened into one typographic flow.
  if (reflowLazyObserver) { try { reflowLazyObserver.unobserve(section); } catch (_) { /* ignore */ } }
  if (reflowObserver) observeReflowAnchor(section);
  updateReflowBoundaryFlow(block.page);
}
function renderReflowBlocks() {
  clearBookLayout();
  const host = $('#pdfReflowContent');
  if (!textBlocks.length || !host) return;
  figureObserver?.disconnect(); figureObserver = null;
  host.innerHTML = '';
  const fragment = document.createDocumentFragment();
  textBlocks.forEach((block, pageIndex) => {
    const section = document.createElement('section');
    section.className = 'pdf-reflow-page pdf-reflow-page-pending';
    section.dataset.page = String(block?.page || pageIndex + 1);
    section.dataset.rendered = 'false';
    const placeholder = document.createElement('div');
    placeholder.className = 'pdf-reflow-pending';
    placeholder.textContent = `Page ${pageIndex + 1} · text is prepared when you reach it`;
    section.appendChild(placeholder);
    fragment.appendChild(section);
  });
  host.appendChild(fragment);
}
function refreshReflowPage(pageNumber) {
  const block = textBlocks[Number(pageNumber) - 1];
  const section = $(`.pdf-reflow-page[data-page="${Number(pageNumber)}"]`, $('#pdfReflowContent'));
  if (block && section && !block.pending) renderReflowPageContent(section, block);
}
function refreshRenderedReflowPages() {
  const viewport = $('#pdfViewport')?.getBoundingClientRect();
  if (!viewport) return;
  $$('.pdf-reflow-page[data-rendered="true"]', $('#pdfReflowContent')).forEach(section => {
    const targets = section.dataset.flow === 'prose' ? $$('.pdf-reflow-paragraph', section) : [section];
    const visible = targets.some(target => {
      const rect = target.getBoundingClientRect();
      return rect.bottom >= viewport.top - viewport.height && rect.top <= viewport.bottom + viewport.height;
    });
    if (visible) refreshReflowPage(Number(section.dataset.page));
  });
}
function getSelectionAnchor() {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const startParagraph = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer.closest?.('.pdf-reflow-paragraph') : range.startContainer.parentElement?.closest('.pdf-reflow-paragraph');
  const endParagraph = range.endContainer.nodeType === Node.ELEMENT_NODE ? range.endContainer.closest?.('.pdf-reflow-paragraph') : range.endContainer.parentElement?.closest('.pdf-reflow-paragraph');
  if (!startParagraph || startParagraph !== endParagraph) return null;
  const section = startParagraph.closest('.pdf-reflow-page');
  const quote = selection.toString().trim();
  if (!section || !quote || quote.length > 4000) return null;
  const selectionTextWithoutMarkers = (rangeToClone) => {
    const fragment = rangeToClone.cloneContents();
    fragment.querySelectorAll?.('.pdf-inline-page-ref').forEach(marker => marker.remove());
    return fragment.textContent || '';
  };
  const offsetAt = (node, offset) => {
    const before = document.createRange();
    before.selectNodeContents(startParagraph);
    try { before.setEnd(node, offset); return selectionTextWithoutMarkers(before).length; } catch (_) { return 0; }
  };
  const start = offsetAt(range.startContainer, range.startOffset);
  const end = start + selectionTextWithoutMarkers(range).length;
  const textCopy = startParagraph.cloneNode(true);
  textCopy.querySelectorAll('.pdf-inline-page-ref').forEach(marker => marker.remove());
  const text = textCopy.textContent || '';
  const page = Number(section.dataset.page);
  const headings = $$('.pdf-reflow-heading', $('#pdfReflowContent')).filter(node => Number(node.dataset.page || node.closest('.pdf-reflow-page')?.dataset.page || 0) <= page);
  const sectionHeading = headings[headings.length - 1];
  return {
    page,
    section: sectionHeading ? String(sectionHeading.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180) : '',
    paragraphIndex: Number(startParagraph.dataset.paragraphIndex),
    start, end, quote,
    prefix: text.slice(Math.max(0, start - 32), start),
    suffix: text.slice(end, end + 32)
  };
}
function showSelectionToolbar() {
  if (!document.body.classList.contains('pdf-mode') || !['reflow', 'smart'].includes(viewMode)) return;
  const anchor = getSelectionAnchor();
  if (!anchor) { if (pdfSelectionToolbar) pdfSelectionToolbar.hidden = true; return; }
  pendingAnnotationAnchor = anchor;
  const selection = window.getSelection();
  if (!selection?.rangeCount || !pdfSelectionToolbar) return;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  pdfSelectionToolbar.hidden = false;
  const toolbarWidth = pdfSelectionToolbar.offsetWidth || 200;
  const left = clamp(rect.left + rect.width / 2 - toolbarWidth / 2, 8, window.innerWidth - toolbarWidth - 8);
  const top = rect.top > 60 ? rect.top - 48 : Math.min(window.innerHeight - 60, rect.bottom + 8);
  pdfSelectionToolbar.style.left = `${left}px`;
  pdfSelectionToolbar.style.top = `${Math.max(8, top)}px`;
}
function hideSelectionToolbar(clearSelection = false) {
  if (pdfSelectionToolbar) pdfSelectionToolbar.hidden = true;
  pendingAnnotationAnchor = null;
  if (clearSelection) window.getSelection()?.removeAllRanges();
}
function saveAnnotation(anchor, note = '', color = 'yellow') {
  if (!currentRecord || !anchor?.quote) { notify('Select text in Smart Reading or Reflow mode first.'); return; }
  const states = safeParse(PDF_STATES_KEY, {});
  const state = states[currentRecord.id] && typeof states[currentRecord.id] === 'object' ? states[currentRecord.id] : {};
  const annotations = Array.isArray(state.annotations) ? state.annotations.slice() : [];
  const item = { id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...anchor, note: String(note || '').trim().slice(0, 2000), color, createdAt: Date.now() };
  annotations.push(item);
  states[currentRecord.id] = { ...state, annotations: annotations.slice(-300), settings: { ...pdfSettings }, updatedAt: Date.now() };
  writeLocal(PDF_STATES_KEY, states);
  hideSelectionToolbar(true);
  if (['reflow', 'smart'].includes(viewMode)) refreshReflowPage(item.page);
  notify(item.note ? 'Note saved with a highlight.' : 'Passage highlighted.');
}
function deleteAnnotation(id) {
  if (!currentRecord) return;
  const states = safeParse(PDF_STATES_KEY, {});
  const state = states[currentRecord.id] || {};
  const removed = (state.annotations || []).find(item => item.id === id);
  state.annotations = (state.annotations || []).filter(item => item.id !== id);
  state.updatedAt = Date.now();
  states[currentRecord.id] = state;
  writeLocal(PDF_STATES_KEY, states);
  if (['reflow', 'smart'].includes(viewMode) && removed) refreshReflowPage(removed.page);
  renderPanel('notes');
}
function deleteAnnotationById(id) { deleteAnnotation(id); }
async function openAnnotation(id) {
  const item = (currentPdfState().annotations || []).find(annotation => annotation.id === id);
  if (!item) return;
  closePdfPanel();
  updateViewMode('reflow');
  if (reflowPromise) await reflowPromise.catch(() => undefined);
  await ensureReflowPage(item.page);
  goToPage(item.page, false);
  const mark = $(`[data-annotation-id="${CSS.escape(id)}"]`, $('#pdfReflowContent'));
  mark?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function loadTesseract() {
  if (window.Tesseract?.createWorker) return Promise.resolve(window.Tesseract);
  if (tesseractLoadPromise) return tesseractLoadPromise;
  tesseractLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
    script.async = true;
    script.onload = () => window.Tesseract?.createWorker ? resolve(window.Tesseract) : reject(new Error('The OCR engine loaded but did not initialize.'));
    script.onerror = () => reject(new Error('Could not load the optional OCR engine. Connect to the internet and try again.'));
    document.head.appendChild(script);
  }).catch(error => { tesseractLoadPromise = null; throw error; });
  return tesseractLoadPromise;
}
async function runOcrPage(pageNumber) {
  const pageNo = Math.round(clamp(pageNumber, 1, pdfDocument?.numPages || 1));
  if (!pdfDocument || !currentRecord || ocrBusyPages.has(pageNo)) return;
  if((currentPdfState().annotations||[]).some(a=>a.page===pageNo)){notify('OCR would change the text offsets of existing highlights. Original page retained.');return;}
  ocrBusyPages.add(pageNo);
  const generation = openGeneration;
  let worker = null, canvas = null;
  try {
    setStatus(`Preparing OCR for page ${pageNo}…`);
    const Tesseract = await loadTesseract();
    if (generation !== openGeneration) return;
    const page = await pdfDocument.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, Math.sqrt(2_800_000 / Math.max(1, base.width * base.height)));
    const viewport = page.getViewport({ scale });
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Your browser could not prepare the page image for OCR.');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    setStatus(`Recognizing text on page ${pageNo}…`);
    worker = await Tesseract.createWorker('eng', 1, {
      workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
      corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1',
      langPath: 'https://tessdata.projectnaptha.com/4.0.0',
      cacheMethod: 'write',
      logger: message => {
        if (message?.status === 'recognizing text') setStatus(`OCR page ${pageNo} · ${Math.round((message.progress || 0) * 100)}%`);
      }
    });
    const result = await worker.recognize(canvas);
    if (generation !== openGeneration) return;
    const assessed=assessOcrResult(result?.data);
    if(!assessed.accepted)throw new Error('OCR did not meet the minimum confidence check. Original page retained: '+assessed.reason);
    if((currentPdfState().annotations||[]).some(a=>a.page===pageNo))throw new Error('Existing highlights prevent replacing this page text.');
    const finalParagraphs=assessed.paragraphs;
    const value = {page:pageNo,paragraphs:finalParagraphs,paragraphKinds:finalParagraphs.map(()=> 'paragraph'),text:finalParagraphs.join('\n\n'),layout:'ocr',complex:false,reason:'',ocr:true,ocrConfidence:assessed.confidence,pending:false};
    textByPage.set(pageNo, value);
    const index = textBlocks.findIndex(block => block.page === pageNo);
    if (index >= 0) textBlocks[index] = value;
    else textBlocks.push(value);
    await cacheTextBlocksIfComplete();
    if (textBlocks.some(block => !block || block.pending)) await cachePdfText(currentRecord.id, textBlocks);
    if (['reflow', 'smart'].includes(viewMode)) { refreshReflowPage(pageNo); observeReflowPages(); goToPage(pageNo, false); }
    notify(`OCR page ${pageNo} · estimated confidence ${Math.round(assessed.confidence)}%. Verify against the original.`);
  } catch (error) {
    notify(error?.message || 'OCR failed for this page.');
  } finally {
    if (worker) { try { await worker.terminate(); } catch (_) { /* best effort */ } }
    if (canvas) { canvas.width = 1; canvas.height = 1; canvas = null; }
    ocrBusyPages.delete(pageNo);
  }
}
function currentPdfState() {
  return currentRecord ? readPdfState(currentRecord.id) : {};
}
function saveBookmark(label = '') {
  if (!pdfDocument || !currentRecord) { notify('Open a PDF before saving a place.'); return; }
  const state = currentPdfState();
  const bookmarks = Array.isArray(state.bookmarks) ? state.bookmarks.slice() : [];
  if (bookmarks.some(bookmark => bookmark.page === currentPage)) {
    notify(`Page ${currentPage} is already saved.`);
    return;
  }
  bookmarks.push({ page: currentPage, label: String(label || '').trim().slice(0, 120) || `Page ${currentPage}`, createdAt: Date.now() });
  const states = safeParse(PDF_STATES_KEY, {});
  states[currentRecord.id] = { ...state, page: currentPage, bookmarks: bookmarks.slice(-100), updatedAt: Date.now() };
  writeLocal(PDF_STATES_KEY, states);
  notify(`Saved page ${currentPage}.`);
}
function deleteBookmark(index) {
  const states = safeParse(PDF_STATES_KEY, {});
  const state = states[currentRecord?.id] || {};
  state.bookmarks = (state.bookmarks || []).filter((_, i) => i !== Number(index));
  state.updatedAt = Date.now();
  if (currentRecord) states[currentRecord.id] = state;
  writeLocal(PDF_STATES_KEY, states);
  renderPanel('saved');
}
function openPdfPanel(name = 'import') {
  if(name==='import'&&window.FolioImport){closePdfPanel();window.FolioImport.openLibrary();return;}
  if (activePanel === 'discover' && name !== 'discover' && pdfSkimBuildPromise) { pdfSkimBuildToken++; pdfSkimBuildPromise = null; }
  activePanel = name;
  $('#pdfPanelBackdrop').dataset.readerPanel = name;
  renderPanel(name);
  $('#pdfPanelBackdrop').hidden = false;
  document.body.classList.add('pdf-panel-open');
  const focusTarget = $('#pdfPanelBody input, #pdfPanelBody button, #pdfPanelBody select');
  if (focusTarget) window.setTimeout(() => focusTarget.focus({ preventScroll: true }), 30);
}
function closePdfPanel() {
  if (activePanel === 'discover' && pdfSkimBuildPromise) { pdfSkimBuildToken++; pdfSkimBuildPromise = null; }
  $('#pdfPanelBackdrop').hidden = true;
  document.body.classList.remove('pdf-panel-open');
  activePanel = null;
  pendingPasswordUpdate = null;
}
async function renderSavedPdfs() {
  try {
    const records = await listPdfRecords();
    if (activePanel !== 'import' || !$('#pdfPanelBackdrop').hidden) return;
    renderPanel('import', records);
  } catch (_) { /* if storage isn't available, the file picker remains usable */ }
}
function panelShell(title, subtitle, content) {
  $('#pdfPanelTitle').textContent = title;
  $('#pdfPanelBody').innerHTML = content;
  if (subtitle) $('#pdfPanelBody').insertAdjacentHTML('afterbegin', `<p class="pdf-panel-intro">${escapeHtml(subtitle)}</p>`);
}
function pdfFirstSentence(text, maxLength = 210) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return 'No selectable text preview is available on this page.';
  const match = normalized.match(/^.{18,}?[.!?](?=\s|$)/);
  const sentence = (match ? match[0] : normalized).trim();
  return sentence.length > maxLength ? `${sentence.slice(0, maxLength - 1).trimEnd()}…` : sentence;
}
function pdfPagePreview(block, startIndex = 0) {
  const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
  const kinds = Array.isArray(block?.paragraphKinds) ? block.paragraphKinds : [];
  let candidate = '';
  for (let i = Math.max(0, startIndex); i < paragraphs.length; i++) {
    const value = String(paragraphs[i] || '').replace(/\s+/g, ' ').trim();
    if (kinds[i] === 'heading' || kinds[i] === 'runningMatter' || value.length < 18) continue;
    candidate = value;
    break;
  }
  if (!candidate) candidate = paragraphs.find(value => String(value || '').trim().length > 12) || '';
  return pdfFirstSentence(candidate);
}
function getPdfSkimCache() {
  const all = safeParse('folio-pdf-discovery-cache-v1', {});
  if (!all || typeof all !== 'object' || Array.isArray(all)) return {};
  return all;
}
function savePdfSkimCache(id, items, numPages) {
  const all = getPdfSkimCache();
  all[id] = { schemaVersion: 1, numPages, items: items.slice(0, 180), outline: (pdfGeneratedOutline || []).slice(0, 180), generatedAt: Date.now() };
  const entries = Object.entries(all).sort((a, b) => (b[1]?.generatedAt || 0) - (a[1]?.generatedAt || 0)).slice(0, 8);
  writeLocal('folio-pdf-discovery-cache-v1', Object.fromEntries(entries));
}
function pdfDiscoverReturnVisible(visible) {
  const wrap = $('#discoverReturnWrap');
  if (!wrap) return;
  wrap.hidden = !visible;
  $('#discoverReturnButton').textContent = '↶ Return to previous place';
}
function capturePdfDiscoverOrigin() {
  if (!pdfDocument || !currentRecord) return;
  if (!pdfDiscoverOrigin || pdfDiscoverOrigin.id !== currentRecord.id) {
    const viewport = $('#pdfViewport');
    pdfDiscoverOrigin = { id: currentRecord.id, page: currentPage, viewMode, scrollTop: viewport.scrollTop, scrollLeft: viewport.scrollLeft };
  }
  pdfDiscoverReturnVisible(true);
}
function restorePdfDiscoverOrigin() {
  const origin = pdfDiscoverOrigin;
  pdfDiscoverOrigin = null;
  pdfDiscoverReturnVisible(false);
  if (!origin || !pdfDocument || origin.id !== currentRecord?.id) return;
  updateViewMode(origin.viewMode);
  currentPage = Math.round(clamp(origin.page, 1, pdfDocument.numPages));
  $('#pdfPageInput').value = String(currentPage);
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    const viewport = $('#pdfViewport');
    viewport.scrollTop = origin.scrollTop || 0;
    viewport.scrollLeft = origin.scrollLeft || 0;
    updateCurrentPage(origin.page, false);
    queuePositionSave();
  }));
}
function renderPdfSearchNavigator() {
  const host = $('#searchMatchNavigator');
  if (!host || !document.body.classList.contains('pdf-mode')) return;
  const visible = pdfSearchMatches.length > 0 && pdfSearchMatchIndex >= 0;
  host.hidden = !visible;
  host.dataset.owner = 'pdf';
  if (visible) $('#searchMatchCounter').textContent = `Match ${pdfSearchMatchIndex + 1} of ${pdfSearchMatches.length}`;
}
function selectPdfSearchMatch(index, captureOrigin = false) {
  if (!pdfSearchMatches.length || !pdfDocument) return;
  if (captureOrigin) capturePdfDiscoverOrigin();
  pdfSearchMatchIndex = (index + pdfSearchMatches.length) % pdfSearchMatches.length;
  const match = pdfSearchMatches[pdfSearchMatchIndex];
  renderPdfSearchNavigator();
  $$('.pdf-search-result', $('#pdfPanelBody')).forEach(button => {
    const selected = Number(button.dataset.pdfSearchIndex) === pdfSearchMatchIndex;
    button.classList.toggle('is-current', selected);
    if (selected) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
  });
  closePdfPanel();
  jumpToPage(match.page);
  setStatus(`Search match ${pdfSearchMatchIndex + 1} of ${pdfSearchMatches.length} · page ${match.page}`);
}
function navigatePdfSearch(direction) {
  if (!pdfSearchMatches.length) return;
  const next = pdfSearchMatchIndex < 0 ? (direction >= 0 ? 0 : pdfSearchMatches.length - 1) : pdfSearchMatchIndex + direction;
  selectPdfSearchMatch((next + pdfSearchMatches.length) % pdfSearchMatches.length, true);
}
function renderPdfDiscoverPanelContent() {
  const host = $('#pdfDiscoverContent');
  if (!host) return;
  $$('.pdf-discover-tab', $('#pdfPanelBody')).forEach(button => button.setAttribute('aria-selected', String(button.dataset.pdfDiscoverTab === discoverTab)));
  if (!pdfDocument || !currentRecord) { host.innerHTML = '<div class="pdf-discover-empty">Open a PDF to explore its sections.</div>'; return; }
  const savedSkim = getPdfSkimCache()[currentRecord.id];
  if (savedSkim?.schemaVersion === 1 && savedSkim.numPages === pdfDocument.numPages && Array.isArray(savedSkim.items) && savedSkim.items.length) {
    pdfSkimItems = savedSkim.items; pdfSkimCacheFor = currentRecord.id;
    pdfGeneratedOutline = Array.isArray(savedSkim.outline) ? savedSkim.outline : savedSkim.items.map(item => ({ ...item, kind: 'reading-range' }));
  }
  if (discoverTab === 'outline') {
    const builtInEntries = outlineEntries.filter(item => item.page > 0);
    const entries = builtInEntries.length ? builtInEntries : pdfGeneratedOutline.filter(item => item.page > 0);
    if (!entries.length) {
      host.innerHTML = `<div class="pdf-discover-empty"><strong>No built-in outline was found.</strong><p>Folio can scan the document for headings and create a local skim guide.</p><button type="button" class="pdf-primary-button" data-pdf-discover-build>Generate outline and skim guide</button></div>`;
      return;
    }
    const inferredLabel = entries.every(item => item.kind === 'reading-range') ? 'reading ranges based on source pages' : 'headings inferred from page typography';
    host.innerHTML = `<p class="pdf-discover-summary">${entries.length} ${builtInEntries.length ? 'sections from the PDF outline' : inferredLabel}. Select an item to jump to its source page.</p><div class="pdf-discover-outline">${entries.map((item, index) => `<button type="button" class="pdf-discover-item" data-pdf-discover-goto="${item.page}" style="--outline-depth:${Math.min(5, item.depth || 0)};padding-left:${12 + Math.min(5, item.depth || 0) * 12}px"><span class="pdf-discover-item-main"><strong>${escapeHtml(item.title)}</strong><small>${item.depth ? 'Subsection' : (builtInEntries.length ? 'Section' : (item.kind === 'reading-range' ? 'Reading range' : 'Detected heading'))} · Item ${index + 1}</small></span><span class="pdf-discover-page">Page ${item.page} ↗</span></button>`).join('')}</div>`;
    return;
  }
  const cached = getPdfSkimCache()[currentRecord.id];
  if (cached?.schemaVersion === 1 && cached.numPages === pdfDocument.numPages && Array.isArray(cached.items) && cached.items.length) {
    pdfSkimItems = cached.items; pdfSkimCacheFor = currentRecord.id;
    pdfGeneratedOutline = Array.isArray(cached.outline) ? cached.outline : cached.items.map(item => ({ ...item, kind: 'reading-range' }));
  }
  if (pdfSkimCacheFor === currentRecord.id && pdfSkimItems.length) {
    host.innerHTML = `<p class="pdf-discover-summary">${pdfSkimItems.length} skimming points · opening sentences and source-page links. Generated locally from the PDF.</p><div class="pdf-discover-skim">${pdfSkimItems.map((item, index) => `<button type="button" class="pdf-discover-item" data-pdf-discover-goto="${item.page}"><span class="pdf-discover-item-main"><strong>${escapeHtml(item.title)}</strong><small>Reading point ${index + 1}</small><p>${escapeHtml(item.excerpt)}</p></span><span class="pdf-discover-page">Page ${item.page} ↗</span></button>`).join('')}</div>`;
  } else {
    host.innerHTML = `<div class="pdf-discover-empty"><strong>Build a skim guide for this PDF</strong><p>Folio will scan text page by page, identify likely headings, and save opening-sentence previews on this device. Large documents can take a little time; you can cancel the scan.</p><button type="button" class="pdf-primary-button" data-pdf-discover-build>Generate skim guide</button></div>`;
  }
}
async function buildPdfSkimGuide() {
  if (!pdfDocument || !currentRecord) return;
  if (pdfSkimBuildPromise) return pdfSkimBuildPromise;
  const token = ++pdfSkimBuildToken;
  const recordId = currentRecord.id;
  const numPages = pdfDocument.numPages;
  const host = $('#pdfDiscoverContent');
  const setProgress = (current, message = '', total = numPages) => {
    if (token !== pdfSkimBuildToken || !host?.isConnected) return;
    const pct = Math.round(current / Math.max(1, total) * 100);
    const unit = total === numPages ? 'pages' : 'outline items';
    host.innerHTML = `<div class="pdf-discover-progress"><strong>${escapeHtml(message || 'Scanning document for headings…')}</strong><span>${current.toLocaleString()} of ${total.toLocaleString()} ${unit} · ${pct}%</span><div class="pdf-discover-progress-track"><span style="width:${pct}%"></span></div><button type="button" data-pdf-discover-cancel>Cancel scan</button></div>`;
  };
  pdfSkimBuildPromise = (async () => {
    let headings = [];
    const fallback = [];
    try {
      const cachedText = await getPdfTextCache(recordId).catch(() => null);
      if ([3,4,5,6,7,8,9].includes(cachedText?.schemaVersion) && Array.isArray(cachedText.blocks)) {
        cachedText.blocks.forEach((block, index) => { if (block && !block.pending && block.page) textByPage.set(block.page, block); else if (index < numPages) { /* this page will be extracted on demand */ } });
      }
      if (outlineEntries.filter(item => item.page > 0).length) {
        const entries = outlineEntries.filter(item => item.page > 0).slice(0, 180);
        for (let i = 0; i < entries.length; i++) {
          if (token !== pdfSkimBuildToken || recordId !== currentRecord?.id) return;
          const item = entries[i];
          let pageText = textByPage.get(item.page);
          if (!pageText || pageText.pending) pageText = await extractPageText(item.page).catch(() => null);
          const excerpt = pdfPagePreview(pageText);
          headings.push({ title: String(item.title || 'Untitled section').slice(0, 180), page: item.page, depth: item.depth || 0, excerpt });
          if (i % 4 === 0 || i === entries.length - 1) {
            setProgress(i + 1, 'Preparing previews from the PDF outline…', entries.length);
            await new Promise(resolve => setTimeout(resolve, 0));
          }
        }
      } else {
        const stride = Math.max(8, Math.ceil(numPages / 42));
        let seenHeadings = 0;
        const headingFrequency = new Map();
        for (let page = 1; page <= numPages; page++) {
          if (token !== pdfSkimBuildToken || recordId !== currentRecord?.id) return;
          let block = textByPage.get(page);
          if (!block || block.pending) block = await extractPageText(page).catch(() => null);
          const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
          const kinds = Array.isArray(block?.paragraphKinds) ? block.paragraphKinds : [];
          const pageHeadings = [];
          paragraphs.forEach((text, index) => {
            const title = String(text || '').replace(/\s+/g, ' ').trim();
            if (kinds[index] === 'heading' && title.length >= 4 && title.length <= 125 && !/^page\s+\d+$/i.test(title)) {
              const excerpt = pdfPagePreview(block, index + 1);
              pageHeadings.push({ title, page, depth: 0, excerpt });
            }
          });
          if (pageHeadings.length) {
            for (const heading of pageHeadings) {
              if (headings.length >= 180) break;
              headings.push(heading); seenHeadings++;
              const normalizedTitle = String(heading.title).toLocaleLowerCase().replace(/\s+/g, ' ').trim();
              headingFrequency.set(normalizedTitle, (headingFrequency.get(normalizedTitle) || 0) + 1);
            }
          }
          if (page === 1 || (page - 1) % stride === 0) {
            fallback.push({ title: `Pages ${page}–${Math.min(numPages, page + stride - 1)}`, page, depth: 0, excerpt: pdfPagePreview(block), kind: 'reading-range' });
          }
          if (page % 4 === 0 || page === numPages) {
            setProgress(page, 'Scanning pages for headings and opening sentences…');
            await new Promise(resolve => setTimeout(resolve, 0));
          }
        }
        const uniqueHeadings = headings.filter(item => (headingFrequency.get(String(item.title).toLocaleLowerCase().replace(/\s+/g, ' ').trim()) || 0) < 3);
        if (!uniqueHeadings.length) headings = fallback;
        else {
          headings = uniqueHeadings;
          if (headings.length < 6) headings = headings.concat(fallback.filter(item => !headings.some(h => h.page === item.page))).slice(0, 180);
        }
      }
      if (token !== pdfSkimBuildToken || recordId !== currentRecord?.id) return;
      pdfSkimItems = headings.slice(0, 180);
      pdfGeneratedOutline = pdfSkimItems.map(item => ({ ...item }));
      pdfSkimCacheFor = recordId;
      if (pdfSkimItems.length) {
        savePdfSkimCache(recordId, pdfSkimItems, numPages);
        renderPdfDiscoverPanelContent();
        notify(`Skim guide ready · ${pdfSkimItems.length} reading points.`);
      } else {
        host.innerHTML = '<div class="pdf-discover-empty">No usable text was found. This may be a scanned PDF; use page navigation or run OCR on individual pages.</div>';
      }
    } catch (error) {
      if (token === pdfSkimBuildToken) host.innerHTML = `<div class="pdf-discover-empty">Could not build the skim guide: ${escapeHtml(error?.message || 'Text extraction failed.')}</div>`;
    } finally { if (token === pdfSkimBuildToken) pdfSkimBuildPromise = null; }
  })();
  return pdfSkimBuildPromise;
}

function renderPanel(name, preloadedRecords = null) {
  activePanel = name;
  const panel = $('#pdfPanelBody');
  if(name==='history'){
    $('#pdfPanelTitle').textContent='Jump history';
    panel.innerHTML='<p class="pdf-panel-help">Return to where you were before a page jump, search result or marker.</p><div class="pdf-fallback-actions"><button type="button" class="pdf-secondary-button" data-reading-history="-1" '+(!jumpHistory.back.length?'disabled':'')+'>← Back'+(jumpHistory.back.length?' · p. '+jumpHistory.back.at(-1).page:'')+'</button><button type="button" class="pdf-secondary-button" data-reading-history="1" '+(!jumpHistory.forward.length?'disabled':'')+'>Forward →'+(jumpHistory.forward.length?' · p. '+jumpHistory.forward.at(-1).page:'')+'</button></div>';
  } else if (name === 'information') {
    $('#pdfPanelTitle').textContent = 'Document information';
    panel.replaceChildren();
    const title = document.createElement('h3'); title.textContent = $('#pdfDocumentTitle').textContent;
    const meta = document.createElement('p'); meta.textContent = $('#pdfDocumentMeta').textContent;
    panel.append(title, meta);
    if (pdfDocument) { const history = document.createElement('p'); history.textContent = 'Visited pages: ' + visitedPdfPages.size + ' of ' + pdfDocument.numPages + ' (not a measure of pages read).'; panel.append(history); }
  } else if (name === 'import') {
    $('#pdfPanelTitle').textContent = 'Open a PDF';
    panel.innerHTML = `
      <button type="button" class="pdf-upload-card" id="pdfChooseFile"><span class="pdf-upload-icon">↑</span><span><strong>Choose a PDF from this device</strong><small>Stored locally when browser storage allows · max ${formatBytes(MAX_OPEN_BYTES)}</small></span><span class="pdf-upload-chevron">›</span></button>
      <div class="pdf-panel-divider"><span>OR OPEN A DIRECT LINK</span></div>
      <form class="pdf-url-form" id="pdfUrlForm"><label for="pdfUrlInput">PDF URL</label><input id="pdfUrlInput" type="url" inputmode="url" placeholder="https://example.com/book.pdf" autocomplete="url" required><button type="submit" class="pdf-primary-button" id="pdfUrlSubmit">Fetch PDF</button><p class="pdf-panel-help">The host must permit browser cross-origin access (CORS). If it does not, download the PDF first and open the local file.</p></form>
      <div class="pdf-import-progress" id="pdfImportProgress" hidden><div class="pdf-loading-progress"><span id="pdfImportProgressFill"></span></div><p id="pdfImportProgressText">Preparing download…</p></div>
      <div class="pdf-saved-heading"><strong>Saved on this device</strong><button type="button" class="pdf-link-button" id="pdfRefreshSaved">Refresh</button></div><div class="pdf-saved-list" id="pdfSavedList"><div class="pdf-list-empty">Checking local PDF library…</div></div>`;
    if (preloadedRecords) updateSavedPdfList(preloadedRecords);
    else void listPdfRecords().then(updateSavedPdfList).catch(() => { const list = $('#pdfSavedList'); if (list) list.innerHTML = '<div class="pdf-list-empty">Local storage is unavailable. You can still open a PDF for this session.</div>'; });
  } else if (name === 'settings') {
    $('#pdfPanelTitle').textContent = 'Display and formatting';
    panel.innerHTML = `
      <div class="pdf-settings-preview"><span>Aa</span><div><strong>Reading appearance</strong><small>Original pages retain their layout. Typography controls apply in Smart Reading and Reflow Text.</small></div></div>
      <div class="pdf-setting-row"><label>Page surround</label><div class="pdf-theme-options">${[['washi','Classic Paper'],['xuan','Warm Ivory'],['library','Soft Grey'],['zen','Clean White'],['moonlit','Night'],['oled','OLED']].map(([value,label]) => `<button type="button" class="pdf-theme-choice ${(pdfSettings.theme === 'moonlit' && pdfSettings.trueBlack ? 'oled' : pdfSettings.theme) === value ? 'selected' : ''}" data-pdf-setting="theme" data-value="${value}">${label}</button>`).join('')}</div></div>
      <div class="pdf-setting-row"><label for="pdfFont">Reading font</label><select id="pdfFont" data-pdf-setting="font">${FONT_CHOICES.map(font => `<option value="${font.value}" ${pdfSettings.font===font.value?'selected':''}>${font.label}</option>`).join('')}</select><p class="pdf-font-sample" id="pdfFontSample" style="font-family:${escapeHtml(FONT_BY_VALUE[pdfSettings.font]?.stack || FONT_BY_VALUE.literary.stack)}">A careful reader makes room for every word.</p></div>
      <div class="pdf-setting-row"><div class="pdf-range-heading"><label for="pdfFontSize">Text size</label><output id="pdfFontSizeOut">${pdfSettings.fontSize}px</output></div><input id="pdfFontSize" type="range" min="14" max="34" step="1" value="${pdfSettings.fontSize}" data-pdf-setting="fontSize"></div>
      <div class="pdf-setting-row"><div class="pdf-range-heading"><label for="pdfLineHeight">Line spacing</label><output id="pdfLineHeightOut">${pdfSettings.lineHeight.toFixed(2)}×</output></div><input id="pdfLineHeight" type="range" min="1.25" max="2.3" step="0.05" value="${pdfSettings.lineHeight}" data-pdf-setting="lineHeight"></div>
      <div class="pdf-setting-row"><div class="pdf-range-heading"><label for="pdfTextWidth">Reflow text width</label><output id="pdfTextWidthOut">${pdfSettings.textWidth}px</output></div><input id="pdfTextWidth" type="range" min="320" max="1000" step="20" value="${pdfSettings.textWidth}" data-pdf-setting="textWidth"></div>
      <div class="pdf-setting-row"><label for="pdfTextAlign">Text alignment</label><select id="pdfTextAlign" data-pdf-setting="textAlign"><option value="left" ${pdfSettings.textAlign==='left'?'selected':''}>Left</option><option value="justify" ${pdfSettings.textAlign==='justify'?'selected':''}>Justified</option></select></div>
      <div class="pdf-setting-row"><label for="pdfParagraphSpacing">Paragraph spacing</label><select id="pdfParagraphSpacing" data-pdf-setting="paragraphSpacing"><option value="0.7" ${pdfSettings.paragraphSpacing<0.9?'selected':''}>Compact</option><option value="1.15" ${pdfSettings.paragraphSpacing>=0.9&&pdfSettings.paragraphSpacing<1.5?'selected':''}>Comfortable</option><option value="1.8" ${pdfSettings.paragraphSpacing>=1.5?'selected':''}>Spacious</option></select></div>
      <div class="pdf-setting-row"><label for="pdfBookLayout">Reading layout</label><select id="pdfBookLayout" data-pdf-setting="bookLayout"><option value="continuous" ${!pdfSettings.bookLayout?'selected':''}>Continuous scroll</option><option value="book" ${pdfSettings.bookLayout?'selected':''}>Book pages (experimental)</option></select></div>
      <div class="pdf-setting-row"><label for="pdfPageTurns">Reading navigation</label><select id="pdfPageTurns" data-pdf-setting="pageTurns" ${pdfSettings.bookLayout?'disabled':''}><option value="screen" ${pdfSettings.pageTurns?'selected':''}>Line-aware book turns</option><option value="source" ${!pdfSettings.pageTurns?'selected':''}>Original PDF page jumps</option></select></div>
      <div class="pdf-setting-row"><label for="pdfReadingMargins">Page margins</label><select id="pdfReadingMargins" data-pdf-setting="readingMargins">${['narrow','normal','wide'].map(v=>`<option value="${v}" ${pdfSettings.readingMargins===v?'selected':''}>${v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></div>
      <div class="pdf-setting-row"><label>Reset this document</label><button class="pdf-secondary-button" type="button" id="pdfResetSettings">Reset reading settings</button></div><div class="pdf-panel-note">Font and typography settings affect Smart Reading and Reflow Text. Original PDF pages retain their original layout. Most choices use fonts installed on your device, so the exact appearance can vary between platforms.</div>`;
  } else if (name === 'search') {
    $('#pdfPanelTitle').textContent = 'Search this PDF';
    panel.innerHTML = `<form class="pdf-search-form" id="pdfSearchForm"><label for="pdfSearchInput">Find a word or phrase</label><input id="pdfSearchInput" type="search" placeholder="Search PDF text…" value="${escapeHtml(safeParse('folio-pdf-last-query-v1',''))}" required><button type="submit" class="pdf-primary-button">Search document</button></form><div class="pdf-panel-help">Search extracts selectable text page by page. Scanned pages without OCR text cannot be searched.</div><div id="pdfSearchStatus" class="pdf-search-status"></div><div id="pdfSearchResults" class="pdf-search-results"></div><div class="pdf-panel-note">After choosing a result, use the floating Previous / Next control to move through matches without reopening search.</div>`;
  } else if (name === 'discover') {
    $('#pdfPanelTitle').textContent = 'Discover this PDF';
    panel.innerHTML = `<div class="pdf-discover-tabs" role="tablist" aria-label="PDF discovery"><button type="button" class="pdf-discover-tab" role="tab" data-pdf-discover-tab="outline" aria-selected="${discoverTab === 'outline'}">Outline</button><button type="button" class="pdf-discover-tab" role="tab" data-pdf-discover-tab="skim" aria-selected="${discoverTab === 'skim'}">Skim view</button></div><div id="pdfDiscoverContent"></div>`;
    renderPdfDiscoverPanelContent();
  } else if (name === 'contents') {
    $('#pdfPanelTitle').textContent = 'Contents';
    const items = outlineEntries.length ? outlineEntries : [];
    panel.innerHTML = items.length ? `<div class="pdf-outline-list">${items.map(item => `<button class="pdf-outline-item" type="button" data-pdf-goto-page="${item.page}" style="--outline-depth:${Math.min(4,item.depth)}"><span>${escapeHtml(item.title)}</span><small>${item.page ? `Page ${item.page}` : ''}</small></button>`).join('')}</div>` : `<div class="pdf-panel-empty"><strong>No built-in table of contents</strong><p>This PDF does not provide a navigable outline. You can still jump to any page using the page field in the toolbar.</p><div class="pdf-quick-pages">${[1, Math.ceil((pdfDocument?.numPages || 1)/4), Math.ceil((pdfDocument?.numPages || 1)/2), Math.ceil((pdfDocument?.numPages || 1)*3/4), pdfDocument?.numPages || 1].filter((v,i,a)=>v>0&&a.indexOf(v)===i).map(page=>`<button type="button" data-pdf-goto-page="${page}">Page ${page}</button>`).join('')}</div></div>`;
  } else if (name === 'saved') {
    $('#pdfPanelTitle').textContent = 'Saved places';
    if (!pdfDocument) { panel.innerHTML = '<div class="pdf-panel-empty"><p>Open a PDF to save reading positions.</p><button type="button" class="pdf-primary-button" data-pdf-panel="import">Open a PDF</button></div>'; return; }
    const bookmarks = Array.isArray(currentPdfState().bookmarks) ? currentPdfState().bookmarks : [];
    panel.innerHTML = `<label for="readerFirstMarkerName">Marker name (optional)</label><input id="readerFirstMarkerName" class="reader-first-marker-input" maxlength="120" placeholder="e.g. Chapter 4 map"><button type="button" class="pdf-upload-card pdf-save-current" id="pdfSaveCurrent"><span class="pdf-upload-icon">⌑</span><span><strong>Save current place</strong><small>Page ${currentPage} of ${pdfDocument.numPages}</small></span><span class="pdf-upload-chevron">+</span></button><div class="pdf-saved-heading"><strong>Saved in this document</strong><span>${bookmarks.length}</span></div>${bookmarks.length ? `<div class="pdf-bookmark-list">${bookmarks.map((item,index)=>`<div class="pdf-bookmark-row"><button type="button" data-pdf-goto-page="${item.page}"><strong>${escapeHtml(item.label || `Page ${item.page}`)}</strong><small>Page ${item.page} · ${new Date(item.createdAt || Date.now()).toLocaleDateString()}</small></button><button type="button" class="pdf-bookmark-delete" data-pdf-delete-bookmark="${index}" aria-label="Delete bookmark">×</button></div>`).join('')}</div>` : '<div class="pdf-list-empty">No saved places yet. Save a page to find it quickly later.</div>'}`;
  } else if (name === 'notes') {
    $('#pdfPanelTitle').textContent = 'Highlights and notes';
    if (!pdfDocument) { panel.innerHTML = '<div class="pdf-panel-empty"><p>Open a PDF to create highlights and notes.</p><button type="button" class="pdf-primary-button" data-pdf-panel="import">Open a PDF</button></div>'; return; }
    const annotations = Array.isArray(currentPdfState().annotations) ? currentPdfState().annotations.slice().sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)) : [];
    panel.innerHTML = annotations.length ? `<div class="pdf-notes-list">${annotations.map(item => `<article class="pdf-note-item"><button type="button" class="pdf-note-open" data-pdf-open-annotation="${escapeHtml(item.id)}"><small>PAGE ${item.page}${item.note ? ' · NOTE' : ' · HIGHLIGHT'}</small><strong>“${escapeHtml(item.quote.slice(0,220))}${item.quote.length>220?'…':''}”</strong>${item.note?`<p>${escapeHtml(item.note)}</p>`:''}</button><button type="button" class="pdf-bookmark-delete" data-pdf-delete-annotation="${escapeHtml(item.id)}" aria-label="Delete highlight or note">×</button></article>`).join('')}</div>` : '<div class="pdf-list-empty">No highlights or notes yet. Switch to Smart Reading or Reflow Text, select a passage, then choose Highlight or Add note.</div>';
  } else if (name === 'annotation') {
    $('#pdfPanelTitle').textContent = 'Add a note';
    if (!pendingAnnotationAnchor) { panel.innerHTML = '<div class="pdf-panel-empty"><p>Select a passage in Smart Reading or Reflow Text first.</p></div>'; return; }
    panel.innerHTML = `<div class="pdf-note-quote">“${escapeHtml(pendingAnnotationAnchor.quote.slice(0,700))}”<small>Page ${pendingAnnotationAnchor.page}</small></div><form class="pdf-url-form" id="pdfAnnotationForm"><label for="pdfAnnotationText">Your note (optional)</label><textarea id="pdfAnnotationText" rows="4" maxlength="2000" placeholder="Why is this passage important?"></textarea><button type="submit" class="pdf-primary-button">Save highlight and note</button></form>`;
  } else if (name === 'password') {
    $('#pdfPanelTitle').textContent = 'Password-protected PDF';
    panel.innerHTML = `<p class="pdf-panel-intro">This document requires a password to open.</p><form class="pdf-url-form" id="pdfPasswordForm"><label for="pdfPasswordInput">Document password</label><input id="pdfPasswordInput" type="password" autocomplete="current-password" required><button class="pdf-primary-button" type="submit">Unlock PDF</button><p class="pdf-panel-help">Your password is used only for this open session and is not saved.</p></form>`;
  }
}
function updateSavedPdfList(records) {
  const list = $('#pdfSavedList');
  if (!list || activePanel !== 'import') return;
  const panel = $('#pdfPanelBackdrop');
  if (!panel || panel.hidden) return;
  if (!records.length) { list.innerHTML = '<div class="pdf-list-empty">No PDFs saved yet. Open a file to keep it on this device.</div>'; return; }
  list.innerHTML = records.map(record => {
    const progress = readPdfState(record.id).page || 0;
    return `<div class="pdf-library-item"><button type="button" class="pdf-library-open" data-pdf-open-id="${escapeHtml(record.id)}"><span class="pdf-library-icon">PDF</span><span class="pdf-library-info"><strong>${escapeHtml(record.name || 'Untitled PDF')}</strong><small>${formatBytes(record.size || 0)}${progress ? ` · last at page ${progress}` : ''}</small></span><span class="pdf-upload-chevron">›</span></button><button type="button" class="pdf-library-remove" data-pdf-remove-id="${escapeHtml(record.id)}" aria-label="Remove ${escapeHtml(record.name || 'PDF')} from this device">×</button></div>`;
  }).join('');
}
async function resolveOutline(pdf) {
  outlineEntries = [];
  try {
    const outline = await pdf.getOutline();
    async function walk(items, depth) {
      if (!Array.isArray(items) || depth > 12) return;
      for (const item of items) {
        let page = 0;
        try {
          let destination = item.dest;
          if (typeof destination === 'string') destination = await pdf.getDestination(destination);
          if (Array.isArray(destination) && destination[0]) {
            page = typeof destination[0] === 'number' ? destination[0] + 1 : (await pdf.getPageIndex(destination[0])) + 1;
          }
        } catch (_) { /* External or damaged destination. */ }
        outlineEntries.push({ title: item.title || 'Untitled section', page, depth });
        if (item.items?.length) await walk(item.items, depth + 1);
      }
    }
    await walk(outline, 0);
  } catch (_) { outlineEntries = []; }
}
async function openPdfBlob(blob, metadata = {}) {
  if (pdfDocument && currentRecord) { if (positionSaveTimer) clearTimeout(positionSaveTimer); positionSaveTimer = 0; persistPdfState(); }
  const generation = ++openGeneration;
  navigationGeneration++;pendingResume=null;restoringAnchor=false;jumpHistory={back:[],forward:[]};
  clearTimeout(layoutTimer);layoutAnchor=null;clearBookLayout();document.body.classList.remove('reader-immersive');$('#readerExitImmersive').hidden=true;
  extractionGeneration++;
  setPdfMode(true, false);
  closePdfPanel();
  setLoading(true, 'Preparing PDF…', 'Checking the file and loading the rendering engine.', 8);
  $('#pdfViewport').hidden = true;
  $('#pdfErrorState').hidden = true;
  $('#pdfEmptyState').hidden = true;
  clearPageObservers();
  figureObserver?.disconnect(); figureObserver = null;
  if (textCacheWriteTimer) { clearTimeout(textCacheWriteTimer); textCacheWriteTimer = 0; if (currentRecord && textBlocks.length) void cachePdfText(currentRecord.id, textBlocks); }
  textByPage.clear(); textBlocks = []; reflowLoadPromises.clear(); outlineEntries = []; reflowPromise = null; activeSearchQuery = safeParse('folio-pdf-last-query-v1', '');
  pdfSkimItems = []; pdfGeneratedOutline = []; pdfSkimCacheFor = ''; pdfSkimBuildToken++; pdfSkimBuildPromise = null; pdfDiscoverOrigin = null; pdfSearchMatches = []; pdfSearchMatchIndex = -1;
  pdfDiscoverReturnVisible(false); if ($('#searchMatchNavigator')) $('#searchMatchNavigator').hidden = true;
  pdfCacheAvailable = false;
  try {
    await validatePdfBlob(blob, metadata.name || 'PDF');
    showImportProgress('Reading PDF bytes…', 14);
    if (pdfDocument) { try { await pdfDocument.destroy(); } catch (_) { /* close old worker */ } }
    if (loadingTask) { try { await loadingTask.destroy(); } catch (_) { /* close old task */ } }
    pdfDocument = null; loadingTask = null;
    const buffer = await blob.arrayBuffer();
    const id = metadata.id || await stablePdfId(buffer, `${metadata.name || 'pdf'}:${blob.size}`);
    const name = safeFileName(metadata.name || 'document.pdf');
    const sourceUrl = metadata.sourceUrl || '';
    const record = { id, name, size: blob.size, mime: 'application/pdf', sourceUrl, blob: new Blob([blob], { type: 'application/pdf' }), addedAt: metadata.addedAt || Date.now(), lastOpenedAt: Date.now() };
    showImportProgress('Saving an on-device copy…', 28);
    pdfCacheAvailable = await cachePdfRecord(record);
    currentRecord = { id, name, size: blob.size, mime: 'application/pdf', sourceUrl, addedAt: record.addedAt };
    currentBlob = record.blob;
    const pdfjs = await loadPdfJs();
    if (generation !== openGeneration) return;
    showImportProgress('Opening PDF pages…', 42);
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: true,
      fontExtraProperties: true,
      maxImageSize: 40_000_000,
      stopAtErrors: false,
      verbosity: 0
    });
    loadingTask.onProgress = progress => {
      if (progress?.total) showImportProgress(`Parsing document · ${Math.round(progress.loaded / progress.total * 100)}%`, 42 + 38 * progress.loaded / progress.total);
    };
    loadingTask.onPassword = (updatePassword, reason) => {
      pendingPasswordUpdate = updatePassword;
      openPdfPanel('password');
      const message = $('#pdfPanelBody .pdf-panel-intro');
      if (message && reason === pdfjs.PasswordResponses?.INCORRECT_PASSWORD) message.textContent = 'That password was not accepted. Try again.';
    };
    const documentProxy = await loadingTask.promise;
    if (generation !== openGeneration) { await documentProxy.destroy(); return; }
    if (documentProxy.numPages > MAX_PAGES) {
      await documentProxy.destroy();
      throw new Error(`This PDF has more than ${MAX_PAGES.toLocaleString()} pages; Folio currently supports up to ${MAX_PAGES.toLocaleString()} pages per document.`);
    }
    pdfDocument = documentProxy;
    loadingTask = null;
    const saved = readPdfState(id);
    currentPage = Math.round(clamp(saved.page || 1, 1, pdfDocument.numPages));
    pendingResume=normalizeAnchor(saved.readingAnchor,pdfDocument.numPages);
    if(pendingResume)currentPage=pendingResume.page;
    jumpHistory={back:Array.isArray(saved.jumpHistory?.back)?saved.jumpHistory.back.map(a=>normalizeAnchor(a,pdfDocument.numPages)).filter(Boolean).slice(-40):[],forward:Array.isArray(saved.jumpHistory?.forward)?saved.jumpHistory.forward.map(a=>normalizeAnchor(a,pdfDocument.numPages)).filter(Boolean).slice(-40):[]};
    visitedPdfPages = new Set(Array.isArray(saved.visitedPages) ? saved.visitedPages : []);
    visitedPdfPages.add(currentPage);
    zoomMode = ['width', 'page'].includes(saved.zoomMode) ? saved.zoomMode : String(clamp(saved.zoomMode || 1, 0.35, 3));
    viewMode = ['scroll', 'single', 'reflow', 'smart', 'technical'].includes(saved.viewMode) ? saved.viewMode : 'scroll';
    rotation = [0, 90, 180, 270].includes(saved.rotation) ? saved.rotation : 0;
    if (saved.settings && typeof saved.settings === 'object') { pdfSettings = normalizeSettings(saved.settings); writeLocal(PDF_SETTINGS_KEY, pdfSettings); }
    applyPdfSettings();
    $('#pdfViewMode').value = viewMode;
    const zoomSelect = $('#pdfZoomMode');
    const zoomValue = zoomMode;
    if (![...zoomSelect.options].some(option => option.value === zoomValue)) {
      const option = document.createElement('option'); option.value = zoomValue; option.textContent = `${Math.round(Number(zoomValue) * 100)}%`; zoomSelect.appendChild(option);
    }
    zoomSelect.value = zoomValue;
    $('#pdfDocumentTitle').textContent = name.replace(/\.pdf$/i, '') || 'Untitled PDF';
    $('#pdfDocumentMeta').textContent = `${pdfDocument.numPages.toLocaleString()} pages · ${formatBytes(blob.size)}${sourceUrl ? ' · Online source' : ' · Local file'}`;
    window.FolioProgress?.setBook({
      id, title: name.replace(/\.pdf$/i, '') || 'Untitled PDF', type: 'pdf', url: sourceUrl,
      progress: Math.round(currentPage / pdfDocument.numPages * 100), position: currentPage, total: pdfDocument.numPages,
      positionLabel: `Page ${currentPage} of ${pdfDocument.numPages}`
    });
    $('#pdfOfflineIndicator').classList.toggle('is-available', pdfCacheAvailable || Boolean(metadata.cached));
    $('#pdfOfflineIndicator').title = pdfCacheAvailable ? 'Saved on this device' : 'This document may not be available after you leave this session';
    await buildPageFrames();
    if (generation !== openGeneration) return;
    await resolveOutline(pdfDocument);
    if (generation !== openGeneration) return;
    setLoading(false);
    $('#pdfEmptyState').hidden = true;
    $('#pdfViewport').hidden = false;
    if (['reflow', 'smart', 'technical'].includes(viewMode)) updateViewMode(viewMode);
    if(!readingReflow())resumeAfterPreparation();
    setStatus(`Page ${currentPage} of ${pdfDocument.numPages}${pdfCacheAvailable ? ' · saved on this device' : ' · session only'}`);
    if (pdfCacheAvailable) {
      try { localStorage.setItem(LAST_PDF_KEY, id); localStorage.setItem(LAST_MODE_KEY, 'pdf'); } catch (_) { /* optional */ }
      void touchPdfRecord(id);
    } else {
      try { localStorage.setItem(LAST_MODE_KEY, 'pdf'); } catch (_) { /* optional */ }
      notify('PDF opened for this session. Local storage is full or unavailable; keep the original file.');
    }
    document.title = `${name.replace(/\.pdf$/i, '') || 'PDF'} — Folio Reader`;
    window.dispatchEvent(new CustomEvent('folio:library-changed'));
    queuePositionSave();
    return true;
  } catch (error) {
    if (generation !== openGeneration) return;
    console.error('Folio PDF open failed:', error?.message || error);
    showPdfError(error?.message || 'The PDF could not be opened.');
  }
}
async function loadCachedPdf(id) {
  try {
    const record = await getPdfRecord(id);
    if (!record?.blob) throw new Error('The saved PDF is no longer available in local storage.');
    return await openPdfBlob(record.blob, { ...record, cached: true });
  } catch (error) {
    setPdfMode(true, false);
    showPdfError(`${error?.message || 'The saved PDF could not be reopened.'} Open it again from your device or import its link.`);
  }
}
async function handleSelectedFile(file) {
  if (!file) return;
  closePdfPanel();
  try { return await openPdfBlob(file, { name: file.name, sourceUrl: '' }); }
  catch (error) { showPdfError(error?.message || 'The selected file could not be opened.'); }
}
async function handleRemoteUrl(raw) {
  const messageNode = $('#pdfImportProgressText');
  const progress = $('#pdfImportProgress');
  if (progress) progress.hidden = false;
  try {
    persistPdfState();
    setPdfMode(true, false);
    setLoading(true, 'Downloading PDF…', 'Checking the remote address.', 4);
    $('#pdfViewport').hidden = true;
    const fetched = await fetchPdfUrl(raw);
    if (messageNode) messageNode.textContent = `Downloaded ${formatBytes(fetched.blob.size)}. Opening…`;
    closePdfPanel();
    return await openPdfBlob(fetched.blob, fetched);
  } catch (error) {
    if (messageNode) messageNode.textContent = error?.message || 'Could not fetch the PDF.';
    setPdfMode(true, false);
    showPdfError(error?.message || 'Could not fetch the PDF.');
    openPdfPanel('import');
    const message = $('#pdfImportProgressText');
    if (message) message.textContent = error?.message || 'Could not fetch the PDF.';
  }
}
function restoreLastPdfIfNeeded() {
  let mode = 'pdf', id = '';
  try { mode = localStorage.getItem(LAST_MODE_KEY) || 'pdf'; id = localStorage.getItem(LAST_PDF_KEY) || ''; } catch (_) { /* storage may be disabled */ }
  if (mode !== 'pdf') return;
  setPdfMode(true, false);
  if (id) void loadCachedPdf(id);
  else { $('#pdfEmptyState').hidden = false; setStatus('Choose a PDF to continue reading.'); }
}
function openDownload() {
  if (!currentBlob || !currentRecord) return;
  const url = URL.createObjectURL(currentBlob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeFileName(currentRecord.name || 'document.pdf');
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
function applySearchMarks(query) {
  if (!['reflow', 'smart'].includes(viewMode)) return;
  activeSearchQuery = query || '';
  writeLocal('folio-pdf-reflow-search-v1', activeSearchQuery);
  refreshRenderedReflowPages();
}
async function searchPdf(query) {
  const q = String(query || '').trim();
  const status = $('#pdfSearchStatus'), resultsHost = $('#pdfSearchResults');
  if (!q) { status.textContent = 'Enter a word or phrase.'; resultsHost.innerHTML = ''; return; }
  if (!pdfDocument) { status.textContent = 'Open a PDF first.'; return; }
  writeLocal('folio-pdf-last-query-v1', q);
  activeSearchQuery = q;
  pdfSearchMatches = []; pdfSearchMatchIndex = -1;
  if ($('#searchMatchNavigator')) $('#searchMatchNavigator').hidden = true;
  if (currentRecord && textByPage.size === 0) { try { const cache = await getPdfTextCache(currentRecord.id); if (Array.isArray(cache?.blocks)) textByPage = new Map(cache.blocks.map(block => [block.page, block])); } catch (_) { /* Search still works from the PDF itself. */ } }
  status.textContent = 'Searching selectable text…';
  resultsHost.innerHTML = '';
  const matches = [];
  const lower = q.toLocaleLowerCase();
  const generation = openGeneration;
  for (let page = 1; page <= pdfDocument.numPages; page++) {
    if (generation !== openGeneration) return;
    const result = await extractPageText(page).catch(() => ({ text: '', paragraphs: [] }));
    let offset = 0;
    const lowerText = result.text.toLocaleLowerCase();
    while ((offset = lowerText.indexOf(lower, offset)) !== -1) {
      const start = Math.max(0, offset - 70), end = Math.min(result.text.length, offset + q.length + 90);
      matches.push({ page, snippet: result.text.slice(start, end), offset });
      offset += Math.max(1, lower.length);
      if (matches.length >= 100) break;
    }
    if (matches.length >= 100) break;
    if (page % 8 === 0) {
      status.textContent = `Searched ${page} of ${pdfDocument.numPages} pages…`;
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }
  if (['reflow', 'smart'].includes(viewMode)) { activeSearchQuery = q; refreshRenderedReflowPages(); }
  status.textContent = matches.length ? `${matches.length}${matches.length === 100 ? '+' : ''} match${matches.length === 1 ? '' : 'es'} found` : 'No matching text found. Use page-by-page OCR for scanned pages in Smart Reading.';
  pdfSearchMatches = matches;
  resultsHost.innerHTML = matches.map((match, index) => {
    const snippet = escapeHtml(match.snippet);
    const safeQuery = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const marked = snippet.replace(new RegExp(safeQuery, 'ig'), value => `<mark>${value}</mark>`);
    return `<button type="button" class="pdf-search-result" data-pdf-search-index="${index}"><span><strong>Page ${match.page}</strong><small>Match ${index + 1}</small></span><p>${marked}</p></button>`;
  }).join('');
}
window.addEventListener('folio:apply-reading-preset', event => {
  const details = event.detail || {};
  if (!details.pdfSettings) return;
  pdfSettings = normalizeSettings({ ...pdfSettings, ...details.pdfSettings });
  savePdfSettings();
  if (pdfDocument && details.viewMode && ['scroll', 'single', 'reflow', 'smart', 'technical'].includes(details.viewMode)) updateViewMode(details.viewMode);
});
window.addEventListener('folio:resume-reading', event => {
  const item = event.detail || {};
  if (item.type !== 'pdf' || !item.id) return;
  void (async () => {
    try {
      const record = await getPdfRecord(item.id);
      if (!record?.blob) { notify('This PDF is not available in the on-device library. Open it again from your device.'); openPdfPanel('import'); return; }
      await openPdfBlob(record.blob, record);
    } catch (error) { notify(error?.message || 'Could not resume this PDF.'); }
  })();
});

function bindEvents() {
  const readerMenu = $('#readerFirstMenu');
  readerMenu.addEventListener('click', event => { if (event.target.closest('button') && !event.target.closest('.reader-first-zoom')) readerMenu.open = false; });
  document.addEventListener('click', event => { if (readerMenu.open && !readerMenu.contains(event.target)) readerMenu.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') readerMenu.open = false; });
  $('#readerFirstInfo').addEventListener('click', () => openPdfPanel('information'));
  $('#readerEnterImmersive').addEventListener('click',()=>{closePdfPanel();setReaderImmersive(true);});
  $('#readerExitImmersive').addEventListener('click',()=>setReaderImmersive(false));
  $('#readerFirstHistory').addEventListener('click',()=>openPdfPanel('history'));
  document.addEventListener('click',event=>{const target=event.target.closest('[data-reading-history]');if(target)moveReadingHistory(Number(target.dataset.readingHistory));});
  $('#readerFirstProgress').addEventListener('click', () => $('#progressOpen').click());
  $('#readerFirstLegacy').addEventListener('click', () => window.FolioImport?.openLibrary());
  $('#pdfOpenButton').addEventListener('click', () => openPdfPanel('import'));
  $('#pdfPanelClose').addEventListener('click', closePdfPanel);
  $('#pdfPanelBackdrop').addEventListener('click', event => { if (event.target === $('#pdfPanelBackdrop')) closePdfPanel(); });
  $('#pdfFileInput').addEventListener('change', event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void handleSelectedFile(file);
  });
  // Keep the currently open PDF active. This control switches the PDF to
  // reflowable text; it must never exit PDF mode and reveal the default HTML book.
  $('#pdfReturnText').addEventListener('click', () => {
    closePdfPanel();
    updateViewMode('reflow');
    $('#pdfViewport').hidden = false;
    $('#pdfReflowContent').focus?.({ preventScroll: true });
  });
  document.addEventListener('click', async event => {
    const panelTrigger = event.target.closest('[data-pdf-panel]');
    if (panelTrigger) { event.preventDefault(); if (panelTrigger.dataset.pdfPanel === 'study') window.FolioStudyDesk?.open(); else if (panelTrigger.dataset.pdfPanel === 'language') window.FolioLanguageLearning?.open(); else openPdfPanel(panelTrigger.dataset.pdfPanel); return; }
    const discoverTabButton = event.target.closest('[data-pdf-discover-tab]');
    if (discoverTabButton) { discoverTab = discoverTabButton.dataset.pdfDiscoverTab === 'skim' ? 'skim' : 'outline'; renderPdfDiscoverPanelContent(); if (discoverTab === 'skim' && !pdfSkimItems.length && !getPdfSkimCache()[currentRecord?.id]) renderPdfDiscoverPanelContent(); return; }
    if (event.target.closest('[data-pdf-discover-build]')) { void buildPdfSkimGuide(); return; }
    if (event.target.closest('[data-pdf-discover-cancel]')) { pdfSkimBuildToken++; pdfSkimBuildPromise = null; renderPdfDiscoverPanelContent(); notify('Skim guide scan cancelled.'); return; }
    const discoverGoto = event.target.closest('[data-pdf-discover-goto]');
    if (discoverGoto) { const page = Number(discoverGoto.dataset.pdfDiscoverGoto); capturePdfDiscoverOrigin(); closePdfPanel(); jumpToPage(page); return; }
    const searchResult = event.target.closest('[data-pdf-search-index]');
    if (searchResult) { selectPdfSearchMatch(Number(searchResult.dataset.pdfSearchIndex) || 0, true); return; }
    const goto = event.target.closest('[data-pdf-goto-page]');
    if (goto) { const page = Number(goto.dataset.pdfGotoPage); closePdfPanel(); jumpToPage(page); return; }
    const openId = event.target.closest('[data-pdf-open-id]');
    if (openId) { const id = openId.dataset.pdfOpenId; closePdfPanel(); await loadCachedPdf(id); return; }
    const removeId = event.target.closest('[data-pdf-remove-id]');
    if (removeId) {
      try { await removePdfRecord(removeId.dataset.pdfRemoveId); renderPanel('import'); notify('Removed the PDF from this device.'); }
      catch (error) { notify(error?.message || 'Could not remove the PDF.'); }
      return;
    }
    const deletePlace = event.target.closest('[data-pdf-delete-bookmark]');
    if (deletePlace) { deleteBookmark(deletePlace.dataset.pdfDeleteBookmark); return; }
    const deleteAnnotation = event.target.closest('[data-pdf-delete-annotation]');
    if (deleteAnnotation) { deleteAnnotationById(deleteAnnotation.dataset.pdfDeleteAnnotation); return; }
    const openAnnotationButton = event.target.closest('[data-pdf-open-annotation]');
    if (openAnnotationButton) { void openAnnotation(openAnnotationButton.dataset.pdfOpenAnnotation); return; }
    const showOriginal = event.target.closest('[data-pdf-show-original-page]');
    if (showOriginal) { const page = Number(showOriginal.dataset.pdfShowOriginalPage); const section = showOriginal.closest('.pdf-reflow-page'); if (section) { void toggleInlineSource(section, page, showOriginal); } else { updateViewMode('scroll'); goToPage(page); } return; }
    const ocrButton = event.target.closest('[data-pdf-ocr-page]');
    if (ocrButton) { void runOcrPage(Number(ocrButton.dataset.pdfOcrPage)); return; }
    if (event.target.closest('[data-pdf-selection-dismiss]')) { hideSelectionToolbar(); return; }
    const selectionAction = event.target.closest('[data-pdf-annotation-action]');
    if (selectionAction) {
      if (!pendingAnnotationAnchor) { notify('Select a passage first.'); return; }
      const annotationAction = selectionAction.dataset.pdfAnnotationAction;
      if (annotationAction === 'highlight') saveAnnotation(pendingAnnotationAnchor, '', 'yellow');
      else if (annotationAction === 'highlight-green') saveAnnotation(pendingAnnotationAnchor, '', 'green');
      else if (annotationAction === 'highlight-blue') saveAnnotation(pendingAnnotationAnchor, '', 'blue');
      else if (annotationAction === 'study-note') window.FolioStudyDesk?.capturePdfSelection({ ...pendingAnnotationAnchor, kind: 'note' });
      else openPdfPanel('annotation');
      return;
    }
    const resetPdfSettings = event.target.closest('#pdfResetSettings');
    if (resetPdfSettings) { pdfSettings = normalizeSettings(defaultSettings); savePdfSettings(); renderPanel('settings'); return; }
    const retryPage = event.target.closest('[data-pdf-retry-page]');
    if (retryPage) { releasePage(Number(retryPage.dataset.pdfRetryPage)); void renderPage(Number(retryPage.dataset.pdfRetryPage)); return; }
    const modeButton = event.target.closest('[data-pdf-view]');
    if (modeButton) { updateViewMode(modeButton.dataset.pdfView); return; }
    const choose = event.target.closest('#pdfChooseFile');
    if (choose) { $('#pdfFileInput').click(); return; }
    const refreshSaved = event.target.closest('#pdfRefreshSaved');
    if (refreshSaved) { renderPanel('import'); return; }
    const saveCurrent = event.target.closest('#pdfSaveCurrent');
    if (saveCurrent) { saveBookmark($('#readerFirstMarkerName')?.value); renderPanel('saved'); return; }
    const settingChoice = event.target.closest('[data-pdf-setting][data-value]');
    if (settingChoice) {
      const key = settingChoice.dataset.pdfSetting, val = settingChoice.dataset.value;
      if (key === 'theme') { pdfSettings.theme = val === 'oled' ? 'moonlit' : val; pdfSettings.trueBlack = val === 'oled'; window.dispatchEvent(new CustomEvent('folio:pdf-theme-change', { detail: { theme: pdfSettings.theme, trueBlack: pdfSettings.trueBlack } })); }
      else if (key === 'font') pdfSettings.font = val;
      savePdfSettings();
      const sample = $('#pdfFontSample'); if (sample) sample.style.fontFamily = FONT_BY_VALUE[pdfSettings.font]?.stack || FONT_BY_VALUE.literary.stack;
      return;
    }
  });
  document.addEventListener('input', event => {
    const target = event.target.closest('[data-pdf-setting]');
    if (!target) return;
    const key = target.dataset.pdfSetting;
    if (['fontSize', 'lineHeight', 'textWidth', 'paragraphSpacing'].includes(key)) {
      pdfSettings[key] = Number(target.value);
      if (key === 'fontSize' && $('#pdfFontSizeOut')) $('#pdfFontSizeOut').textContent = `${pdfSettings.fontSize}px`;
      if (key === 'lineHeight' && $('#pdfLineHeightOut')) $('#pdfLineHeightOut').textContent = `${pdfSettings.lineHeight.toFixed(2)}×`;
      if (key === 'textWidth' && $('#pdfTextWidthOut')) $('#pdfTextWidthOut').textContent = `${pdfSettings.textWidth}px`;
      savePdfSettings();
    }
  });
  document.addEventListener('change', event => {
    const target = event.target.closest('[data-pdf-setting]');
    if (target && ['font', 'textAlign', 'paragraphSpacing','pageTurns','readingMargins','bookLayout'].includes(target.dataset.pdfSetting)) {
      const key = target.dataset.pdfSetting;
      pdfSettings[key] = key === 'paragraphSpacing' ? Number(target.value) : key==='pageTurns' ? target.value==='screen' : key==='bookLayout' ? target.value==='book' : target.value;
      savePdfSettings();
      const sample = $('#pdfFontSample'); if (sample) sample.style.fontFamily = FONT_BY_VALUE[pdfSettings.font]?.stack || FONT_BY_VALUE.literary.stack;
    }
  });
  document.addEventListener('submit', event => {
    if (event.target.id === 'pdfUrlForm') {
      event.preventDefault();
      const url = $('#pdfUrlInput').value;
      const button = $('#pdfUrlSubmit');
      button.disabled = true; button.textContent = 'Fetching…';
      void handleRemoteUrl(url).finally(() => { if (button.isConnected) { button.disabled = false; button.textContent = 'Fetch PDF'; } });
    } else if (event.target.id === 'pdfSearchForm') {
      event.preventDefault(); void searchPdf($('#pdfSearchInput').value);
    } else if (event.target.id === 'pdfAnnotationForm') {
      event.preventDefault();
      const anchor = pendingAnnotationAnchor;
      const note = $('#pdfAnnotationText')?.value || '';
      closePdfPanel();
      saveAnnotation(anchor, note);
    } else if (event.target.id === 'pdfPasswordForm') {
      event.preventDefault();
      const password = $('#pdfPasswordInput').value;
      if (pendingPasswordUpdate) { const update = pendingPasswordUpdate; pendingPasswordUpdate = null; closePdfPanel(); update(password); }
    }
  });
  $('#pdfPreviousPage').addEventListener('click', () => turnReadingScreen(-1));
  $('#pdfNextPage').addEventListener('click', () => turnReadingScreen(1));
  $('#pdfPageInput').addEventListener('change', () => jumpToPage(Number($('#pdfPageInput').value)));
  $('#pdfPageInput').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); jumpToPage(Number($('#pdfPageInput').value)); $('#pdfPageInput').blur(); } });
  $('#pdfZoomOut').addEventListener('click', () => zoomBy(-0.1));
  $('#pdfZoomIn').addEventListener('click', () => zoomBy(0.1));
  $('#pdfZoomMode').addEventListener('change', event => {
    zoomMode = ['width', 'page'].includes(event.target.value) ? event.target.value : String(clamp(event.target.value, 0.35, 3));
    rerenderNearbyPages(); queuePositionSave();
  });
  $('#pdfViewMode').addEventListener('change', event => updateViewMode(event.target.value));
  $('#pdfTechnicalOriginalOnly')?.addEventListener('click', () => updateViewMode('single'));
  const forceTechnicalText = () => { technicalForcePages.add(currentPage); void renderTechnicalPage(currentPage); };
  $('#pdfTechnicalTryText')?.addEventListener('click', forceTechnicalText);
  $('#pdfTechnicalFallbackTryText')?.addEventListener('click', forceTechnicalText);
  $('#pdfTechnicalNextPage')?.addEventListener('click', () => goToPage(currentPage + 1));
  $('#pdfRotate').addEventListener('click', rotatePages);
  $('#pdfDownload').addEventListener('click', openDownload);
  $('#pdfFullscreen').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $('#pdfViewport').requestFullscreen();
    } catch (_) { notify('Fullscreen is not available in this browser.'); }
  });
  $('#pdfDockPrev').addEventListener('click', () => goToPage(currentPage - 1));
  $('#pdfDockNext').addEventListener('click', () => goToPage(currentPage + 1));
  $('#pdfDockSave').addEventListener('click', saveBookmark);
  $('#pdfDockDisplay').addEventListener('click', () => openPdfPanel('settings'));
  $('#pdfViewport').addEventListener('scroll', () => {
    if(bookActive()&&!bookState.promise&&!restoringAnchor){const a=captureBookAnchor();if(a&&a.page!==currentPage)updateCurrentPage(a.page,false);}
    if(readingReflow()&&!restoringAnchor&&!pendingResume)queuePositionSave();
    if (viewMode === 'scroll' && pageObserver) {
      if (fallbackScrollRaf) return;
      fallbackScrollRaf = requestAnimationFrame(() => {
        fallbackScrollRaf = 0;
        const page = visiblePageCandidate();
        updateCurrentPage(page);
      });
    }
  }, { passive: true });
  let bookTouch=null;
  $('#pdfViewport').addEventListener('touchstart',event=>{const t=event.touches[0];bookTouch=bookActive()&&event.touches.length===1?{x:t.clientX,y:t.clientY}:null;},{passive:true});
  $('#pdfViewport').addEventListener('touchend',event=>{if(!bookTouch)return;const t=event.changedTouches[0],dx=t.clientX-bookTouch.x,dy=t.clientY-bookTouch.y;bookTouch=null;if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.6&&!window.getSelection()?.toString())turnReadingScreen(dx<0?1:-1);},{passive:true});
  $('#pdfReflowContent').addEventListener('mouseup', () => window.setTimeout(showSelectionToolbar, 0));
  $('#pdfReflowContent').addEventListener('touchend', () => window.setTimeout(showSelectionToolbar, 100), { passive: true });
  document.addEventListener('selectionchange', () => {
    if (pdfSelectionToolbar && !window.getSelection()?.toString().trim()) pdfSelectionToolbar.hidden = true;
  });
  window.addEventListener('resize', () => { if (!pdfDocument) return; if(bookActive()){if(restoringAnchor||pendingResume||bookState.promise)return;const anchor=layoutAnchor||captureBookAnchor();measureBookLayout();scheduleLayoutRestore(anchor);} else if (viewMode === 'technical') void renderTechnicalPage(currentPage); else if (!['reflow', 'smart'].includes(viewMode)) rerenderNearbyPages(); }, { passive: true });
  window.addEventListener('folio:discover-return-pdf', () => restorePdfDiscoverOrigin());
  window.addEventListener('folio:pdf-search-navigate', event => navigatePdfSearch(Number(event.detail?.direction) || 1));
  window.addEventListener('folio:pdf-search-close', () => { pdfSearchMatches = []; pdfSearchMatchIndex = -1; $('#searchMatchNavigator').hidden = true; });
  window.addEventListener('beforeunload', () => { if (positionSaveTimer) clearTimeout(positionSaveTimer); persistPdfState(); });
  window.addEventListener('pagehide',()=>persistPdfState());
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persistPdfState();});
  // When a PDF is active, the global search/settings/library controls should open PDF tools.
  for (const [id, panelName] of [['searchOpen', 'search'], ['settingsOpen', 'settings'], ['libraryOpen', 'import'], ['studyDeskOpen', 'study']]) {
    $(`#${id}`).addEventListener('click', event => {
      if (!document.body.classList.contains('pdf-mode')) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (panelName === 'study') window.FolioStudyDesk?.open(); else openPdfPanel(panelName);
    }, true);
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && activePanel) closePdfPanel();
    else if(event.key==='Escape'&&document.body.classList.contains('reader-immersive')){setReaderImmersive(false);return;}
    if (!document.body.classList.contains('pdf-mode') || activePanel || !pdfDocument) return;
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (['input','textarea','select','button','summary','a'].includes(tag)||event.altKey||event.ctrlKey||event.metaKey) return;
    if (event.key === 'ArrowLeft'||(readingReflow()&&(pdfSettings.pageTurns||pdfSettings.bookLayout)&&event.key==='PageUp')) { event.preventDefault(); turnReadingScreen(-1); }
    if (event.key === 'ArrowRight'||(readingReflow()&&(pdfSettings.pageTurns||pdfSettings.bookLayout)&&event.key==='PageDown')) { event.preventDefault(); turnReadingScreen(1); }
    if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomBy(0.1); }
    if (event.key === '-') { event.preventDefault(); zoomBy(-0.1); }
  });
}

// Public, narrow bridge used by the shared Research & Study Desk.
window.FolioPDFStudy = {
  getCurrentDocument() {
    if (!currentRecord || !pdfDocument) return null;
    const state = currentPdfState();
    return {
      key: `pdf:${currentRecord.id}`,
      id: currentRecord.id,
      type: 'pdf',
      title: currentRecord.name || 'Untitled PDF',
      author: '',
      sourceUrl: /^https:\/\//i.test(String(currentRecord.sourceUrl || '')) ? currentRecord.sourceUrl : '',
      currentPage,
      pageCount: pdfDocument.numPages,
      annotations: Array.isArray(state.annotations) ? state.annotations : [],
      updatedAt: state.updatedAt || Date.now()
    };
  },
  async getLanguageContent(onProgress = () => {}, shouldCancel = () => false) {
    if (!currentRecord || !pdfDocument) return null;
    const recordId = currentRecord.id;
    const docAtStart = pdfDocument;
    const total = docAtStart.numPages;
    const blocks = [];
    for (let page = 1; page <= total; page++) {
      if (shouldCancel() || recordId !== currentRecord?.id || docAtStart !== pdfDocument) return null;
      let value = textBlocks[page - 1];
      if (!value || value.pending || !Array.isArray(value.paragraphs)) value = await extractPageText(page);
      if (shouldCancel() || recordId !== currentRecord?.id || docAtStart !== pdfDocument) return null;
      textBlocks[page - 1] = value;
      if (value.text) blocks.push({ id: `pdf-page-${page}`, type: value.complex ? 'complex' : 'paragraph', text: value.text, section: value.complex ? 'Complex page layout' : `Page ${page}`, page, complex: Boolean(value.complex) });
      if (page % 3 === 0 || page === total) onProgress(page, total);
      if (page % 3 === 0) { schedulePdfTextCache(); await new Promise(resolve => setTimeout(resolve, 0)); }
    }
    schedulePdfTextCache();
    return { document: this.getCurrentDocument(), blocks };
  },
  openAnnotation(id) { if (!(currentPdfState().annotations || []).some(item => item.id === id)) return false; void openAnnotation(id); return true; },
  navigateToPage(pageNumber) {
    if (!pdfDocument) return false;
    const page = Math.round(clamp(pageNumber, 1, pdfDocument.numPages));
    window.dispatchEvent(new CustomEvent('folio:close-modals'));
    if (['reflow', 'smart'].includes(viewMode)) void ensureReflowPage(page).then(() => goToPage(page));
    else goToPage(page);
    return true;
  },
  deleteAnnotation(id) {
    if (!currentRecord || !(currentPdfState().annotations || []).some(item => item.id === id)) return false;
    deleteAnnotationById(id);
    return true;
  },
  updateAnnotationNote(id, note, label = '', color = undefined) {
    if (!currentRecord) return false;
    const states = safeParse(PDF_STATES_KEY, {});
    const state = states[currentRecord.id] && typeof states[currentRecord.id] === 'object' ? states[currentRecord.id] : {};
    const annotations = Array.isArray(state.annotations) ? state.annotations.slice() : [];
    const index = annotations.findIndex(item => item.id === id);
    if (index < 0) return false;
    const nextColor = ['yellow', 'green', 'blue'].includes(String(color || '').toLowerCase()) ? String(color).toLowerCase() : annotations[index].color || 'yellow';
    annotations[index] = { ...annotations[index], note: String(note || '').trim().slice(0, 2000), label: String(label || '').trim().slice(0, 140), color: nextColor, updatedAt: Date.now() };
    states[currentRecord.id] = { ...state, annotations, updatedAt: Date.now() };
    writeLocal(PDF_STATES_KEY, states);
    const item = annotations[index];
    if (['reflow', 'smart'].includes(viewMode)) refreshReflowPage(item.page);
    renderPanel('notes');
    return true;
  }
};

window.addEventListener('folio:theme-change', event => { const theme = event.detail?.theme; if (!['washi','xuan','library','zen','moonlit'].includes(theme)) return; pdfSettings.theme = theme; pdfSettings.trueBlack = Boolean(event.detail?.trueBlack); savePdfSettings(); applyPdfSettings(); });

// This is intentionally a tiny, permanent dock. It is hidden outside PDF mode.
function createPdfMobileDock() {
  const nav = document.createElement('nav');
  nav.id = 'pdfMobileDock';
  nav.className = 'pdf-mobile-dock';
  nav.setAttribute('aria-label', 'PDF reader controls');
  nav.hidden = true;
  nav.innerHTML = '<button type="button" id="pdfDockPrev"><span aria-hidden="true">‹</span><small>Previous</small></button><button type="button" id="pdfDockSave"><span aria-hidden="true">⌑</span><small>Save place</small></button><button type="button" id="pdfDockDisplay"><span aria-hidden="true">☷</span><small>Display</small></button><button type="button" id="pdfDockAmbient" data-ambient-open aria-label="Ambient sound"><span aria-hidden="true">♫</span><small>Ambient</small></button><button type="button" id="pdfDockNext"><span aria-hidden="true">›</span><small>Next</small></button>';
  document.querySelector('.app-frame').appendChild(nav);
}

window.FolioPDFLibrary={
  savePosition(){persistPdfState();},
  async list(){return (await listPdfRecords()).map(({id,name,addedAt,lastOpenedAt})=>({id,name,addedAt,lastOpenedAt,page:readPdfState(id).page}));},
  async open(id){return Boolean(await loadCachedPdf(id));},
  async openSource(id,page){
    if(!/^pdf-[a-f0-9]{64}$/.test(id)||!Number.isInteger(page)||page<1)return false;
    const record=await getPdfRecord(id);if(!record?.blob)return false;
    if(!await openPdfBlob(record.blob,{...record,cached:true}))return false;
    pendingResume=null;restoringAnchor=false;navigationGeneration++;clearTimeout(layoutTimer);layoutAnchor=null;
    updateViewMode('scroll');goToPage(page,false);queuePositionSave();return true;
  },
  async openFile(file){return Boolean(await handleSelectedFile(file));},
  async openUrl(url){return Boolean(await handleRemoteUrl(url));},
  async remove(id){if(currentRecord?.id===id){if(positionSaveTimer)clearTimeout(positionSaveTimer);positionSaveTimer=0;currentRecord=null;currentBlob=null;clearPageObservers();$('#pdfViewport').hidden=true;$('#pdfEmptyState').hidden=false;}await removePdfRecord(id);window.dispatchEvent(new CustomEvent('folio:library-changed'));},
  leave(){if(document.body.classList.contains('pdf-mode')){persistPdfState();closePdfPanel();setPdfMode(false);openGeneration++;navigationGeneration++;extractionGeneration++;pendingResume=null;restoringAnchor=false;clearPageObservers();figureObserver?.disconnect();figureObserver=null;}}
};
createPdfMobileDock();
pdfSelectionToolbar = document.createElement('div');
pdfSelectionToolbar.className = 'pdf-selection-toolbar';
pdfSelectionToolbar.hidden = true;
pdfSelectionToolbar.setAttribute('role', 'toolbar');
pdfSelectionToolbar.setAttribute('aria-label', 'Selected passage actions');
pdfSelectionToolbar.innerHTML = '<button type="button" data-pdf-annotation-action="highlight">Yellow</button><button type="button" data-pdf-annotation-action="highlight-green">Green</button><button type="button" data-pdf-annotation-action="highlight-blue">Blue</button><button type="button" data-pdf-annotation-action="note">Note</button><button type="button" data-pdf-annotation-action="study-note">Study desk</button><button type="button" data-pdf-selection-dismiss>×</button>';
document.body.appendChild(pdfSelectionToolbar);
pdfSelectionToolbar.addEventListener('click', event => { if (event.target.closest('[data-pdf-selection-dismiss]')) hideSelectionToolbar(); });
bindEvents();
updatePdfTheme();
restoreLastPdfIfNeeded();
