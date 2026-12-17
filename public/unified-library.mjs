import {MAX_EPUB_BYTES} from './epub-archive.mjs';
import {convertDocling, MAX_CONVERTED_BYTES} from './docling-import.mjs';
import {MAX_TEXT_BYTES,MAX_DOCX_BYTES,normalizeArticleUrl,plainTextBlocks,makeImportedBook,sortShelf,moveShelfItem,validateDocx} from './import-model.mjs';
const $=id=>document.getElementById(id);
const META_KEY='folio-unified-library-v1';
const LAST_HTML='folio-last-html-id-v1';
let prefs={items:{},folders:[],sort:'manual',folder:'all',open:false},all=[],renderToken=0,busy=false;
try{const raw=JSON.parse(localStorage.getItem(META_KEY)||'{}');if(raw&&typeof raw==='object'){prefs.items=raw.items&&typeof raw.items==='object'&&!Array.isArray(raw.items)?raw.items:{};prefs.folders=Array.isArray(raw.folders)?raw.folders.filter(x=>typeof x==='string'&&x!=='all').slice(0,100):[];prefs.sort=['manual','title','recent'].includes(raw.sort)?raw.sort:'manual';prefs.folder=prefs.folders.includes(raw.folder)?raw.folder:'all';prefs.open=Boolean(raw.open);}}catch{}
function save(){try{localStorage.setItem(META_KEY,JSON.stringify(prefs));}catch{}}
function status(message){$('unifiedLibraryStatus').textContent=message||'';}
function button(label,action,title=label){const b=document.createElement('button');b.type='button';b.textContent=label;b.title=title;b.setAttribute('aria-label',title);b.addEventListener('click',action);return b;}
function option(value,label){const o=document.createElement('option');o.value=value;o.textContent=label;return o;}
let libraryPromise=null;
function libraries(){
  if(!libraryPromise)libraryPromise=import('./vendor/imports/import-libraries.mjs').catch(()=>{libraryPromise=null;throw new Error('The document conversion bundle is unavailable. Run npm install and npm run build:imports, or use the deployed site.');});
  return libraryPromise;
}
async function localId(buffer){if(!crypto.subtle)throw new Error('Local imports require HTTPS or localhost.');const hash=await crypto.subtle.digest('SHA-256',buffer);return new URL('/local-document/'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join(''),location.origin).href;}
async function readLimited(response,limit){
  if(!response.ok)throw new Error('The website returned HTTP '+response.status+'.');
  if(Number(response.headers.get('content-length'))>limit)throw new Error('The webpage exceeds 4 MiB.');
  if(!response.body)throw new Error('The browser could not stream this response.');
  const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,text='';
  try{while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>limit)throw new Error('The webpage exceeds 4 MiB.');text+=decoder.decode(value,{stream:true});}return text+decoder.decode();}
  finally{await reader.cancel().catch(()=>{});}
}
async function convertWeb(raw){
  const sourceUrl=normalizeArticleUrl(raw);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
    let response;try{response=await fetch(sourceUrl,{mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal,headers:{Accept:'text/html, text/plain'}});}catch{throw new Error('The website blocked browser access, redirects, or the connection timed out. Save the page as HTML or paste its text.');}
    const type=response.headers.get('content-type')||'';
    if(!/^(text\/html|application\/xhtml\+xml|text\/plain)\b/i.test(type))throw new Error('This address does not return a supported HTML or text page.');
    const text=await readLimited(response,MAX_TEXT_BYTES);
    const result=/^text\/plain\b/i.test(type)?{title:new URL(sourceUrl).hostname,blocks:plainTextBlocks(text)}:(await libraries()).articleBlocks(text);
    return makeImportedBook({...result,sourceUrl,format:'web'});
  }finally{clearTimeout(timer);}
}
function convertWord(buffer){
  validateDocx(buffer);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./vendor/imports/docx-worker.mjs',import.meta.url),{type:'module'});
    const finish=(error,value)=>{clearTimeout(timer);worker.terminate();error?reject(error):resolve(value);};
    const timer=setTimeout(()=>finish(new Error('Word conversion exceeded 25 seconds.')),25000);
    worker.onmessage=event=>event.data?.ok?finish(null,event.data):finish(new Error(event.data?.error||'Word conversion failed.'));
    worker.onerror=()=>finish(new Error('Word conversion worker unavailable. Check the import build.'));
    worker.postMessage(buffer,[buffer]);
  });
}
async function importFile(file){
  const ext=file.name.split('.').at(-1).toLowerCase();
  if(ext==='pdf'){if(!await window.FolioPDFLibrary.openFile(file))throw new Error('Could not open the PDF. Check the document and try again.');return;}
  if(!['txt','md','markdown','docx','html','htm','json','epub'].includes(ext))throw new Error('Choose a PDF, EPUB, TXT, Markdown, DOCX, HTML or Docling JSON file.');
  if(file.size>(ext==='epub'?MAX_EPUB_BYTES:ext==='json'?MAX_CONVERTED_BYTES:ext==='docx'?MAX_DOCX_BYTES:MAX_TEXT_BYTES))throw new Error('File exceeds the local import size limit.');
  const buffer=await file.arrayBuffer();
  const articleMode=['html','htm'].includes(ext)&&$('unifiedArticleMode').checked;
  const identity=articleMode?await new Blob([buffer,'\nfolio-saved-article-v1']).arrayBuffer():buffer;
  const sourceUrl=await localId(identity);
  let title=file.name.replace(/\.[^.]+$/,'');let blocks,format=ext,conversion=null,ebook=null,article=null;
  if(ext==='epub'){ebook=await (await import('./vendor/imports/epub-import.mjs')).epubBook(buffer);title=ebook.title;blocks=ebook.blocks;}
  else if(ext==='json'){conversion=convertDocling(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer)));blocks=conversion.blocks;title=conversion.title;format='docling';}
  else if(ext==='docx'){const result=await convertWord(buffer);blocks=(await libraries()).htmlBlocks(result.html);}
  else{const text=new TextDecoder().decode(buffer);if(ext==='txt')blocks=plainTextBlocks(text);else if(ext==='md'||ext==='markdown'){blocks=(await libraries()).markdownBlocks(text);format='md';}else{const converter=await libraries();if(articleMode){article=converter.articleBlocks(text);blocks=article.blocks;title=article.title||title;format='html';}else{blocks=converter.htmlBlocks(text);format='html';}}}
  const prepared=makeImportedBook({title,author:ebook?.author||article?.author||'',sourceUrl,format,blocks});
  if(ebook){prepared.chapters=ebook.chapters;prepared.importWarnings=ebook.warnings;}
  if(conversion){prepared.sourcePdfSha=conversion.sourceSha;prepared.conversionWarnings=conversion.warnings.length;}
  const stored=await window.FolioHtmlLibrary.openPrepared(prepared);
  if(!stored)throw new Error('Opened for this session, but local storage could not save the extracted document. Keep the original file.');
  return ebook?.warnings.length?'EPUB opened. Some content was omitted: '+ebook.warnings.slice(0,3).join('; '):'';
}
async function importPaste(){
  const text=$('unifiedPasteText').value;
  if(!text.trim())throw new Error('Paste some text first.');
  const bytes=new TextEncoder().encode(text);if(bytes.byteLength>MAX_TEXT_BYTES)throw new Error('Pasted text exceeds 4 MiB.');
  const title=$('unifiedPasteTitle').value.trim()||'Pasted document';
  const sourceUrl=await localId(new TextEncoder().encode(title+'\n'+text).buffer);
  const stored=await window.FolioHtmlLibrary.openPrepared(makeImportedBook({title,sourceUrl,format:'txt',blocks:plainTextBlocks(text)}));
  if(!stored)throw new Error('Opened for this session; local storage was unavailable.');
  $('unifiedPasteText').value='';$('unifiedPasteTitle').value='';$('unifiedPaste').hidden=true;
}
async function run(action){if(busy)return;busy=true;status('Opening…');$('unifiedLibrary').setAttribute('aria-busy','true');try{const message=await action();status(typeof message==='string'?message:'');}catch(error){status(error?.message||'Could not open the document.');}finally{busy=false;$('unifiedLibrary').removeAttribute('aria-busy');await render();}}
let lastLibraryFocus=null;
function setOpen(value,focus=false){
  const wasOpen=prefs.open;
  if(value&&!wasOpen)lastLibraryFocus=document.activeElement;
  prefs.open=Boolean(value);save();
  $('unifiedLibrary').hidden=!prefs.open;document.body.classList.toggle('unified-library-open',prefs.open);
  document.querySelectorAll('[data-library-toggle]').forEach(b=>b.setAttribute('aria-expanded',String(prefs.open)));
  if(prefs.open){void render();if(focus)requestAnimationFrame(()=>$('unifiedSearch').focus());}
  else if(wasOpen&&focus&&lastLibraryFocus?.isConnected)lastLibraryFocus.focus();
}
function editItem(item){
  const area=$('unifiedItemEditor');area.replaceChildren();area.hidden=false;
  const label=document.createElement('strong');label.textContent=item.title;area.append(label);
  const folder=document.createElement('select');folder.setAttribute('aria-label','Document folder');folder.append(option('','No folder'));prefs.folders.forEach(x=>folder.append(option(x,x)));folder.value=prefs.items[item.key]?.folder||'';
  folder.addEventListener('change',()=>{prefs.items[item.key]={...prefs.items[item.key],folder:folder.value};save();void render();});area.append(folder);
  const actions=document.createElement('div');actions.className='unified-row-actions';
  const pinned=Boolean(prefs.items[item.key]?.pinned);
  actions.append(button(pinned?'Unpin':'Pin',()=>{prefs.items[item.key]={...prefs.items[item.key],pinned:!pinned};save();area.hidden=true;void render();}),button('↑',()=>{prefs.items=moveShelfItem(all,prefs.items,item.key,-1);prefs.sort='manual';save();void render();},'Move up'),button('↓',()=>{prefs.items=moveShelfItem(all,prefs.items,item.key,1);prefs.sort='manual';save();void render();},'Move down'),button('Remove',()=>{if(!confirm('Remove this document from the local library? Keep the original file.'))return;void run(async()=>{if(item.kind==='pdf')await window.FolioPDFLibrary.remove(item.id);else await window.FolioHtmlLibrary.remove(item.id);delete prefs.items[item.key];save();area.hidden=true;});}),button('Done',()=>{area.hidden=true;}));area.append(actions);
}
async function render(){
  const token=++renderToken;
  const [pdfs,html]=await Promise.all([window.FolioPDFLibrary?.list().catch(()=>[])||[],window.FolioHtmlLibrary?.list()||[]]);
  if(token!==renderToken)return;
  all=[...pdfs.map(x=>({key:'pdf:'+x.id,id:x.id,kind:'pdf',title:x.name||'PDF',format:'PDF',openedAt:x.lastOpenedAt||x.addedAt||0,position:x.page?'Page '+x.page:''})),...html.map(x=>({key:'html:'+x.url,id:x.url,kind:'html',title:x.title,format:(x.format||'HTML').toUpperCase(),openedAt:x.openedAt||0,position:x.progress?Math.round(x.progress)+'%':''}))];
  renderShelf();
}
function renderShelf(){
  const folder=$('unifiedFolder');folder.replaceChildren(option('all','All documents'),...prefs.folders.map(x=>option(x,x)));folder.value=prefs.folder;
  $('unifiedSort').value=prefs.sort;
  const list=$('unifiedLibraryList');list.replaceChildren();
  for(const item of sortShelf(all,prefs.items,$('unifiedSearch').value,prefs.folder,prefs.sort)){
    const row=document.createElement('div');row.className='unified-document-row';
    const main=button('',()=>void run(async()=>{if(item.kind==='pdf'){if(!await window.FolioPDFLibrary.open(item.id))throw new Error('Could not reopen the saved PDF.');}else if(!await window.FolioHtmlLibrary.open(item.id))throw new Error(window.FolioHtmlLibrary.lastError||'The saved document is unavailable. Reimport its original file.');if(matchMedia('(max-width:900px)').matches)setOpen(false);}),item.title);
    main.className='unified-document-open';
    const title=document.createElement('strong');title.textContent=(prefs.items[item.key]?.pinned?'★ ':'')+item.title;
    const detail=document.createElement('small');detail.textContent=[item.format,item.position,prefs.items[item.key]?.folder].filter(Boolean).join(' · ');main.append(title,detail);
    row.append(main,button('⋯',()=>editItem(item),'Organize '+item.title));list.append(row);
  }
  if(!list.children.length){const msg=document.createElement('p');msg.className='unified-empty';msg.textContent='No matching documents. Open a file or paste text.';list.append(msg);}
}
function init(){
  document.querySelectorAll('[data-library-toggle]').forEach(b=>b.addEventListener('click',()=>setOpen(!prefs.open,true)));
  $('unifiedClose').addEventListener('click',()=>setOpen(false,true));
  $('unifiedOpenFile').addEventListener('click',()=>$('unifiedFile').click());
  $('unifiedFile').addEventListener('change',event=>{const file=event.target.files?.[0];event.target.value='';if(file)void run(()=>importFile(file));});
  $('unifiedUrlForm').addEventListener('submit',event=>{event.preventDefault();const raw=$('unifiedUrl').value.trim();void run(async()=>{const url=normalizeArticleUrl(raw);if(/\.pdf$/i.test(new URL(url).pathname)){if(!await window.FolioPDFLibrary.openUrl(url))throw new Error('PDF link could not be opened. Download the file and import it locally.');}else if(!await window.FolioHtmlLibrary.open(url,{forceRefresh:true}))throw new Error(window.FolioHtmlLibrary.lastError||'Webpage import failed. Try saved HTML or pasted text.');});});
  $('unifiedPasteButton').addEventListener('click',()=>{$('unifiedPaste').hidden=!$('unifiedPaste').hidden;});
  $('unifiedPasteForm').addEventListener('submit',event=>{event.preventDefault();void run(importPaste);});
  $('unifiedSearch').addEventListener('input',renderShelf);
  $('unifiedFolder').addEventListener('change',event=>{prefs.folder=event.target.value;save();renderShelf();});
  $('unifiedSort').addEventListener('change',event=>{prefs.sort=event.target.value;save();renderShelf();});
  $('unifiedNewFolder').addEventListener('click',()=>{const name=prompt('Folder name')?.trim().slice(0,80);if(!name||name==='all'||prefs.folders.includes(name)||prefs.folders.length>=100)return;prefs.folders.push(name);save();void render();});
  window.addEventListener('folio:library-changed',()=>{if(prefs.open)void render();});
  window.addEventListener('folio:state-restored',()=>{try{const raw=JSON.parse(localStorage.getItem(META_KEY)||'{}');prefs.items=raw.items&&typeof raw.items==='object'&&!Array.isArray(raw.items)?raw.items:{};prefs.folders=Array.isArray(raw.folders)?raw.folders.filter(x=>typeof x==='string'&&x!=='all').slice(0,100):[];prefs.sort=['manual','title','recent'].includes(raw.sort)?raw.sort:'manual';prefs.folder=prefs.folders.includes(raw.folder)?raw.folder:'all';setOpen(Boolean(raw.open));}catch{}});
  window.addEventListener('keydown',event=>{if(event.key==='Escape'&&prefs.open&&matchMedia('(max-width:900px)').matches&&!document.querySelector('dialog[open]')){event.preventDefault();setOpen(false,true);}});
  setOpen(prefs.open);
}
window.FolioImport={convertWeb,openLibrary:()=>setOpen(true,true),toggleLibrary:()=>setOpen(!prefs.open,true),closeLibrary:()=>setOpen(false),getLastHtml:()=>localStorage.getItem(LAST_HTML)};
init();
