import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCurrentShellCache } from './release-contract.mjs';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const root=new URL('../',import.meta.url);
const [source,html,sw,server,pkg]=await Promise.all([
  readFile(new URL('public/backup-restore.js',root),'utf8'),
  readFile(new URL('public/index.html',root),'utf8'),
  readFile(new URL('public/sw.js',root),'utf8'),
  readFile(new URL('server.py',root),'utf8'),
  readFile(new URL('package.json',root),'utf8')
]);
function boot(initial={}) {
  const values=new Map(Object.entries(initial).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)]));
  const elements=new Map(); const events=[];
  function el(id='') { return { id, hidden:false, value:'', textContent:'', innerHTML:'', files:[], children:[], listeners:{}, style:{}, addEventListener(type,fn){this.listeners[type]=fn;}, click(){this.clicked=true; this.listeners.click?.({target:this});}, appendChild(child){this.children.push(child);}, remove(){this.removed=true;}, closest(){return null;}, setAttribute(){}, getAttribute(){return null;} }; }
  const document={readyState:'complete',querySelector(selector){if(!selector.startsWith('#')) return null; const id=selector.slice(1); if(!elements.has(id)) elements.set(id,el(id)); return elements.get(id);},createElement(tag){const node=el(tag);node.tagName=tag.toUpperCase();return node;},body:el('body'),addEventListener(){}};
  const localStorage={getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key),key:i=>[...values.keys()][i]??null,get length(){return values.size;}};
  class CustomEvent {constructor(type,init={}){this.type=type;this.detail=init.detail;}}
  const window={confirm:()=>true,dispatchEvent:event=>events.push(event.type),setTimeout:fn=>{fn();return 1;}};
  const sandbox={window,document,localStorage,CustomEvent,Blob,URL,Date,Map,Set,JSON,Math,console};
  vm.runInNewContext(source,sandbox);
  return {api:window.FolioBackupRestore,values,elements,events,localStorage,window,document,CustomEvent};
}

test('Backup includes supported reading state and preserves scalar reader preferences',()=>{
  const b=boot({
    'folio-reading-progress-v1':{version:2,books:{'pdf:a':{id:'pdf:a',title:'Paper',type:'pdf',position:7}},sessions:[]},
    'folio-last-pdf-id-v1':'pdf:a',
    'folio-last-reader-mode-v1':'pdf',
    // PDF_DB_NAME belongs to IndexedDB, not localStorage; the backup must not fabricate a library export from it.
    'folio-pdf-library-v1':{items:[{id:'fake-localstorage-record',name:'Not a real PDF library entry'}]},
    'unrelated-secret':'do not export'
  });
  const backup=b.api.buildBackup();
  assert.equal(backup.product,'Folio Reader');
  assert.equal(backup.schemaVersion,1);
  assert.equal(backup.storage['folio-last-pdf-id-v1'],'pdf:a');
  assert.equal(backup.storage['folio-last-reader-mode-v1'],'pdf');
  assert.equal('folio-pdf-library-v1' in backup.storage,false);
  assert.equal('unrelated-secret' in backup.storage,false);
  assert.equal(backup.includesDocumentFiles,false);
});

test('Backup validator rejects incompatible or malformed input and ignores unsupported keys',()=>{
  const b=boot();
  assert.throws(()=>b.api.validateBackup({product:'Other',schemaVersion:1,storage:{'folio-reading-progress-v1':{books:{},sessions:[]}}}),/not a Folio Reader backup/);
  assert.throws(()=>b.api.validateBackup({product:'Folio Reader',schemaVersion:99,storage:{'folio-reading-progress-v1':{books:{},sessions:[]}}}),/Unsupported backup version/);
  assert.throws(()=>b.api.validateBackup({product:'Folio Reader',schemaVersion:1,storage:{'folio-reading-progress-v1':{books:{}}}}),/invalid structure/);
  const safe=b.api.validateBackup({product:'Folio Reader',schemaVersion:1,storage:{'folio-reading-progress-v1':{books:{},sessions:[]},'untrusted-key':{token:'x'}}});
  assert.deepEqual(Object.keys(safe.storage),['folio-reading-progress-v1']);
});

test('Merge import preserves local progress while adding supported state and dispatches refresh event', async()=>{
  const existing={version:2,books:{'book:local':{id:'book:local',title:'Local',lastReadAt:200,secondsRead:90}},days:{},sessions:[]};
  const b=boot({'folio-reading-progress-v1':existing,'folio-last-pdf-id-v1':'pdf:old'});
  const backup={product:'Folio Reader',schemaVersion:1,exportedAt:'2026-10-13T00:00:00Z',storage:{
    'folio-reading-progress-v1':{version:2,books:{'book:remote':{id:'book:remote',title:'Remote',lastReadAt:300,secondsRead:50}},days:{},sessions:[]},
    'folio-last-pdf-id-v1':'pdf:new',
    'folio-language-vocabulary-v1':[{id:'v1',word:'example',sentence:'An example sentence.'}]
  }};
  const input=b.elements.get('progressBackupFile');
  input.listeners.change({target:{files:[{size:JSON.stringify(backup).length,text:async()=>JSON.stringify(backup)}],value:''}});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(b.api.getPending().product,'Folio Reader');
  assert.equal(b.api.applyBackup('merge'),true);
  const merged=JSON.parse(b.values.get('folio-reading-progress-v1'));
  assert.ok(merged.books['book:local']); assert.ok(merged.books['book:remote']);
  assert.equal(b.values.get('folio-last-pdf-id-v1'),'pdf:new');
  assert.deepEqual(JSON.parse(b.values.get('folio-language-vocabulary-v1')),[{id:'v1',word:'example',sentence:'An example sentence.'}]);
  assert.ok(b.events.includes('folio:state-restored'));
});

test('Release metadata includes new offline assets and local server routes',()=>{
  assert.equal(JSON.parse(pkg).version,'1.16.0');
  assertCurrentShellCache(sw);
  for(const asset of ["'/technical-pdf.js'","'/listen-follow.js'","'/reading-queue.js'","'/backup-restore.js'"]) assert.ok(sw.includes(asset),`missing ${asset}`);
  for(const asset of ['/technical-pdf.js','/listen-follow.js','/reading-queue.js','/backup-restore.js']) assert.ok(server.includes(`"${asset}"`),`local route missing ${asset}`);
  assert.match(html,/id="progressBackupExport"/);
});
