import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const source = fs.readFileSync(path.join(root, 'public/progress.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const pdfReader = fs.readFileSync(path.join(root, 'public/pdf-reader.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.py'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');

function createProgressContext() {
  const storage = new Map();
  const events = [];
  const localStorage = {
    getItem: key => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key)
  };
  const document = {
    visibilityState: 'visible',
    hasFocus: () => true,
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return { className: '', textContent: '', remove() {} }; }
  };
  class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } }
  const pendingTimeouts = [];
  const window = {
    addEventListener() {},
    dispatchEvent: event => { events.push(event); return true; },
    setInterval() { return 1; },
    setTimeout(fn) { pendingTimeouts.push(fn); return pendingTimeouts.length; },
    clearTimeout() {},
    runPendingTimeouts() { while (pendingTimeouts.length) pendingTimeouts.shift()(); }
  };
  const context = { window, document, localStorage, CustomEvent, Date, Math, JSON, Number, String, Boolean, Array, Object, Intl, setInterval() {}, setTimeout() {} };
  vm.runInNewContext(source, context, { filename: 'progress.js' });
  return { api: window.FolioProgress, storage, events, window };
}

test('progress module exposes the reading-progress and reading-profile API', () => {
  const { api } = createProgressContext();
  for (const method of ['setBook', 'updatePosition', 'setGoal', 'applyPreset', 'renderDashboard', 'getSnapshot', 'getBook', 'formatDuration', 'streakDays']) {
    assert.equal(typeof api[method], 'function', `${method} should be exposed`);
  }
});

test('HTML and PDF progress is stored per stable book ID and positions update', () => {
  const { api } = createProgressContext();
  api.setBook({ id: 'https://www.gutenberg.org/books/123', url: 'https://www.gutenberg.org/books/123', title: 'Example Novel', type: 'html', total: 100, position: 1 });
  api.updatePosition({ progress: 42, position: 42, total: 100, positionLabel: 'Chapter 4' });
  api.setBook({ id: 'pdf-abcd', title: 'Research Paper', type: 'pdf', progress: 10, position: 2, total: 20, positionLabel: 'Page 2 of 20' });
  api.updatePosition({ progress: 25, position: 5, total: 20, positionLabel: 'Page 5 of 20' });
  const state = api.getSnapshot();
  assert.equal(state.books['https://www.gutenberg.org/books/123'].progress, 42);
  assert.equal(state.books['pdf-abcd'].progress, 25);
  assert.equal(state.books['pdf-abcd'].positionLabel, 'Page 5 of 20');
  assert.notEqual(state.books['pdf-abcd'].type, state.books['https://www.gutenberg.org/books/123'].type);
});

test('active reading time updates daily minutes, per-book time and session records', () => {
  const { api } = createProgressContext();
  api.setBook({ id: 'book-1', title: 'Time Test', type: 'html', progress: 4, total: 50 });
  const start = Date.now();
  api.pulse(start + 18_000);
  const state = api.getSnapshot();
  const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
  assert.ok(state.days[today].seconds >= 18);
  assert.ok(state.books['book-1'].secondsRead >= 18);
  assert.ok(state.sessions.length >= 1);
});

test('goal is bounded and profile selection writes preferences and starts a timed plan', () => {
  const { api, storage, events } = createProgressContext();
  api.setGoal(500);
  assert.equal(api.getSnapshot().goalMinutes, 120);
  api.setBook({ id: 'pdf-study', title: 'Study PDF', type: 'pdf', total: 90 });
  api.applyPreset('study');
  const state = api.getSnapshot();
  assert.equal(state.activePlan.preset, 'study');
  assert.equal(state.activePlan.targetMinutes, 20);
  assert.equal(JSON.parse(storage.get('folio-settings-v1')).focusMode, false);
  assert.equal(JSON.parse(storage.get('folio-pdf-settings-v1')).font, 'system');
  assert.ok(events.some(event => event.type === 'folio:apply-reading-preset'));
  assert.ok(events.some(event => event.type === 'folio:close-modals'));
});

test('duration and streak helpers return readable results', () => {
  const { api } = createProgressContext();
  assert.equal(api.formatDuration(0), '0 min');
  assert.equal(api.formatDuration(75 * 60), '1h 15m');
  assert.equal(api.streakDays(), 0);
});


test('dashboard, HTML/PDF resume handlers, and service-worker caching are wired into the app', () => {
  assert.match(html, /id="progressModal"/);
  assert.match(html, /id="progressOpen"/);
  assert.match(html, /src="\/progress\.js" defer/);
  assert.match(app, /window\.FolioProgress\?\.setBook/);
  assert.match(app, /window\.FolioProgress\?\.updatePosition/);
  assert.match(app, /folio:resume-reading/);
  assert.match(pdfReader, /folio:resume-reading/);
  assert.match(pdfReader, /window\.FolioProgress\?\.updatePosition/);
  assert.match(server, /\"\/progress\.js\"/);
  assert.match(serviceWorker, /\/progress\.js/);
});

test('timed session completes when its active reading-time target is met', () => {
  const { api } = createProgressContext();
  api.setBook({ id: 'quick-book', title: 'Quick Session', type: 'html', progress: 2 });
  api.applyPreset('quick');
  const start = Date.now();
  for (let index = 1; index <= 10; index++) api.pulse(start + index * 30_000);
  const state = api.getSnapshot();
  assert.equal(state.activePlan.completed, true);
  assert.equal(state.activePlan.elapsedSeconds, 300);
  const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
  assert.equal(state.days[today].completedSessions, 1);
});


test('position writes are coalesced and short durations use safe UI text', () => {
  const { api, storage, window } = createProgressContext();
  api.setBook({ id: 'book-throttle', title: 'Throttle Test', type: 'html', progress: 1 });
  const before = storage.get('folio-reading-progress-v1');
  api.updatePosition({ progress: 12, position: 12, total: 100, positionLabel: 'Chapter 2' });
  api.updatePosition({ progress: 13, position: 13, total: 100, positionLabel: 'Chapter 2' });
  assert.equal(storage.get('folio-reading-progress-v1'), before, 'scroll-position updates should wait for the coalesced write');
  window.runPendingTimeouts();
  const saved = JSON.parse(storage.get('folio-reading-progress-v1'));
  assert.equal(saved.books['book-throttle'].progress, 13);
  assert.equal(api.formatDuration(20), 'under 1 min');
});
