/* Versioned, local-first backup for Folio reading state. PDF binary files are intentionally excluded. */
(() => {
  'use strict';
  const SCHEMA = 1;
  const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
  const KEYS = [
    'folio-reading-progress-v1', 'folio-reading-management-v1',
    'folio-settings-v1', 'folio-library-v1', 'folio-bookmarks-v1', 'folio-positions-v1',
    'folio-pdf-settings-v1', 'folio-pdf-states-v1', 'folio-last-reader-mode-v1', 'folio-last-pdf-id-v1', 'folio-last-html-id-v1', 'folio-unified-library-v1',
    'folio-study-workspaces-v1', 'folio-language-settings-v1', 'folio-language-vocabulary-v1',
    'folio-language-positions-v1'
  ];
  const $ = (selector, root = document) => root.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  let pending = null;
  function setStatus(message) { const node = $('#progressBackupStatus'); if (node) node.textContent = message; }
  const PLAIN_STRING_KEYS = new Set(['folio-last-reader-mode-v1', 'folio-last-pdf-id-v1','folio-last-html-id-v1']);
  function readJson(raw, key) { try { return JSON.parse(raw); } catch (_) { if (PLAIN_STRING_KEYS.has(key)) return raw; throw new Error(`Backup entry “${key}” is not valid JSON.`); } }
  function serializeStorageValue(key, value) { return PLAIN_STRING_KEYS.has(key) ? String(value ?? '') : JSON.stringify(value); }
  function buildBackup() {
    const storage = {};
    for (const key of KEYS) {
      const raw = localStorage.getItem(key);
      if (raw !== null) storage[key] = readJson(raw, key);
    }
    const backup = { product: 'Folio Reader', schemaVersion: SCHEMA, exportedAt: new Date().toISOString(), includesDocumentFiles: false, storage };
    return backup;
  }
  function downloadBackup() {
    try {
      const backup = buildBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = `folio-reading-backup-${new Date().toISOString().slice(0,10)}.json`;
      document.body.appendChild(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setStatus('JSON backup created. Cached book and PDF binary files are not included.');
      return backup;
    } catch (error) { setStatus(error?.message || 'Could not create the backup.'); return null; }
  }
  function validateBackup(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The selected file is not a Folio backup object.');
    if (value.product !== 'Folio Reader') throw new Error('This file is not a Folio Reader backup.');
    if (value.schemaVersion !== SCHEMA) throw new Error(`Unsupported backup version (${String(value.schemaVersion)}). Expected ${SCHEMA}.`);
    if (!value.storage || typeof value.storage !== 'object' || Array.isArray(value.storage)) throw new Error('The backup has no storage section.');
    const safe = {};
    for (const [key, data] of Object.entries(value.storage)) {
      if (!KEYS.includes(key)) continue;
      // Verify JSON-serializability and constrain each record to the supported data model.
      let serialized;
      try { serialized = JSON.stringify(data); } catch (_) { throw new Error(`Backup entry “${key}” cannot be read.`); }
      if (serialized.length > 10_000_000) throw new Error(`Backup entry “${key}” is too large.`);
      if (key === 'folio-reading-progress-v1' && (!data || typeof data !== 'object' || typeof data.books !== 'object' || !Array.isArray(data.sessions))) throw new Error('Reading progress has an invalid structure.');
      if (key === 'folio-pdf-states-v1' && (!data || typeof data !== 'object' || Array.isArray(data))) throw new Error('PDF reading states have an invalid structure.');
      if (key === 'folio-language-vocabulary-v1' && !Array.isArray(data)) throw new Error('Vocabulary must be a list.');
      safe[key] = data;
    }
    if (!Object.keys(safe).length) throw new Error('No supported Folio data was found in this backup.');
    return { ...value, storage: safe };
  }
  function countArray(value) { return Array.isArray(value) ? value.length : 0; }
  function preview(value) {
    const st = value.storage; const progress = st['folio-reading-progress-v1'] || {};
    const queue = st['folio-reading-management-v1'] || {};
    const pdfStates = st['folio-pdf-states-v1'] || {};
    const study = st['folio-study-workspaces-v1'] || {};
    const notes = Object.values(study).reduce((sum, entry) => sum + (Array.isArray(entry?.items) ? entry.items.length : Array.isArray(entry) ? entry.length : 0), 0);
    const summary = {
      books: Object.keys(progress.books || {}).length,
      sessions: countArray(progress.sessions),
      queue: countArray(queue.queue),
      bookmarks: countArray(st['folio-bookmarks-v1']) + Object.values(pdfStates).reduce((sum, entry) => sum + countArray(entry?.bookmarks), 0),
      pdfs: Object.keys(pdfStates).length,
      vocabulary: countArray(st['folio-language-vocabulary-v1']),
      workspaces: Object.keys(study).length,
      researchItems: notes
    };
    const host = $('#progressBackupPreview');
    if (host) {
      host.hidden = false;
      host.innerHTML = `<strong>Backup preview</strong><p>Exported ${escapeHtml(value.exportedAt || 'date unknown')}. ${Object.keys(st).length} data groups found.</p><div class="backup-preview-grid">${Object.entries(summary).map(([label, count]) => `<span><strong>${count}</strong><small>${escapeHtml(label)}</small></span>`).join('')}</div><p>Document files are not included; cached PDFs on this device are not changed by restore.</p>`;
    }
    $('#progressBackupRestoreActions').hidden = false;
    return summary;
  }
  function byIdMerge(existing, incoming, cap = 5000) {
    const all = new Map();
    for (const item of [...(Array.isArray(incoming) ? incoming : []), ...(Array.isArray(existing) ? existing : [])]) {
      if (!item || typeof item !== 'object') continue;
      const key = String(item.id || item.key || `${item.word || ''}:${item.documentTitle || ''}:${item.page || ''}:${item.createdAt || ''}`);
      if (!key || key === ':::') continue;
      const old = all.get(key);
      if (!old || (Number(item.updatedAt || item.createdAt || item.lastReadAt) >= Number(old.updatedAt || old.createdAt || old.lastReadAt))) all.set(key, { ...old, ...item });
      else all.set(key, { ...item, ...old });
    }
    return [...all.values()].slice(-cap);
  }
  function mergeProgress(existing = {}, incoming = {}) {
    const result = { ...incoming, ...existing };
    result.version = Math.max(Number(existing.version)||1, Number(incoming.version)||1);
    result.books = { ...(incoming.books || {}), ...(existing.books || {}) };
    for (const [id, other] of Object.entries(incoming.books || {})) {
      const local = existing.books?.[id];
      if (!local) { result.books[id] = other; continue; }
      const localNewer = Number(local.lastReadAt || 0) >= Number(other.lastReadAt || 0);
      result.books[id] = { ...other, ...local, ...(localNewer ? {} : other), secondsRead: Math.max(Number(local.secondsRead)||0, Number(other.secondsRead)||0), firstOpenedAt: Math.min(Number(local.firstOpenedAt)||Infinity, Number(other.firstOpenedAt)||Infinity) };
      if (!Number.isFinite(result.books[id].firstOpenedAt)) delete result.books[id].firstOpenedAt;
    }
    result.days = { ...(incoming.days || {}), ...(existing.days || {}) };
    for (const [key, day] of Object.entries(incoming.days || {})) {
      const local = existing.days?.[key]; if (!local) { result.days[key] = day; continue; }
      result.days[key] = { ...day, ...local, seconds: Math.max(Number(day.seconds)||0, Number(local.seconds)||0), sessions: Math.max(Number(day.sessions)||0, Number(local.sessions)||0), completedSessions: Math.max(Number(day.completedSessions)||0, Number(local.completedSessions)||0) };
    }
    result.sessions = byIdMerge(existing.sessions, incoming.sessions, 300).sort((a,b) => Number(b.startedAt||0)-Number(a.startedAt||0));
    result.goalMinutes = existing.goalMinutes || incoming.goalMinutes || 20;
    result.activePlan = existing.activePlan || incoming.activePlan || null;
    return result;
  }
  function mergeMgmt(existing = {}, incoming = {}) {
    const result = { ...incoming, ...existing };
    const queue = byIdMerge(existing.queue, incoming.queue, 300).filter(item => item?.id);
    result.queue = queue;
    result.statuses = { ...(incoming.statuses||{}), ...(existing.statuses||{}) };
    result.days = { ...(incoming.days||{}), ...(existing.days||{}) };
    for (const [key, day] of Object.entries(incoming.days || {})) {
      const local = existing.days?.[key]; if (!local) continue;
      const keys = [...new Set([...(day.keys||[]), ...(local.keys||[])])].slice(-3000);
      result.days[key] = { ...day, ...local, keys, pages: keys.length || Math.max(Number(day.pages)||0, Number(local.pages)||0) };
    }
    return result;
  }
  function mergePdfStates(existing = {}, incoming = {}) {
    const merged = { ...incoming, ...existing };
    for (const [id, other] of Object.entries(incoming || {})) {
      const local = existing[id];
      if (!local) { merged[id] = other; continue; }
      const localNewer = Number(local.updatedAt || 0) >= Number(other.updatedAt || 0);
      merged[id] = { ...other, ...local, ...(localNewer ? {} : other),
        bookmarks: byIdMerge(local.bookmarks, other.bookmarks, 500),
        annotations: byIdMerge(local.annotations, other.annotations, 2500),
        visitedPages: [...new Set([...(Array.isArray(local.visitedPages) ? local.visitedPages : []), ...(Array.isArray(other.visitedPages) ? other.visitedPages : [])])].filter(n=>Number.isInteger(n)&&n>0&&n<=10000).sort((a,b)=>a-b),
        settings: local.settings || other.settings,
        updatedAt: Math.max(Number(local.updatedAt)||0, Number(other.updatedAt)||0) };
    }
    return merged;
  }
  function mergeWorkspaces(existing = {}, incoming = {}) {
    const merged = { ...incoming, ...existing };
    for (const [docKey, entries] of Object.entries(incoming || {})) {
      const local = existing[docKey];
      if (!Array.isArray(local)) { merged[docKey] = Array.isArray(entries) ? entries : []; continue; }
      merged[docKey] = byIdMerge(local, entries, 250).sort((a,b) => Number(b.updatedAt||b.createdAt||0)-Number(a.updatedAt||a.createdAt||0));
    }
    return merged;
  }
  function mergePositionMap(existing = {}, incoming = {}) {
    const merged = { ...incoming, ...existing };
    for (const [id, item] of Object.entries(incoming || {})) {
      const local = existing[id];
      if (!local) { merged[id] = item; continue; }
      merged[id] = Number(local.updatedAt||0) >= Number(item.updatedAt||0) ? local : item;
    }
    return merged;
  }
  function mergeObject(existing, incoming, key = '') {
    if(key==='folio-unified-library-v1'){const local=existing||{},other=incoming||{};return {...other,...local,items:{...(other.items||{}),...(local.items||{})},folders:[...new Set([...(Array.isArray(local.folders)?local.folders:[]),...(Array.isArray(other.folders)?other.folders:[])])].filter(x=>typeof x==='string').slice(0,100)};}
    if (key === 'folio-pdf-states-v1') return mergePdfStates(existing || {}, incoming || {});
    if (key === 'folio-study-workspaces-v1') return mergeWorkspaces(existing || {}, incoming || {});
    if (key === 'folio-positions-v1' || key === 'folio-language-positions-v1') return mergePositionMap(existing || {}, incoming || {});
    if (Array.isArray(existing) || Array.isArray(incoming)) return byIdMerge(existing, incoming, 10000);
    if (existing && incoming && typeof existing === 'object' && typeof incoming === 'object') return { ...incoming, ...existing };
    return existing ?? incoming;
  }
  function makeWrites(backup, mode) {
    const writes = {};
    for (const [key, incoming] of Object.entries(backup.storage)) {
      if (mode === 'replace' || PLAIN_STRING_KEYS.has(key)) { writes[key] = serializeStorageValue(key, incoming); continue; }
      const raw = localStorage.getItem(key); const existing = raw === null ? null : readJson(raw,key);
      if (existing === null) { writes[key] = serializeStorageValue(key, incoming); continue; }
      let merged;
      if (key === 'folio-reading-progress-v1') merged = mergeProgress(existing, incoming);
      else if (key === 'folio-reading-management-v1') merged = mergeMgmt(existing, incoming);
      else merged = mergeObject(existing, incoming, key);
      writes[key] = serializeStorageValue(key, merged);
    }
    return writes;
  }
  function applyBackup(mode) {
    if (!pending) { setStatus('Choose and validate a backup file first.'); return false; }
    if (!['merge','replace'].includes(mode)) return false;
    if (mode === 'replace' && !window.confirm('Replace the supported local reading state and preferences with this backup? Cached PDF and book files will remain on this device.')) return false;
    let writes;
    try { writes = makeWrites(pending, mode); }
    catch (error) { setStatus(error?.message || 'Could not prepare the backup. No data was changed.'); return false; }
    const before = new Map(KEYS.map(key => [key, localStorage.getItem(key)]));
    window.dispatchEvent(new CustomEvent('folio:prepare-state-restore'));
    try {
      if (mode === 'replace') for (const key of KEYS) localStorage.removeItem(key);
      for (const [key, value] of Object.entries(writes)) localStorage.setItem(key, value);
    } catch (error) {
      for (const [key, value] of before) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (_) {} }
      window.dispatchEvent(new CustomEvent('folio:state-restored'));
      setStatus('Restore failed because browser storage is unavailable or full. Existing state was rolled back where possible.');
      return false;
    }
    window.dispatchEvent(new CustomEvent('folio:state-restored'));
    setStatus(mode === 'merge' ? 'Backup merged. Existing local records were preserved where identifiers matched.' : 'Backup restored. Cached document binaries were left unchanged.');
    pending = null; $('#progressBackupRestoreActions').hidden = true;
    return true;
  }
  async function loadFile(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) { setStatus('Backup file is larger than 15 MB. It was not imported.'); return; }
    try {
      const text = await file.text(); const parsed = validateBackup(JSON.parse(text));
      pending = parsed; const dataCount = Object.keys(parsed.storage).length;
      const sum = preview(parsed);
      setStatus(`Validated ${dataCount} data groups: ${sum.books} books, ${sum.queue} queued, ${sum.vocabulary} vocabulary entries.`);
    } catch (error) { pending = null; $('#progressBackupPreview').hidden = true; $('#progressBackupRestoreActions').hidden = true; setStatus(error?.message || 'This file could not be read as a Folio backup.'); }
  }
  function bind() {
    $('#progressBackupExport')?.addEventListener('click', downloadBackup);
    $('#progressBackupChoose')?.addEventListener('click', () => $('#progressBackupFile')?.click());
    $('#progressBackupFile')?.addEventListener('change', event => { void loadFile(event.target.files?.[0]); event.target.value = ''; });
    $('#progressBackupMerge')?.addEventListener('click', () => applyBackup('merge'));
    $('#progressBackupReplace')?.addEventListener('click', () => applyBackup('replace'));
    $('#progressBackupCancel')?.addEventListener('click', () => { pending = null; $('#progressBackupPreview').hidden = true; $('#progressBackupRestoreActions').hidden = true; setStatus('Backup import cancelled.'); });
  }
  function applyCheckpoint(value, keys) {
    const backup=validateBackup(value);
    const scope=keys.filter(key=>KEYS.includes(key)&&!PLAIN_STRING_KEYS.has(key));
    if(Object.keys(backup.storage).some(key=>!scope.includes(key)))throw new Error('Checkpoint contains unsupported state groups.');
    const writes=Object.entries(backup.storage).map(([key,value])=>[key,serializeStorageValue(key,value)]);
    const lastMode=localStorage.getItem('folio-last-reader-mode-v1');
    window.FolioPDFLibrary?.leave();
    window.dispatchEvent(new CustomEvent('folio:prepare-state-restore'));
    const before=new Map(scope.map(key=>[key,localStorage.getItem(key)]));
    try {
      for(const key of scope)localStorage.removeItem(key);
      for(const [key,value] of writes)localStorage.setItem(key,value);
      if(lastMode===null)localStorage.removeItem('folio-last-reader-mode-v1');else localStorage.setItem('folio-last-reader-mode-v1',lastMode);
    } catch(error) {
      for(const [key,value] of before){try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{}}
      window.dispatchEvent(new CustomEvent('folio:state-restored'));
      return false;
    }
    window.dispatchEvent(new CustomEvent('folio:state-restored'));
    return true;
  }
  window.FolioBackupRestore = { buildBackup, validateBackup, preview, applyBackup, downloadBackup, applyCheckpoint, getAllowedKeys: () => [...KEYS], getPending: () => pending };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true }); else bind();
})();
