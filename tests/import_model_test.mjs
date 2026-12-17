import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_TEXT_BYTES,normalizeArticleUrl,plainTextBlocks,makeImportedBook,sortShelf,moveShelfItem,validateDocx} from '../public/import-model.mjs';
test('public HTTPS address is normalized without a fragment',()=>assert.equal(normalizeArticleUrl(' https://example.com/story#part '),'https://example.com/story'));
test('non-HTTPS, embedded credentials, IP and local names are rejected',()=>{for(const url of ['http://example.com','https://name:pass@example.com','https://127.0.0.1','https://[::1]','https://printer.local','https://example.com:8443'])assert.throws(()=>normalizeArticleUrl(url));});
test('plain text preserves paragraph boundaries and line breaks',()=>assert.deepEqual(plainTextBlocks('\uFEFFFirst line\r\nsecond line\r\n\r\nThird.').map(x=>x.text),['First line\nsecond line','Third.']));
test('plain text size limit is enforced',()=>assert.throws(()=>plainTextBlocks('x'.repeat(MAX_TEXT_BYTES+1))));
test('imported document includes stable source key and headings',()=>{const b=makeImportedBook({title:'Example',sourceUrl:'https://example.com/article',format:'md',blocks:[{id:'a',type:'heading',level:2,text:'Chapter one'},{id:'b',type:'paragraph',text:'Three more words'}]});assert.equal(b.wordCount,5);assert.equal(b.chapters[0].id,'a');assert.equal(b.localImport,true);});
test('empty documents are rejected',()=>assert.throws(()=>makeImportedBook({blocks:[]})));
const shelf=[{key:'pdf:a',title:'A',openedAt:1},{key:'html:b',title:'B',openedAt:2},{key:'pdf:c',title:'C',openedAt:3}];
test('pinned documents stay above normal documents',()=>assert.equal(sortShelf(shelf,{'pdf:c':{pinned:true}},'','all','title')[0].key,'pdf:c'));
test('folder and search filters combine',()=>assert.deepEqual(sortShelf(shelf,{'html:b':{folder:'Work'}},'b','Work').map(x=>x.key),['html:b']));
test('manual order persists across file formats',()=>assert.deepEqual(sortShelf(shelf,moveShelfItem(shelf,{},'html:b',-1)).map(x=>x.key),['html:b','pdf:a','pdf:c']));
test('moving a pinned item across unpinned boundary is a no-op',()=>{const meta={'pdf:a':{pinned:true}};assert.equal(moveShelfItem(shelf,meta,'pdf:a',1),meta);});
function archive(name='word/document.xml',unpacked=100,flags=0){
  const bytes=new TextEncoder().encode(name),size=46+bytes.length,buffer=new ArrayBuffer(size+22),d=new DataView(buffer);
  d.setUint32(0,0x02014b50,true);d.setUint16(8,flags,true);d.setUint16(10,8,true);d.setUint32(20,5,true);d.setUint32(24,unpacked,true);d.setUint16(28,bytes.length,true);new Uint8Array(buffer,46,bytes.length).set(bytes);
  d.setUint32(size,0x06054b50,true);d.setUint16(size+8,1,true);d.setUint16(size+10,1,true);d.setUint32(size+12,size,true);return buffer;
}
test('Word central-directory preflight recognizes document entry',()=>assert.ok(validateDocx(archive())));
test('non-Word ZIP and encrypted Word ZIP are rejected',()=>{assert.throws(()=>validateDocx(archive('other.xml')));assert.throws(()=>validateDocx(archive('word/document.xml',100,1)));});
test('oversized expanded ZIP entry rejected',()=>assert.throws(()=>validateDocx(archive('word/document.xml',17*1024*1024))));
test('invalid ZIP cannot enter converter',()=>assert.throws(()=>validateDocx(new ArrayBuffer(30))));
