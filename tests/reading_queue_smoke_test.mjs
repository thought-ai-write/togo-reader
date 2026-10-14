import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const [html, source, progress, css] = await Promise.all([
  readFile(new URL('public/index.html', root), 'utf8'),
  readFile(new URL('public/reading-queue.js', root), 'utf8'),
  readFile(new URL('public/progress.js', root), 'utf8'),
  readFile(new URL('public/style.css', root), 'utf8')
]);
function createQueue() {
  const records = new Map();
  const listeners = new Map();
  const snapshot = { books: {
    'html:one': { id:'html:one', title:'A book', type:'html', progress:20, position:2, total:10, positionLabel:'Chapter 1', lastReadAt:Date.now(), secondsRead:120 },
    'pdf:two': { id:'pdf:two', title:'A paper', type:'pdf', progress:40, position:4, total:10, positionLabel:'Page 4', lastReadAt:Date.now(), secondsRead:240 }
  }, days:{}, sessions:[], goalMinutes:20 };
  const progressApi = { getSnapshot:()=>structuredClone(snapshot), getCurrentBook:()=>snapshot.books['html:one'], formatDuration:s=>`${Math.floor(s/60)} min`, dispatchResume: book => { snapshot.resumed=book.id; } };
  const window = { FolioProgress:progressApi, addEventListener:(type, fn)=>{ if(!listeners.has(type)) listeners.set(type,[]); listeners.get(type).push(fn); }, dispatchEvent:event => { for(const fn of listeners.get(event.type)||[]) fn(event); }, setTimeout, clearTimeout };
  const document = { readyState:'complete', querySelector:()=>null, querySelectorAll:()=>[], addEventListener(){} };
  const localStorage = { getItem:key=>records.has(key)?records.get(key):null, setItem:(key,value)=>records.set(key,String(value)), removeItem:key=>records.delete(key) };
  class CustomEvent { constructor(type,init={}) { this.type=type; this.detail=init.detail; } }
  vm.runInNewContext(source, { window, document, localStorage, CustomEvent, Date, setTimeout, clearTimeout, structuredClone, console });
  return { api:window.FolioReadingQueue, listeners, records, snapshot, window, CustomEvent };
}

test('Reading queue supports duplicate-safe add, reordering, complete/archive and restore', () => {
  const q=createQueue();
  assert.equal(q.api.addToQueue('html:one'), true);
  assert.equal(q.api.addToQueue('pdf:two'), true);
  assert.equal(q.api.addToQueue('pdf:two'), true);
  assert.deepEqual(Array.from(q.api.getSnapshot().queue, x=>x.id), ['html:one','pdf:two']);
  q.api.move('pdf:two',-1);
  assert.deepEqual(Array.from(q.api.getSnapshot().queue, x=>x.id), ['pdf:two','html:one']);
  q.api.setStatus('pdf:two','completed');
  assert.deepEqual(Array.from(q.api.getSnapshot().queue, x=>x.id), ['html:one']);
  q.api.restore('pdf:two'); q.api.addToQueue('pdf:two');
  assert.equal(q.api.getSnapshot().statuses['pdf:two'].status,'reading');
  q.api.setStatus('html:one','archived');
  assert.equal(q.api.getSnapshot().statuses['html:one'].status,'archived');
  q.api.restore('html:one');
  assert.equal(q.api.getSnapshot().statuses['html:one'].status,'reading');
});

test('Page goal counts distinct document positions and persists goal preferences', () => {
  const q=createQueue();
  q.api.setGoalMode('pages'); q.api.setGoalPages(7);
  const listener=(q.listeners.get('folio:progress-position')||[])[0];
  assert.equal(typeof listener,'function');
  const event = (position, changed=true) => ({ type:'folio:progress-position', detail:{ book:{ id:'pdf:two', type:'pdf' }, position, changed } });
  listener(event(4)); listener(event(4)); listener(event(5)); listener(event(6,false));
  const state=q.api.getSnapshot(); const today=new Date(); const key=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
  assert.equal(state.goalMode,'pages'); assert.equal(state.goalPages,7);
  assert.equal(state.days[key].pages,2);
  assert.equal(JSON.parse(q.records.get('folio-reading-management-v1')).days[key].pages,2);
});

test('Queue, weekly review, goal, and portable backup controls are wired in the progress dashboard', () => {
  for(const id of ['readingManagerSection','queueAddCurrent','readingGoalMode','readingGoalPages','readingQueueList','readingAvailableList','readingCompletedList','readingArchivedList','weeklyActiveDays','weeklyBooksOpened','weeklyLocationsVisited','weeklyBooksCompleted','progressBackupExport','progressBackupChoose','progressBackupFile','progressBackupMerge','progressBackupReplace']) assert.match(html,new RegExp(`id="${id}"`),`missing ${id}`);
  assert.match(source,/data-queue-action="up"/); assert.match(source,/data-queue-action="down"/); assert.match(source,/data-queue-action="complete"/); assert.match(source,/data-queue-action="archive"/);
  assert.match(progress,/folio:progress-position/); assert.match(progress,/folio:state-restored/);
  for(const selector of ['.reading-queue-item','.weekly-review-card','.reading-backup-card']) assert.ok(css.includes(selector),`missing ${selector}`);
});
