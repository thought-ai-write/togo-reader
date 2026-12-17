import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {archivePath,resolveEpubHref,inspectEpub,readEpubEntry,crc32} from '../public/epub-archive.mjs';
function zip(files){
 const parts=[],directory=[];let offset=0;
 for(const [name,value,method=0] of files){
  const n=Buffer.from(name),raw=Buffer.from(value),packed=method===8?deflateRawSync(raw):raw,crc=crc32(raw);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(method,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(n.length,26);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(n.length,28);central.writeUInt32LE(offset,42);
  parts.push(local,n,packed);directory.push(central,n);offset+=local.length+n.length+packed.length;
 }
 const dir=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
 const all=Buffer.concat([...parts,dir,end]);return all.buffer.slice(all.byteOffset,all.byteOffset+all.byteLength);
}
const files=()=>[['mimetype','application/epub+zip'],['META-INF/container.xml','<container/>'],['OPS/chapter.xhtml','<p>Reading test.</p>',8]];
test('checksums match the standard CRC32 test vector',()=>assert.equal(crc32(Buffer.from('123456789')),0xcbf43926));
test('EPUB relative resources resolve within archive',()=>{assert.deepEqual(resolveEpubHref('OPS/Text/ch1.xhtml','../Images/a%20b.png#figure'),{path:'OPS/Images/a b.png',fragment:'figure'});assert.deepEqual(resolveEpubHref('OPS/ch.xhtml','#note'),{path:'OPS/ch.xhtml',fragment:'note'});});
test('remote and escaping resource paths are rejected',()=>{for(const x of ['https://a.test/a','//a.test/a','../../../x','%2fsecret','x%5cy','file:///tmp/x','x?token=1'])assert.equal(resolveEpubHref('OPS/ch.xhtml',x),null);});
test('archive paths cannot traverse or contain absolute paths',()=>{for(const x of ['../x','a/../x','/x','C:/x','a\\x','a//x','a/./x'])assert.throws(()=>archivePath(x));});
test('stored and deflated entries round trip',async()=>{const b=zip(files()),e=inspectEpub(b);assert.equal(e.size,3);assert.equal(Buffer.from(await readEpubEntry(b,e.get('mimetype'))).toString(),'application/epub+zip');assert.equal(Buffer.from(await readEpubEntry(b,e.get('OPS/chapter.xhtml'))).toString(),'<p>Reading test.</p>');});
test('unrelated ZIP, duplicate and traversal entries fail closed',()=>{assert.throws(()=>inspectEpub(zip([['readme','hello']])));assert.throws(()=>inspectEpub(zip([...files(),files()[2]])));assert.throws(()=>inspectEpub(zip([...files(),['../outside','x']])));});
test('tampered stored resource fails checksum',async()=>{const b=zip(files()),e=inspectEpub(b),entry=e.get('META-INF/container.xml');new Uint8Array(b)[entry.data]^=1;await assert.rejects(readEpubEntry(b,entry),/checksum/);});
test('deflated output cannot exceed declared bounds',async()=>{const b=zip(files()),e=inspectEpub(b),entry=e.get('OPS/chapter.xhtml');await assert.rejects(readEpubEntry(b,{...entry,length:1}),/declared size/);});
test('local header inconsistency is rejected',()=>{const b=zip(files());new DataView(b).setUint16(8,8,true);assert.throws(()=>inspectEpub(b));});
test('oversized expanded entry is rejected before extraction',()=>{const b=zip(files()),v=new DataView(b),central=v.getUint32(v.byteLength-6,true);v.setUint32(central+24,9*1024*1024,true);assert.throws(()=>inspectEpub(b));});
