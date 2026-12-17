// Shared import limits and pure library helpers. No network access in this module.
export const MAX_TEXT_BYTES=4*1024*1024;
export const MAX_DOCX_BYTES=8*1024*1024;
export function normalizeArticleUrl(raw){
  const url=new URL(String(raw).trim());
  if(url.protocol!=='https:'||url.username||url.password||url.port)throw new Error('Use a public HTTPS page without credentials or a custom port.');
  const host=url.hostname.toLowerCase();
  if(!host.includes('.')||host.endsWith('.local')||host.endsWith('.localhost')||host.endsWith('.internal')||host.endsWith('.')||/^[\d.]+$/.test(host)||host.includes(':'))throw new Error('Use a public website hostname.');
  url.hash='';return url.href;
}
export function plainTextBlocks(text){
  if(typeof text!=='string'||text.length>MAX_TEXT_BYTES)throw new Error('Text exceeds the import limit.');
  const clean=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  return clean.split(/\n[ \t]*\n+/).map(p=>p.trim()).filter(Boolean).map((text,i)=>({id:'import-block-'+i,type:'paragraph',text}));
}
export function makeImportedBook({title,author='',sourceUrl,format,blocks}){
  if(!Array.isArray(blocks)||!blocks.length||blocks.length>25000)throw new Error('No readable content, or too many document blocks.');
  const wordCount=blocks.reduce((n,b)=>n+(String(b.text||'').trim().match(/\S+/g)||[]).length,0);
  return {title:String(title||'Untitled document').slice(0,240),author:String(author||'').slice(0,160),sourceUrl,format,localImport:true,wordCount,blocks,chapters:blocks.filter(b=>b.type==='heading').map(b=>({id:b.id,title:b.text,level:b.level}))};
}
export function sortShelf(items,meta={},query='',folder='all',sort='manual'){
  const q=String(query).toLowerCase().trim();
  const rank=x=>Number.isFinite(meta[x.key]?.order)?meta[x.key].order:Number.MAX_SAFE_INTEGER;
  return items.filter(x=>(!q||String(x.title).toLowerCase().includes(q))&&(folder==='all'||(meta[x.key]?.folder||'')===folder))
    .slice().sort((a,b)=>Number(Boolean(meta[b.key]?.pinned))-Number(Boolean(meta[a.key]?.pinned))||(sort==='title'?String(a.title).localeCompare(String(b.title)):sort==='recent'?(b.openedAt||0)-(a.openedAt||0):rank(a)-rank(b))||String(a.title).localeCompare(String(b.title)));
}
export function moveShelfItem(items,meta,key,direction){
  const ordered=sortShelf(items,meta);const i=ordered.findIndex(x=>x.key===key),j=i+direction;
  if(i<0||j<0||j>=ordered.length||Boolean(meta[key]?.pinned)!==Boolean(meta[ordered[j].key]?.pinned))return meta;
  [ordered[i],ordered[j]]=[ordered[j],ordered[i]];
  const next={...meta};ordered.forEach((x,index)=>next[x.key]={...next[x.key],order:index});return next;
}
// Check ordinary ZIP central directory before running DOCX conversion in a worker.
export function validateDocx(buffer){
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength>MAX_DOCX_BYTES||buffer.byteLength<22)throw new Error('DOCX must be under 8 MiB.');
  const d=new DataView(buffer);let end=-1;
  for(let i=d.byteLength-22;i>=Math.max(0,d.byteLength-65557);i--)if(d.getUint32(i,true)===0x06054b50&&i+22+d.getUint16(i+20,true)===d.byteLength){end=i;break;}
  if(end<0||d.getUint16(end+4,true)||d.getUint16(end+6,true))throw new Error('Invalid or unsupported ZIP document.');
  const count=d.getUint16(end+10,true),size=d.getUint32(end+12,true),start=d.getUint32(end+16,true);
  if(!count||count>4096||start+size>end||count!==d.getUint16(end+8,true))throw new Error('Unsupported Word archive.');
  let pos=start,total=0,documentFound=false;const decoder=new TextDecoder();
  for(let i=0;i<count;i++){
    if(pos+46>start+size||d.getUint32(pos,true)!==0x02014b50)throw new Error('Invalid Word archive entry.');
    const flags=d.getUint16(pos+8,true),method=d.getUint16(pos+10,true),packed=d.getUint32(pos+20,true),unpacked=d.getUint32(pos+24,true),nameSize=d.getUint16(pos+28,true),extra=d.getUint16(pos+30,true),comment=d.getUint16(pos+32,true);
    const next=pos+46+nameSize+extra+comment;
    if(next>start+size||flags&1||![0,8].includes(method)||unpacked>16*1024*1024||packed>buffer.byteLength)throw new Error('Unsupported or oversized Word entry.');
    const name=decoder.decode(new Uint8Array(buffer,pos+46,nameSize));
    if(name==='word/document.xml')documentFound=true;
    total+=unpacked;if(total>48*1024*1024)throw new Error('Expanded Word file exceeds 48 MiB.');
    pos=next;
  }
  if(!documentFound)throw new Error('This is not a DOCX document.');
  return true;
}
