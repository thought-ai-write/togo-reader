import {inspectEpub,readEpubEntry,resolveEpubHref} from '../public/epub-archive.mjs';
import {htmlBlocks} from './import-libraries.mjs';
const textDecoder=new TextDecoder('utf-8',{fatal:true});
const children=(node,name)=>Array.from(node?.children||[]).filter(n=>n.localName===name);
function xml(text){
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('DTD and entities are unsupported in EPUB XML.');
 const doc=new DOMParser().parseFromString(text,'application/xml');
 if(doc.getElementsByTagName('parsererror').length)throw Error('Invalid EPUB XML.');
 return doc;
}
const all=(doc,name)=>Array.from(doc?.getElementsByTagNameNS('*',name)||[]);
function asData(bytes,mime){
 let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return 'data:'+mime+';base64,'+btoa(s);
}
export async function epubBook(buffer){
 const entries=inspectEpub(buffer);
 // Obfuscated embedded fonts are deliberately not loaded. Other encryption
 // (including DRM) is rejected instead of producing an incomplete book.
 if(entries.has('META-INF/encryption.xml'))throw Error('Encrypted or font-obfuscated EPUB files are not supported in this release.');
 const read=async path=>textDecoder.decode(await readEpubEntry(buffer,entries.get(path)));
 const container=xml(await read('META-INF/container.xml'));
 const root=all(container,'rootfile').find(n=>n.getAttribute('media-type')==='application/oebps-package+xml')||all(container,'rootfile')[0];
 const opf=root?.getAttribute('full-path');
 if(!opf||!entries.has(opf))throw Error('EPUB package is missing.');
 const doc=xml(await read(opf)),packageNode=doc.documentElement;
 if(packageNode.localName!=='package'||!/^[23](?:\.|$)/.test(packageNode.getAttribute('version')||''))throw Error('Unsupported EPUB package version.');
 const metadata=children(packageNode,'metadata')[0],manifest=children(packageNode,'manifest')[0],spine=children(packageNode,'spine')[0];
 if(!manifest||!spine)throw Error('EPUB manifest or spine is missing.');
 if(all(metadata,'meta').some(n=>n.getAttribute('property')==='rendition:layout'&&n.textContent.trim()==='pre-paginated'))throw Error('Fixed-layout EPUB is not yet supported. Use a reflowable edition.');
 const title=all(metadata,'title')[0]?.textContent.trim()||'Untitled ebook',author=all(metadata,'creator').map(n=>n.textContent.trim()).filter(Boolean).join(', ');
 const resources=new Map(),byPath=new Map();
 for(const node of children(manifest,'item')){
  const id=node.getAttribute('id'),href=resolveEpubHref(opf,node.getAttribute('href'));
  if(!id||resources.has(id))throw Error('Invalid EPUB manifest ID.');
  if(!href||!entries.has(href.path))continue;
  const item={path:href.path,mime:node.getAttribute('media-type'),properties:node.getAttribute('properties')||''};resources.set(id,item);byPath.set(item.path,item);
 }
 const reading=children(spine,'itemref');
 if(!reading.length||reading.length>500)throw Error('EPUB must contain 1–500 spine entries.');
 const blocks=[],chapters=[],warnings=[],images=new Map(),seen=new Set();let outputSize=0,imageSize=0,nodeCount=0;
 const append=block=>{block.id='import-block-'+blocks.length;outputSize+=JSON.stringify(block).length;if(blocks.length>=25000||outputSize>16*1024*1024)throw Error('EPUB extracted content exceeds reading limits.');blocks.push(block);};
 for(const itemref of reading){
  const item=resources.get(itemref.getAttribute('idref'));
  if(!item||!['application/xhtml+xml','text/html'].includes(item.mime))throw Error('EPUB spine contains an unsupported or missing chapter.');
  if((itemref.getAttribute('properties')||'').includes('rendition:layout-pre-paginated'))throw Error('Fixed-layout EPUB chapter is not supported.');
  if(seen.has(item.path))continue;seen.add(item.path);
  const chapter=xml(await read(item.path)),body=all(chapter,'body')[0];
  if(!body)throw Error('EPUB chapter has no body.');
  // XML DOM is detached. Strip resource-bearing and executable elements before
  // serialization into the HTML sanitizer. Do not load publication CSS or fonts.
  const nodes=body.querySelectorAll('*');nodeCount+=nodes.length;
  if(nodes.length>30000||nodeCount>150000)throw Error('EPUB markup exceeds safe import limits.');
  for(const node of nodes){
   const name=node.localName.toLowerCase();
   if(['script','style','iframe','object','embed','svg','math','audio','video','source','link','base','form','input','button'].includes(name)){
    if(name==='svg'||name==='math'||name==='audio'||name==='video'){const p=chapter.createElementNS(body.namespaceURI,'span');p.textContent='['+name+' content not supported]';node.replaceWith(p);warnings.push(name+' omitted');}
    else node.remove();continue;
   }
   const imgHref=name==='img'?node.getAttribute('src'):null;
   for(const attr of [...node.attributes])if(!['alt','title','colspan','rowspan','start','value'].includes(attr.localName)||attr.namespaceURI)node.removeAttributeNode(attr);
   if(name==='img'){
    const target=resolveEpubHref(item.path,imgHref),resource=target&&byPath.get(target.path);
    let src='';
    if(resource&&['image/png','image/jpeg','image/gif','image/webp'].includes(resource.mime)){
     if(images.has(resource.path))src=images.get(resource.path);
     else{const entry=entries.get(resource.path);if(entry.length<=1024*1024&&imageSize+entry.length<=8*1024*1024){const bytes=await readEpubEntry(buffer,entry);src=asData(bytes,resource.mime);imageSize+=bytes.length;}images.set(resource.path,src);}
    }
    if(src)node.setAttribute('src',src);
    else{const replacement=chapter.createElementNS(body.namespaceURI,'span');replacement.textContent='[Image: '+(node.getAttribute('alt')||'unavailable')+']';node.replaceWith(replacement);warnings.push('Image omitted');}
   }
  }
  const content=htmlBlocks(new XMLSerializer().serializeToString(body));
  if(!content.length){warnings.push('Empty chapter: '+item.path);continue;}
  const heading=content.find(b=>b.type==='heading');
  const label=heading?.text?.trim()||all(chapter,'title')[0]?.textContent.trim()||'Section '+(chapters.length+1);
  // Use the first actual block as the navigation target, not a duplicate heading.
  const first='import-block-'+blocks.length;
  chapters.push({id:first,title:label.slice(0,240),level:1});
  for(const block of content)append(block);
 }
 if(!blocks.length)throw Error('No readable EPUB content.');
 return {title:title.slice(0,240),author:author.slice(0,160),blocks,chapters,warnings:[...new Set(warnings)]};
}
