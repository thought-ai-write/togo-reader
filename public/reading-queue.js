/* Folio Reading Queue & review state. Keeps planning data separate from historical progress records. */
(() => {
  'use strict';
  const KEY = 'folio-reading-management-v1';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
  const dateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const offsetDate = days => { const date = new Date(); date.setHours(12,0,0,0); date.setDate(date.getDate()+days); return date; };
  const baseState = () => ({ version: 1, queue: [], statuses: {}, goalMode: 'minutes', goalPages: 10, days: {} });
  function read() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return baseState();
      return { ...baseState(), ...raw, queue: Array.isArray(raw.queue) ? raw.queue.filter(x => x && x.id).map(x => ({ id: String(x.id), addedAt: Number(x.addedAt) || Date.now() })) : [], statuses: raw.statuses && typeof raw.statuses === 'object' ? raw.statuses : {}, days: raw.days && typeof raw.days === 'object' ? raw.days : {}, goalMode: raw.goalMode === 'pages' ? 'pages' : 'minutes', goalPages: Math.min(200, Math.max(1, Math.round(Number(raw.goalPages) || 10))) };
    } catch (_) { return baseState(); }
  }
  let state = read();
  function save() {
    try { state.queue = state.queue.slice(0, 300); for (const day of Object.values(state.days)) if (Array.isArray(day.keys) && day.keys.length > 3000) day.keys = day.keys.slice(-3000); localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch (_) { status('Reading plan could not be saved. Export a backup or free browser storage.'); return false; }
  }
  function status(message) { const node = $('#progressBackupStatus'); if (node) node.textContent = message; const backup = $('#readingGoalHint'); if (backup && message && /goal|page/i.test(message)) backup.textContent = message; }
  function snapshot() { return window.FolioProgress?.getSnapshot?.() || { books: {}, days: {}, sessions: [] }; }
  function allBooks() { return Object.values(snapshot().books || {}).filter(book => book && book.id).sort((a,b) => (b.lastReadAt || 0) - (a.lastReadAt || 0)); }
  function humanDuration(seconds) { return window.FolioProgress?.formatDuration?.(seconds) || `${Math.floor((seconds || 0)/60)} min`; }
  function currentBook() { return window.FolioProgress?.getCurrentBook?.() || null; }
  function getStatus(id) { return state.statuses[id]?.status || 'reading'; }
  function addToQueue(id) {
    const book = (snapshot().books || {})[id];
    if (!book) { status('Open this book once before adding it to the queue.'); return false; }
    if (getStatus(id) === 'archived' || getStatus(id) === 'completed') state.statuses[id] = { status: 'reading', updatedAt: Date.now() };
    if (!state.queue.some(item => item.id === id)) state.queue.push({ id, addedAt: Date.now() });
    save(); render(); return true;
  }
  function removeFromQueue(id) { state.queue = state.queue.filter(item => item.id !== id); save(); render(); }
  function move(id, delta) {
    const index = state.queue.findIndex(item => item.id === id); const next = index + delta;
    if (index < 0 || next < 0 || next >= state.queue.length) return;
    const [item] = state.queue.splice(index, 1); state.queue.splice(next, 0, item); save(); render();
  }
  function setStatus(id, value) {
    if (!['reading','completed','archived'].includes(value) || !(snapshot().books || {})[id]) return;
    state.statuses[id] = { status: value, updatedAt: Date.now() };
    if (value !== 'reading') state.queue = state.queue.filter(item => item.id !== id);
    save(); render();
  }
  function restore(id) { state.statuses[id] = { status: 'reading', updatedAt: Date.now() }; save(); render(); }
  function addVisitedLocation(detail) {
    const book = detail?.book; const pos = Number(detail?.position);
    if (!book?.id || !detail?.changed || !Number.isFinite(pos) || pos < 1) return;
    const key = dateKey();
    if (!state.days[key] || typeof state.days[key] !== 'object') state.days[key] = { pages: 0, keys: [] };
    const day = state.days[key]; if (!Array.isArray(day.keys)) day.keys = [];
    const unique = `${book.id}:${Math.round(pos)}`;
    if (!day.keys.includes(unique)) { day.keys.push(unique); day.pages = (Number(day.pages) || 0) + 1; save(); renderGoal(); }
  }
  function todayPages() { return Number(state.days[dateKey()]?.pages) || 0; }
  function setGoalMode(value) { state.goalMode = value === 'pages' ? 'pages' : 'minutes'; save(); renderGoal(); }
  function setGoalPages(value) { state.goalPages = Math.min(200, Math.max(1, Math.round(Number(value) || 10))); save(); renderGoal(); }
  function renderGoal() {
    const mode = $('#readingGoalMode'); const input = $('#readingGoalPages');
    if (mode) mode.value = state.goalMode;
    if (input) input.value = String(state.goalPages);
    const minutesLabel = $('#progressGoalMinutes')?.closest('.progress-goal-select');
    const pagesControl = $('#readingGoalPages')?.closest('.reading-page-goal');
    if (minutesLabel) minutesLabel.hidden = state.goalMode !== 'minutes';
    if (pagesControl) pagesControl.hidden = state.goalMode !== 'pages';
    const fill = $('#progressGoalFill'); const caption = $('#progressGoalCaption');
    if (state.goalMode === 'pages') {
      const count = todayPages(); const target = state.goalPages;
      if (fill) fill.style.width = `${Math.min(100, count / target * 100)}%`;
      if (caption) caption.textContent = count >= target ? `Daily location goal reached · ${count} distinct reading locations today` : `${Math.max(0, target - count)} more pages / reading points to reach today’s goal`;
      const hint = $('#readingGoalHint'); if (hint) hint.textContent = 'Counts distinct PDF pages visited and distinct HTML reading points reached today. It does not assume every skipped page was read.';
    } else {
      const count = Math.round(((snapshot().days || {})[dateKey()]?.seconds || 0) / 60); const target = Number(snapshot().goalMinutes) || 20;
      if (fill) fill.style.width = `${Math.min(100, count / target * 100)}%`;
      if (caption) caption.textContent = count >= target ? `Daily goal reached · ${count} minutes read today` : `${Math.max(0, target-count)} min left to reach today’s goal`;
      const hint = $('#readingGoalHint'); if (hint) hint.textContent = 'Minutes use active reading time. Page goals count distinct locations visited; HTML books use estimated reading points.';
    }
  }
  function renderQueueItem(book, index) {
    const id = escapeHtml(book.id); const percent = Math.max(0, Math.min(100, Number(book.progress) || 0));
    return `<article class="reading-queue-item"><span class="reading-queue-index">${index+1}</span><div class="reading-queue-main"><strong>${escapeHtml(book.title || 'Untitled document')}</strong><small>${book.type === 'pdf' ? 'PDF' : 'Book'} · ${escapeHtml(book.positionLabel || 'Ready to read')} · ${Math.round(percent)}%</small><span class="reading-queue-track"><i style="width:${percent}%"></i></span></div><div class="reading-queue-actions"><button type="button" data-queue-action="up" data-book-id="${id}" aria-label="Move up" ${index===0?'disabled':''}>↑</button><button type="button" data-queue-action="down" data-book-id="${id}" aria-label="Move down" ${index===state.queue.length-1?'disabled':''}>↓</button><button type="button" data-queue-action="resume" data-book-id="${id}" aria-label="Continue reading">Continue</button><button type="button" data-queue-action="complete" data-book-id="${id}" aria-label="Mark completed">Complete</button><button type="button" data-queue-action="archive" data-book-id="${id}" aria-label="Archive book">Archive</button><button type="button" data-queue-action="remove" data-book-id="${id}" aria-label="Remove from queue">×</button></div></article>`;
  }
  function renderSimpleStatus(book, statusValue) {
    return `<article class="reading-status-row"><div><strong>${escapeHtml(book.title || 'Untitled document')}</strong><small>${statusValue === 'completed' ? 'Completed' : 'Archived'} · ${Math.round(Number(book.progress)||0)}% reached</small></div><div><button type="button" class="secondary-button" data-queue-action="resume" data-book-id="${escapeHtml(book.id)}">Open</button><button type="button" class="secondary-button" data-queue-action="restore" data-book-id="${escapeHtml(book.id)}">Restore</button></div></article>`;
  }
  function renderWeekly() {
    const prog = snapshot(); const start = dateKey(offsetDate(-6)); const today = dateKey();
    const dayRows = Object.entries(prog.days || {}).filter(([key]) => key >= start && key <= today);
    const activeDays = new Set(dayRows.filter(([, row]) => Number(row?.seconds) > 0).map(([key]) => key));
    // Include page-only reading days from management storage as well.
    for (const [key, row] of Object.entries(state.days)) if (key >= start && key <= today && (Number(row.pages)||0)>0) activeDays.add(key);
    const seconds = dayRows.reduce((sum, [,row]) => sum + (Number(row?.seconds)||0), 0);
    const locations = Object.entries(state.days).reduce((sum,[key,row]) => key >= start && key <= today ? sum + (Number(row.pages)||0) : sum,0);
    const books = allBooks(); const opened = books.filter(book => Number(book.lastReadAt) >= Date.now() - 7*86400000).length;
    const completed = Object.entries(state.statuses).filter(([,record]) => record?.status === 'completed' && Number(record.updatedAt) >= Date.now()-7*86400000).length;
    $('#weeklyActiveDays') && ($('#weeklyActiveDays').textContent = `${activeDays.size} / 7`);
    $('#weeklyBooksOpened') && ($('#weeklyBooksOpened').textContent = String(opened));
    $('#weeklyLocationsVisited') && ($('#weeklyLocationsVisited').textContent = String(locations));
    $('#weeklyBooksCompleted') && ($('#weeklyBooksCompleted').textContent = String(completed));
    $('#weeklyReviewSummary') && ($('#weeklyReviewSummary').textContent = `${humanDuration(seconds)} of active reading across the last seven days · ${locations} distinct pages / reading points reached.`);
  }
  function render() {
    const booksById = snapshot().books || {};
    state.queue = state.queue.filter(item => booksById[item.id] && getStatus(item.id) === 'reading');
    const queue = state.queue.map(item => booksById[item.id]).filter(Boolean);
    const queueHost = $('#readingQueueList');
    if (queueHost) queueHost.innerHTML = queue.length ? queue.map((book,index) => renderQueueItem(book,index)).join('') : '<div class="progress-empty">Your queue is empty. Add the current book or choose one from recent documents.</div>';
    const queued = new Set(state.queue.map(item => item.id));
    const available = allBooks().filter(book => !queued.has(book.id) && getStatus(book.id) === 'reading').slice(0, 12);
    const availableHost = $('#readingAvailableList');
    if (availableHost) availableHost.innerHTML = available.length ? available.map(book => `<article class="reading-available-row"><div><strong>${escapeHtml(book.title)}</strong><small>${book.type === 'pdf' ? 'PDF' : 'Book'} · ${Math.round(Number(book.progress)||0)}% · ${humanDuration(book.secondsRead||0)}</small></div><button type="button" class="secondary-button" data-queue-action="add" data-book-id="${escapeHtml(book.id)}">Add</button></article>`).join('') : '<div class="progress-empty">Open a book first, then it will be available here.</div>';
    const completedHost = $('#readingCompletedList'); const archivedHost = $('#readingArchivedList');
    const completed = allBooks().filter(book => getStatus(book.id) === 'completed');
    const archived = allBooks().filter(book => getStatus(book.id) === 'archived');
    if (completedHost) completedHost.innerHTML = `<h4>Completed</h4>${completed.length ? completed.map(book=>renderSimpleStatus(book,'completed')).join('') : '<p class="progress-empty">No completed books yet.</p>'}`;
    if (archivedHost) archivedHost.innerHTML = `<h4>Archived</h4>${archived.length ? archived.map(book=>renderSimpleStatus(book,'archived')).join('') : '<p class="progress-empty">Nothing archived.</p>'}`;
    renderGoal(); renderWeekly();
  }
  function handleAction(event) {
    const button = event.target.closest('[data-queue-action]'); if (!button) return;
    const { queueAction: action, bookId: id } = button.dataset;
    if (action === 'add') addToQueue(id);
    else if (action === 'remove') removeFromQueue(id);
    else if (action === 'up') move(id,-1);
    else if (action === 'down') move(id,1);
    else if (action === 'complete') setStatus(id,'completed');
    else if (action === 'archive') setStatus(id,'archived');
    else if (action === 'restore') restore(id);
    else if (action === 'resume') { const book = (snapshot().books || {})[id]; if (book) { window.FolioProgress?.dispatchResume(book); window.dispatchEvent(new CustomEvent('folio:close-modals')); } }
  }
  function bind() {
    $('#readingManagerSection')?.addEventListener('click', handleAction);
    $('#queueAddCurrent')?.addEventListener('click', () => { const book = currentBook(); if (book) addToQueue(book.id); else status('Open a book or PDF first.'); });
    $('#readingGoalMode')?.addEventListener('change', event => setGoalMode(event.target.value));
    $('#readingGoalPages')?.addEventListener('change', event => setGoalPages(event.target.value));
    window.addEventListener('folio:progress-position', event => addVisitedLocation(event.detail));
    window.addEventListener('folio:progress-book', render);
    window.addEventListener('folio:progress-rendered', render);
    window.addEventListener('folio:state-restored', () => { state = read(); render(); });
    $('#progressOpen')?.addEventListener('click', () => window.setTimeout(render, 0));
    $('#progressOpenSecondary')?.addEventListener('click', () => window.setTimeout(render, 0));
    render();
  }
  const api = { getSnapshot: () => JSON.parse(JSON.stringify(state)), addToQueue, removeFromQueue, move, setStatus, restore, render, setGoalMode, setGoalPages, getKey: () => KEY };
  window.FolioReadingQueue = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true }); else bind();
})();
