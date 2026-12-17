export const MAX_EPUB_BYTES=16*1024*1024;
const MAX_EXPANDED=48*1024*1024,MAX_ENTRY=8*1024*1024;
const utf8=new TextDecoder('utf-8',{fatal:true});
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
export function crc32(bytes){let n=0xffffffff;for(const b of bytes)n=(n>>>8)^crcTable[(n^b)&255];return (n^0xffffffff)>>>0;}
export function archivePath(raw){
 if(typeof raw!=='string'||!raw||raw.length>1024||/[\\:\x00-\x1f\x7f]/.test(raw)||raw.startsWith('/')||raw.includes('?')||raw.includes('#'))throw Error('Unsafe EPUB archive path.');
 const parts=raw.split('/');
 if(parts.some((p,i)=>p==='.'||p==='..'||(!p&&i!==parts.length-1)))throw Error('Unsafe EPUB archive path.');
 return raw;
}
export function resolveEpubHref(base,href){
 if(typeof href!=='string'||href.length>2048||/^[a-z][a-z0-9+.-]*:/i.test(href)||href.startsWith('/')||href.includes('?'))return null;
 try{
  const split=href.indexOf('#'),path=decodeURIComponent(split<0?href:href.slice(0,split)),fragment=split<0?'':decodeURIComponent(href.slice(split+1));
  if(/[\\:\x00-\x1f\x7f?#]/.test(path)||path.startsWith('/')||fragment.length>512)return null;
  const result=path?base.split('/').slice(0,-1):base.split('/');
  if(path)for(const p of path.split('/')){if(!p||p==='.')continue;if(p==='..'){if(!result.length)return null;result.pop();}else result.push(p);}
  return {path:archivePath(result.join('/')),fragment};
 }catch{return null;}
}
export function inspectEpub(buffer){
 if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<22||buffer.byteLength>MAX_EPUB_BYTES)throw Error('EPUB must be under 16 MiB.');
 const d=new DataView(buffer),bytes=new Uint8Array(buffer);let e=-1;
 for(let i=d.byteLength-22;i>=Math.max(0,d.byteLength-65557);i--)if(d.getUint32(i,true)===0x06054b50&&i+22+d.getUint16(i+20,true)===d.byteLength){e=i;break;}
 if(e<0||d.getUint16(e+4,true)||d.getUint16(e+6,true))throw Error('Invalid or multi-disk EPUB archive.');
 const count=d.getUint16(e+10,true),size=d.getUint32(e+12,true),start=d.getUint32(e+16,true);
 if(!count||count>4096||count!==d.getUint16(e+8,true)||start+size!==e)throw Error('Unsupported EPUB directory.');
 let pos=start,total=0;const entries=new Map(),ranges=[];
 for(let i=0;i<count;i++){
  if(pos+46>e||d.getUint32(pos,true)!==0x02014b50)throw Error('Invalid EPUB central entry.');
  const flags=d.getUint16(pos+8,true),method=d.getUint16(pos+10,true),crc=d.getUint32(pos+16,true),packed=d.getUint32(pos+20,true),length=d.getUint32(pos+24,true),nl=d.getUint16(pos+28,true),xl=d.getUint16(pos+30,true),cl=d.getUint16(pos+32,true),offset=d.getUint32(pos+42,true),next=pos+46+nl+xl+cl;
  if(next>e||!nl||(flags&~0x80e)!==0||![0,8].includes(method)||length>MAX_ENTRY||d.getUint16(pos+34,true)||offset+30>start)throw Error('Encrypted or unsupported EPUB entry.');
  const name=archivePath(utf8.decode(bytes.subarray(pos+46,pos+46+nl)));
  if(entries.has(name))throw Error('Duplicate EPUB entry.');
  if(d.getUint32(offset,true)!==0x04034b50||d.getUint16(offset+6,true)!==flags||d.getUint16(offset+8,true)!==method)throw Error('Invalid EPUB local record.');
  const localNL=d.getUint16(offset+26,true),localXL=d.getUint16(offset+28,true),data=offset+30+localNL+localXL;
  if(data+packed>start||utf8.decode(bytes.subarray(offset+30,offset+30+localNL))!==name||(method===0&&packed!==length))throw Error('Invalid EPUB entry bounds.');
  if(!(flags&8)&&(d.getUint32(offset+14,true)!==crc||d.getUint32(offset+18,true)!==packed||d.getUint32(offset+22,true)!==length))throw Error('Inconsistent EPUB local record.');
  total+=length;if(total>MAX_EXPANDED)throw Error('Expanded EPUB exceeds 48 MiB.');
  entries.set(name,{name,data,packed,length,method,crc});ranges.push([offset,data+packed]);pos=next;
 }
 if(pos!==e)throw Error('Invalid EPUB directory length.');
 ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)if(ranges[i][0]<ranges[i-1][1])throw Error('Overlapping EPUB entries.');
 const mimetype=entries.get('mimetype');
 if(!mimetype||mimetype.method!==0||utf8.decode(bytes.subarray(mimetype.data,mimetype.data+mimetype.packed))!=='application/epub+zip'||!entries.has('META-INF/container.xml'))throw Error('Not an EPUB publication.');
 return entries;
}
export async function readEpubEntry(buffer,entry){
 if(!entry)throw Error('Missing EPUB resource.');
 const packed=new Uint8Array(buffer,entry.data,entry.packed);
 let out;
 if(entry.method===0)out=packed;
 else{
  if(typeof DecompressionStream!=='function')throw Error('This browser cannot decompress EPUB files.');
  const reader=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  out=new Uint8Array(entry.length);let at=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;if(at+value.length>out.length)throw Error('EPUB entry exceeds declared size.');out.set(value,at);at+=value.length;}if(at!==out.length)throw Error('Truncated EPUB entry.');}
  finally{await reader.cancel().catch(()=>{});}
 }
 if(out.length!==entry.length||crc32(out)!==entry.crc)throw Error('EPUB entry checksum mismatch.');
 return out;
}
