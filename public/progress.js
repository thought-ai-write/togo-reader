/* Folio Reading Progress — local-first activity, reading profiles, and resume state. */
(() => {
  'use strict';
  const STORAGE_KEY = 'folio-reading-progress-v1';
  const HTML_SETTINGS_KEY = 'folio-settings-v1';
  const PDF_SETTINGS_KEY = 'folio-pdf-settings-v1';
  const PRESETS = {
    quick: {
      title: 'Quick read', duration: 5, description: 'A small, focused reading break.',
      html: { theme: 'paper', font: 'serif', fontSize: 18, lineHeight: 1.65, textWidth: 600, textAlign: 'left', paragraphSpacing: '0.8', focusMode: true, dropCap: false },
      pdf: { theme: 'paper', font: 'literary', fontSize: 18, lineHeight: 1.65, textWidth: 600, textAlign: 'left', paragraphSpacing: 0.9 }, viewMode: 'smart'
    },
    deep: {
      title: 'Deep reading', duration: 25, description: 'More space, fewer distractions, and a longer session.',
      html: { theme: 'sepia', font: 'serif', fontSize: 20, lineHeight: 1.9, textWidth: 680, textAlign: 'left', paragraphSpacing: '1.2', focusMode: true, dropCap: false },
      pdf: { theme: 'sepia', font: 'literary', fontSize: 20, lineHeight: 1.9, textWidth: 680, textAlign: 'left', paragraphSpacing: 1.2 }, viewMode: 'smart'
    },
    study: {
      title: 'Study & reference', duration: 20, description: 'Clear typography for research, notes, and careful reading.',
      html: { theme: 'paper', font: 'sans', fontSize: 18, lineHeight: 1.7, textWidth: 780, textAlign: 'left', paragraphSpacing: '1.2', focusMode: false, dropCap: false },
      pdf: { theme: 'paper', font: 'system', fontSize: 18, lineHeight: 1.7, textWidth: 780, textAlign: 'left', paragraphSpacing: 1.2 }, viewMode: 'smart'
    },
    night: {
      title: 'Night reading', duration: 15, description: 'A softer low-light palette with comfortable spacing.',
      html: { theme: 'night', font: 'serif', fontSize: 20, lineHeight: 1.8, textWidth: 660, textAlign: 'left', paragraphSpacing: '1.2', focusMode: true, dropCap: false },
      pdf: { theme: 'night', font: 'literary', fontSize: 20, lineHeight: 1.8, textWidth: 660, textAlign: 'left', paragraphSpacing: 1.2 }, viewMode: 'smart'
    }
  };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : min));
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const localDateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const dateOffset = (offset) => { const date = new Date(); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() + offset); return date; };
  const newState = () => ({ version: 2, goalMinutes: 20, books: {}, days: {}, sessions: [], activePlan: null, selectedPreset: null });
  function readState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return newState();
      return { ...newState(), ...raw, books: raw.books && typeof raw.books === 'object' ? raw.books : {}, days: raw.days && typeof raw.days === 'object' ? raw.days : {}, sessions: Array.isArray(raw.sessions) ? raw.sessions : [] };
    } catch (_) { return newState(); }
  }
  let state = readState();
  // A page closed unexpectedly may leave an unfinished persisted session; close it at startup.
  state.sessions.forEach(session => { if (session && !session.endedAt) session.endedAt = Date.now(); });
  let currentBook = null;
  let activeSession = null;
  let lastPulseAt = Date.now();
  let lastDayKey = localDateKey();
  let saveTimer = null;
  function saveState() {
    if (saveTimer !== null) { window.clearTimeout?.(saveTimer); saveTimer = null; }
    const bookEntries = Object.entries(state.books || {}).sort((a, b) => (b[1]?.lastReadAt || 0) - (a[1]?.lastReadAt || 0));
    if (bookEntries.length > 100) state.books = Object.fromEntries(bookEntries.slice(0, 100));
    state.sessions = (state.sessions || []).slice(0, 80);
    const oldestDate = localDateKey(dateOffset(-370));
    for (const key of Object.keys(state.days || {})) if (key < oldestDate) delete state.days[key];
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) { /* Progress remains available for this open session if storage is full. */ }
  }
  function scheduleSaveState() {
    // Position can change frequently during scrolling. Coalesce writes instead of syncing
    // the full progress object to localStorage on every position update.
    if (saveTimer !== null) return;
    saveTimer = window.setTimeout(() => { saveTimer = null; saveState(); }, 900);
  }
  function formatDuration(seconds) {
    const minutes = Math.max(0, Math.floor((Number(seconds) || 0) / 60));
    if (minutes < 1) return seconds > 0 ? 'under 1 min' : '0 min';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours ? `${hours}h${rest ? ` ${rest}m` : ''}` : `${minutes} min`;
  }
  function dayRecord(key = localDateKey()) {
    if (!state.days[key] || typeof state.days[key] !== 'object') state.days[key] = { seconds: 0, sessions: 0, completedSessions: 0 };
    return state.days[key];
  }
  function isReaderActive() {
    if (document.visibilityState === 'hidden') return false;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    const backdrop = $('#modalBackdrop');
    const panel = $('#pdfPanelBackdrop');
    const languageModal = $('#languageLearningModal');
    const speakingInLanguageMode = Boolean(languageModal && !languageModal.hidden && window.FolioLanguageLearning?.getState?.().speaking);
    if (backdrop && !backdrop.hidden && !speakingInLanguageMode) return false;
    if (panel && !panel.hidden) return false;
    return Boolean(currentBook);
  }
  function finishSession() {
    if (!activeSession) return;
    activeSession.endedAt = Date.now();
    activeSession.endedPositionLabel = currentBook?.positionLabel || activeSession.positionLabel || '';
    activeSession = null;
    saveState();
  }
  function beginSession() {
    if (!currentBook) return;
    const now = Date.now();
    activeSession = {
      id: `session-${now}-${Math.random().toString(36).slice(2, 7)}`,
      bookId: currentBook.id, title: currentBook.title, type: currentBook.type,
      startedAt: now, endedAt: null, seconds: 0, startProgress: currentBook.progress || 0,
      endProgress: currentBook.progress || 0, positionLabel: currentBook.positionLabel || '', lastDayKey: localDateKey()
    };
    state.sessions.unshift(activeSession);
    state.sessions = state.sessions.slice(0, 80);
    const day = dayRecord(activeSession.lastDayKey);
    day.sessions = (day.sessions || 0) + 1;
    lastDayKey = activeSession.lastDayKey;
    saveState();
  }
  function setBook(book) {
    if (!book || !book.id) return;
    const normalized = {
      id: String(book.id), title: String(book.title || 'Untitled book'), type: book.type === 'pdf' ? 'pdf' : 'html',
      url: String(book.url || (book.type !== 'pdf' ? book.id : '')), author: String(book.author || ''),
      progress: clamp(book.progress || 0, 0, 100), position: Math.max(0, Number(book.position) || 0),
      total: Math.max(0, Number(book.total) || 0), positionLabel: String(book.positionLabel || 'Ready to read'),
      lastReadAt: Date.now()
    };
    if (currentBook?.id !== normalized.id) {
      finishSession();
      currentBook = normalized;
      const saved = state.books[normalized.id] || {};
      state.books[normalized.id] = { ...saved, ...normalized, progress: Number.isFinite(saved.progress) && !book.progress ? saved.progress : normalized.progress, secondsRead: saved.secondsRead || 0, firstOpenedAt: saved.firstOpenedAt || Date.now() };
      beginSession();
    } else {
      currentBook = { ...currentBook, ...normalized };
      state.books[normalized.id] = { ...(state.books[normalized.id] || {}), ...currentBook };
    }
    lastPulseAt = Date.now();
    saveState();
    try { window.dispatchEvent(new CustomEvent('folio:progress-book', { detail: { book: { ...currentBook } } })); } catch (_) {}
  }
  function updatePosition(position = {}) {
    if (!currentBook) return;
    const previousPosition = currentBook.position;
    currentBook.progress = clamp(position.progress ?? currentBook.progress, 0, 100);
    currentBook.position = Math.max(0, Number(position.position ?? currentBook.position) || 0);
    currentBook.total = Math.max(0, Number(position.total ?? currentBook.total) || 0);
    currentBook.positionLabel = String(position.positionLabel ?? currentBook.positionLabel ?? 'Reading');
    currentBook.lastReadAt = Date.now();
    const previous = state.books[currentBook.id] || {};
    state.books[currentBook.id] = { ...previous, ...currentBook, secondsRead: previous.secondsRead || 0, firstOpenedAt: previous.firstOpenedAt || Date.now(), completed: currentBook.progress >= 99.5 || Boolean(previous.completed) };
    if (activeSession) {
      activeSession.endProgress = currentBook.progress;
      activeSession.positionLabel = currentBook.positionLabel;
    }
    scheduleSaveState();
    try { window.dispatchEvent(new CustomEvent('folio:progress-position', { detail: { book: { ...currentBook }, previousPosition, position: currentBook.position, total: currentBook.total, changed: previousPosition !== currentBook.position, at: currentBook.lastReadAt } })); } catch (_) {}
  }
  function pulse(now = Date.now()) {
    const elapsed = Math.floor((now - lastPulseAt) / 1000);
    lastPulseAt = now;
    if (elapsed <= 0 || !currentBook || !isReaderActive()) return;
    // Cap delayed timer ticks so sleeping/backgrounded tabs cannot create fictional reading time.
    const seconds = Math.min(elapsed, 30);
    const today = localDateKey();
    const day = dayRecord(today);
    day.seconds = (day.seconds || 0) + seconds;
    const savedBook = state.books[currentBook.id] || { ...currentBook, secondsRead: 0 };
    savedBook.secondsRead = (savedBook.secondsRead || 0) + seconds;
    savedBook.lastReadAt = now;
    state.books[currentBook.id] = savedBook;
    if (activeSession) {
      activeSession.seconds = (activeSession.seconds || 0) + seconds;
      activeSession.endProgress = currentBook.progress || activeSession.endProgress || 0;
      if (activeSession.lastDayKey !== today) {
        day.sessions = (day.sessions || 0) + 1;
        activeSession.lastDayKey = today;
      }
    }
    if (state.activePlan && !state.activePlan.completed) {
      state.activePlan.elapsedSeconds = (state.activePlan.elapsedSeconds || 0) + seconds;
      if (state.activePlan.elapsedSeconds >= state.activePlan.targetMinutes * 60) {
        state.activePlan.completed = true;
        state.activePlan.completedAt = now;
        day.completedSessions = (day.completedSessions || 0) + 1;
        showToast(`${state.activePlan.title} session complete.`);
      }
    }
    saveState();
    if (isDashboardOpen()) renderDashboard();
  }
  function showToast(message) {
    const region = $('#toastRegion');
    if (!region) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    region.appendChild(toast);
    window.setTimeout(() => toast.remove(), 3200);
  }
  function totalSecondsSince(offset) {
    return Object.entries(state.days).reduce((sum, [key, value]) => key >= offset && key <= localDateKey() ? sum + (Number(value?.seconds) || 0) : sum, 0);
  }
  function streakDays() {
    let start = 0;
    const today = localDateKey();
    if ((state.days[today]?.seconds || 0) >= 60) start = 0;
    else start = -1;
    let count = 0;
    for (let offset = start; offset > -370; offset--) {
      const key = localDateKey(dateOffset(offset));
      if ((state.days[key]?.seconds || 0) < 60) break;
      count++;
    }
    return count;
  }
  function isDashboardOpen() { const modal = $('#progressModal'); return Boolean(modal && !modal.hidden); }
  function renderDashboard() {
    const root = $('#progressModal');
    if (!root) return;
    const today = state.days[localDateKey()] || { seconds: 0, sessions: 0, completedSessions: 0 };
    const weekSeconds = totalSecondsSince(localDateKey(dateOffset(-6)));
    $('#progressToday').textContent = formatDuration(today.seconds || 0);
    $('#progressWeek').textContent = formatDuration(weekSeconds);
    $('#progressStreak').textContent = `${streakDays()} day${streakDays() === 1 ? '' : 's'}`;
    const goal = Math.max(5, Number(state.goalMinutes) || 20);
    const todayMinutes = (today.seconds || 0) / 60;
    const percent = clamp(todayMinutes / goal * 100, 0, 100);
    $('#progressGoalMinutes').value = String(goal);
    $('#progressGoalOutput').textContent = `${goal} min`;
    $('#progressGoalFill').style.width = `${percent}%`;
    $('#progressGoalCaption').textContent = todayMinutes >= goal ? `Daily goal reached · ${formatDuration(today.seconds)} read today` : `${Math.max(0, Math.ceil(goal - todayMinutes))} min left to reach today’s goal`;
    const weekDays = Array.from({ length: 7 }, (_, index) => {
      const date = dateOffset(index - 6);
      const key = localDateKey(date);
      const minutes = (state.days[key]?.seconds || 0) / 60;
      const label = date.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2);
      return { key, date, minutes, label };
    });
    const maxMinutes = Math.max(goal, ...weekDays.map(day => day.minutes), 1);
    $('#progressWeekChart').innerHTML = weekDays.map(day => {
      const height = Math.max(4, Math.round(day.minutes / maxMinutes * 76));
      const isToday = day.key === localDateKey();
      return `<div class="progress-day${isToday ? ' is-today' : ''}" title="${escapeHtml(day.date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }))}: ${Math.floor(day.minutes)} minutes"><div class="progress-day-track"><span style="height:${height}px"></span></div><b>${day.label}</b><small>${Math.floor(day.minutes)}m</small></div>`;
    }).join('');
    const books = Object.values(state.books).filter(item => item && item.id).sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0)).slice(0, 8);
    const continueBook = books[0];
    const activePlan = state.activePlan;
    const planElapsed = activePlan?.elapsedSeconds || 0;
    $('#progressPlanStatus').textContent = activePlan ? (activePlan.completed ? `${activePlan.title} · completed` : `${activePlan.title} · ${formatDuration(planElapsed)} of ${activePlan.targetMinutes} min`) : 'Choose a session that fits the time you have.';
    $('#progressPlanFill').style.width = activePlan ? `${clamp(planElapsed / Math.max(1, activePlan.targetMinutes * 60) * 100, 0, 100)}%` : '0%';
    $('#progressPlanFill').classList.toggle('is-complete', Boolean(activePlan?.completed));
    $('#progressContinueTitle').textContent = continueBook?.title || 'Your next page is waiting';
    $('#progressContinueMeta').textContent = continueBook ? `${continueBook.type === 'pdf' ? 'PDF' : 'Book'} · ${continueBook.positionLabel || 'Last opened'} · ${Math.round(continueBook.progress || 0)}% complete` : 'Open a book or PDF and Folio will keep your place here.';
    $('#progressContinue').disabled = !continueBook;
    $('#progressContinue').dataset.bookId = continueBook?.id || '';
    $('#progressBooks').innerHTML = books.length ? books.map(item => {
      const id = escapeHtml(item.id);
      const pct = Math.round(clamp(item.progress || 0, 0, 100));
      return `<article class="progress-book-row"><button class="progress-book-open" type="button" data-progress-resume="${id}"><span class="progress-book-type ${item.type === 'pdf' ? 'is-pdf' : ''}">${item.type === 'pdf' ? 'PDF' : 'TXT'}</span><span class="progress-book-main"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.positionLabel || 'Ready to read')} · ${pct}%</small><span class="progress-book-track"><i style="width:${pct}%"></i></span></span><span class="progress-book-time">${formatDuration(item.secondsRead || 0)}</span></button></article>`;
    }).join('') : '<div class="progress-empty">Your reading history will appear after you spend time with a book.</div>';
    const sessions = state.sessions.slice(0, 6);
    $('#progressSessions').innerHTML = sessions.length ? sessions.map(session => {
      const started = session.startedAt ? new Date(session.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Recent session';
      const status = session.endedAt ? started : `${started} · in progress`;
      const endPercent = Math.round(clamp(session.endProgress ?? session.startProgress ?? 0, 0, 100));
      return `<article class="progress-session-row"><span class="progress-session-dot ${session.endedAt ? '' : 'is-active'}"></span><div class="progress-session-main"><strong>${escapeHtml(session.title || 'Untitled book')}</strong><small>${escapeHtml(status)} · ${session.type === 'pdf' ? 'PDF' : 'Book'} · ${endPercent}% reached</small></div><span class="progress-session-time">${formatDuration(session.seconds || 0)}</span></article>`;
    }).join('') : '<div class="progress-empty">Your reading sessions will appear here.</div>';
    $$('.reading-preset', root).forEach(button => {
      const selected = button.dataset.readingPreset === state.selectedPreset;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    try { window.dispatchEvent(new CustomEvent('folio:progress-rendered')); } catch (_) {}
  }
  function setGoal(minutes) {
    state.goalMinutes = Math.round(clamp(minutes, 5, 120) / 5) * 5;
    saveState(); renderDashboard();
  }
  function applyPreset(key) {
    const preset = PRESETS[key];
    if (!preset) return;
    try {
      localStorage.setItem(HTML_SETTINGS_KEY, JSON.stringify(preset.html));
      localStorage.setItem(PDF_SETTINGS_KEY, JSON.stringify(preset.pdf));
    } catch (_) { /* The active tab still receives the requested settings. */ }
    state.selectedPreset = key;
    state.activePlan = { preset: key, title: preset.title, targetMinutes: preset.duration, elapsedSeconds: 0, startedAt: Date.now(), bookId: currentBook?.id || '', completed: false };
    saveState();
    window.dispatchEvent(new CustomEvent('folio:close-modals'));
    window.dispatchEvent(new CustomEvent('folio:apply-reading-preset', { detail: { key, title: preset.title, htmlSettings: preset.html, pdfSettings: preset.pdf, viewMode: preset.viewMode } }));
    showToast(`${preset.title} started · ${preset.duration} minutes.`);
  }
  function dispatchResume(book) {
    if (!book) return;
    window.dispatchEvent(new CustomEvent('folio:resume-reading', { detail: { id: book.id, url: book.url || '', title: book.title, type: book.type } }));
  }
  function bindUi() {
    const goal = $('#progressGoalMinutes');
    if (goal) {
      goal.addEventListener('input', () => { $('#progressGoalOutput').textContent = `${goal.value} min`; });
      goal.addEventListener('change', () => setGoal(goal.value));
    }
    $('#progressModal')?.addEventListener('click', event => {
      const preset = event.target.closest('[data-reading-preset]');
      if (preset) { applyPreset(preset.dataset.readingPreset); return; }
      const resume = event.target.closest('[data-progress-resume]');
      if (resume) {
        const item = state.books[resume.dataset.progressResume];
        dispatchResume(item);
        window.dispatchEvent(new CustomEvent('folio:close-modals'));
        return;
      }
      if (event.target.closest('#progressContinue')) {
        const item = state.books[$('#progressContinue').dataset.bookId];
        dispatchResume(item);
        window.dispatchEvent(new CustomEvent('folio:close-modals'));
      }
    });
    $('#progressModalClose')?.addEventListener('click', () => window.dispatchEvent(new CustomEvent('folio:close-modals')));
    document.addEventListener('visibilitychange', () => { pulse(); lastPulseAt = Date.now(); });
    window.addEventListener('focus', () => { lastPulseAt = Date.now(); });
    window.addEventListener('blur', () => { pulse(); lastPulseAt = Date.now(); });
    window.addEventListener('pagehide', () => { pulse(); finishSession(); });
    window.setInterval(pulse, 15000);
  }
  window.addEventListener('folio:listen-position', event => {
    const detail = event.detail || {};
    if (!currentBook || (detail.docType === 'pdf') !== (currentBook.type === 'pdf')) return;
    const position = currentBook.type === 'pdf' ? Math.max(1, Number(detail.page) || currentBook.position || 1) : Math.max(1, Number(detail.index) + 1 || currentBook.position || 1);
    const total = currentBook.type === 'pdf' ? Math.max(1, Number(currentBook.total) || Number(detail.pageCount) || 1) : Math.max(1, Number(detail.count) || currentBook.total || 1);
    updatePosition({
      position, total,
      progress: currentBook.type === 'pdf' ? currentBook.progress : (Number(detail.index) + 1) / total * 100,
      positionLabel: currentBook.type === 'pdf' ? `Page ${position} · Listening sentence ${Number(detail.index) + 1}` : `${detail.section || 'Listening'} · Sentence ${Number(detail.index) + 1}`
    });
  });
  window.addEventListener('folio:prepare-state-restore', () => { finishSession(); activeSession = null; saveState(); });
  window.addEventListener('folio:state-restored', () => {
    state = readState();
    activeSession = null;
    lastPulseAt = Date.now();
    if (currentBook && state.books[currentBook.id]) currentBook = { ...currentBook, ...state.books[currentBook.id] };
    renderDashboard();
  });
  const api = {
    setBook, updatePosition, setGoal, applyPreset, renderDashboard, dispatchResume,
    getSnapshot: () => JSON.parse(JSON.stringify(state)),
    getBook: id => state.books[id] ? { ...state.books[id] } : null,
    getCurrentBook: () => currentBook ? { ...currentBook } : null,
    reloadState: () => { state = readState(); renderDashboard(); },
    formatDuration, streakDays, pulse
  };
  window.FolioProgress = api;
  bindUi();
})();
