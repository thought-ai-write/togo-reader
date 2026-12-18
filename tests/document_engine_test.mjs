import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProsePage, joinWrappedLine, canJoinSourceBlocks, planIllustratedPage, clusterVectorRegions, inspectPageVisuals, usableCachedPdfPage} from '../public/document-engine.mjs';
const item=(str,x,y,width=100,size=10)=>({str,width,transform:[size,0,0,size,x,y],dir:'ltr'});
const page=(...items)=>buildProsePage({items});
test('explicit whitespace is not lost at PDF text item boundaries',()=>assert.equal(page(item('The ',50,700,20),item('book',70,700,20)).blocks[0].text,'The book'));
test('soft hyphens are removed only at wrapped boundaries',()=>assert.equal(joinWrappedLine('develop\u00ad','ment'),'development'));
test('meaningful hyphens are not deleted',()=>assert.equal(joinWrappedLine('well-','known'),'well-known'));
test('natural wrapping does not create a paragraph',()=>assert.equal(page(item('The history of trade',50,700,180),item('continues here.',50,687,150)).blocks[0].text,'The history of trade continues here.'));
test('indented paragraph begins a new logical block',()=>assert.equal(page(item('A long first paragraph.',50,700,230),item('Its conclusion.',50,687,210),item('A new paragraph begins.',66,674,200),item('More text here.',50,661,190)).blocks.length,2));
test('headings retain their role',()=>assert.equal(page(item('Chapter One',50,730,120,16),item('The first line.',50,700,100),item('The second line.',50,687,100)).blocks[0].kind,'heading'));
test('invalid character encoding falls back to the original',()=>assert.equal(page(item('\ufffd\ufffd\ufffd\ufffd bad',50,700)).status,'source'));
test('image-only pages fall back instead of appearing empty',()=>assert.equal(page().status,'source'));
test('source-page boundaries inside sentences can join',()=>assert.ok(canJoinSourceBlocks({layout:'prose',paragraphs:['The development of modern']},{layout:'prose',paragraphs:['civilizations was gradual.']})));
test('complete sentences are not stitched on weak evidence',()=>assert.ok(!canJoinSourceBlocks({layout:'prose',paragraphs:['The sentence is complete.']},{layout:'prose',paragraphs:['another line begins.']})));
test('original item indices survive reconstruction',()=>assert.deepEqual(page(item('Hello ',50,700,30),item('world',80,700,30)).blocks[0].source.itemIndices,[0,1]));
test('two columns are not silently read as one sentence',()=>assert.equal(page(...Array.from({length:5},(_,i)=>[item('Left column text.',45,700-i*15,180),item('Right column text.',340,700-i*15,180)]).flat()).status,'legacy'));
test('graphic boundaries are not joined',()=>assert.ok(!canJoinSourceBlocks({layout:'prose',paragraphs:['The development of modern'],visuals:[{}]},{layout:'prose',paragraphs:['civilizations was gradual.']})));
test('source pages with empty headers still join correctly',()=>assert.ok(canJoinSourceBlocks({layout:'prose',paragraphs:['The development of modern','']},{layout:'prose',paragraphs:['','civilizations was gradual.']})));
test('RTL pages defer to original layout rather than applying LTR rules',()=>assert.equal(page({...item('مرحبا',50,700),dir:'rtl'}).status,'legacy'));

test('skipped PDF items do not renumber source anchors',()=>assert.deepEqual(page({type:'beginMarkedContent'},item('Hello ',50,700,30),{type:'endMarkedContent'},item('world',80,700,30)).blocks[0].source.itemIndices,[1,3]));

test('explicit figure captions form separate blocks',()=>{
  const result=page(item('Body paragraph.',50,700,150),item('Figure 1: A map of trade',50,400,180,9),item('Next paragraph.',50,350,150));
  assert.equal(result.blocks[1].kind,'caption');
});
const rect=(top,bottom,left=50,right=400,fontSize=10)=>({top,bottom,left,right,fontSize});
test('figure and adjacent caption are planned between prose blocks',()=>{
  const result=planIllustratedPage(['Introduction.','Figure 1: Trade routes','Next paragraph.'],['paragraph','caption','paragraph'],[rect(720,700),rect(478,478,100,320),rect(425,410)],[{x:90,y:110,w:350,h:180}],792);
  assert.equal(result.sourceRequired,false);
  assert.equal(result.figures[0].captionIndex,1);
  assert.equal(result.figures[0].beforeIndex,1);
});
test('overlapping text and artwork require original page',()=>{
  const result=planIllustratedPage(['Labels inside a map'],['paragraph'],[rect(600,550,100,400)],[{x:90,y:170,w:350,h:150}],792);
  assert.ok(result.sourceRequired);
});
test('distant captions are not falsely attached',()=>{
  const result=planIllustratedPage(['Figure 1: elsewhere'],['caption'],[rect(200,200)],[{x:90,y:110,w:350,h:180}],792);
  assert.equal(result.figures[0].captionIndex,null);
});
test('vector paths group into a meaningful region',()=>{
  const result=clusterVectorRegions(Array.from({length:6},(_,i)=>({x:80+i*25,y:150,w:30,h:90})),612,792);
  assert.equal(result.regions.length,1);
  assert.equal(result.regions[0].kind,'vector');
});
test('page backgrounds do not become figures',()=>assert.equal(clusterVectorRegions([{x:0,y:0,w:612,h:792}],612,792).regions.length,0));
test('unbounded vector complexity is marked uncertain',()=>assert.ok(clusterVectorRegions(Array.from({length:601},()=>({x:20,y:20,w:10,h:10})),612,792).uncertain));

test('PDF.js whitespace items spanning the gutter do not hide two columns',()=>{
  const rows=Array.from({length:6},(_,i)=>[item('Left column text.',45,720-i*18,145,12),item(' ',190,720-i*18,145,12),item('Right column text.',335,720-i*18,145,12)]).flat();
  assert.equal(page(...rows).status,'legacy');
});
test('one large space does not classify an ordinary page as two columns',()=>{
  const result=page(item('Opening words',45,720,90,12),item(' ',135,720,200,12),item('continued.',335,720,70,12),item('The next line is ordinary prose.',45,702,220,12));
  assert.equal(result.status,'prose');
});

test('short map labels within a large figure require original-page fallback',()=>{
  const result=planIllustratedPage(['Town A'],['paragraph'],[rect(600,600,150,190)],[{x:80,y:110,w:450,h:400}],792);
  assert.equal(result.sourceRequired,true);
});
test('a caption between two nearby figures remains unassigned when ambiguous',()=>{
  const result=planIllustratedPage(['Figure 1: comparison'],['caption'],[rect(502,502,110,310)],[{x:90,y:80,w:300,h:190},{x:90,y:310,w:300,h:150}],792);
  assert.equal(result.sourceRequired,false);
  assert.equal(result.figures.every(x=>x.captionIndex===null),true);
});

// Published Federal Reserve speech, PDF page 22: a dashed running folio
// must not join its trailing dash to the next body word.
test('margin folio is isolated from the following paragraph',()=>{
  const r=page(item('- 21 -',290,750,32),item('before understanding the question',72,730,220),item('the rest of the sentence',72,710,200),item('another line of prose.',72,690,190));
  assert.deepEqual(r.blocks.map(b=>b.text),['- 21 -','before understanding the question the rest of the sentence another line of prose.']);
});
test('numeric footer is isolated without discarding source text',()=>{
  const r=page(item('The paragraph continues',72,100,190),item('to the end of the page',72,87,185),item('42',290,74,12));
  assert.deepEqual(r.blocks.map(b=>b.text),['The paragraph continues to the end of the page','42']);
  assert.deepEqual(r.blocks[1].source.itemIndices,[2]);
});


const noteItem=(x=18)=>({str:'This publication is available free of charge from the publisher at https://example.org',width:350,height:9,transform:[0,-9,9,0,x,565],dir:'ltr'});
const bodyItems=Array.from({length:9},(_,i)=>item('Line '+i+' of ordinary horizontal prose.',72,720-i*16,220,12));
test('a single detached vertical margin note is retained with its original item index',()=>{
  const result=page(...bodyItems,noteItem());
  assert.equal(result.status,'prose');assert.equal(result.blocks.at(-1).kind,'margin-note');
  assert.equal(result.blocks.at(-1).text,noteItem().str);
  assert.deepEqual(result.blocks.at(-1).source.itemIndices,[9]);
  assert.equal(result.marginNote.side,'left');
});
test('rotated labels in the body, ambiguous multiple notes and vertical scripts remain source-deferred',()=>{
  assert.equal(page(...bodyItems,noteItem(200)).status,'legacy');
  assert.equal(page(...bodyItems,noteItem(),noteItem(30)).status,'legacy');
  assert.equal(page(...bodyItems,{...noteItem(),dir:'ttb'}).status,'legacy');
});
test('an isolated margin note is never joined to adjacent page prose',()=>{
  assert.equal(canJoinSourceBlocks({layout:'prose',paragraphs:[noteItem().str],paragraphKinds:['margin-note']},{layout:'prose',paragraphs:['another body paragraph begins.']}),false);
});
const ops={constructPath:1,endPath:2,fill:3,stroke:4,eoFill:5,save:6,restore:7,transform:8,beginMarkedContentProps:9,endMarkedContent:10,setFillRGBColor:11,setStrokeRGBColor:12,setLineWidth:13,paintImageXObject:14,shadingFill:15};
const viewport={width:612,height:792,convertToViewportPoint:(x,y)=>[x,792-y]};
const inspect=(instructions,note=null)=>inspectPageVisuals({fnArray:instructions.map(x=>x[0]),argsArray:instructions.map(x=>x[1]||[])},ops,viewport,note);
const rectangle=(x,y,w,h)=>[[0,x,y,1,x+w,y,1,x+w,y+h,1,x,y+h,4]];
test('158 non-painting clip paths do not trigger visual fallback',()=>{
  const result=inspect(Array.from({length:158},()=>[ops.constructPath,[ops.endPath,rectangle(0,0,612,792),[0,0,612,792]]]));
  assert.equal(result.vectorPaints,0);assert.equal(result.unsupportedArtwork,false);assert.deepEqual(result.regions,[]);
});
test('an unbounded or unknown actual paint instruction forces original fallback',()=>{
  assert.ok(inspect([[ops.constructPath,[ops.stroke,[],null]]]).unsupportedArtwork);
  assert.ok(inspect([[ops.constructPath,[999,[],[0,0,10,20]]]]).unsupportedArtwork);
  assert.ok(inspect([[ops.shadingFill]]).unsupportedArtwork);
});
test('detached note decoration is ignored only on an otherwise art-free page',()=>{
  const note=page(...bodyItems,noteItem()).marginNote;
  const instructions=[[ops.setFillRGBColor,['#ffffff']],[ops.beginMarkedContentProps,['Artifact']],[ops.constructPath,[ops.fill,rectangle(0,170,34,430),[0,170,34,600]]],[ops.endMarkedContent],[ops.setStrokeRGBColor,['#d9d9d9']],[ops.setLineWidth,[.75]],[ops.constructPath,[ops.stroke,[[0,36,70,1,36,720]],[36,70,36,720]]]];
  const plain=inspect(instructions,note);
  assert.equal(plain.vectorPaints,0);assert.equal(plain.decorationCount,2);assert.equal(plain.unsupportedArtwork,false);
  const noNote=inspect(instructions);assert.equal(noNote.decorationCount,0);assert.ok(noNote.unsupportedArtwork);
  const actualArt=inspect([...instructions,[ops.setFillRGBColor,['#000000']],[ops.constructPath,[ops.fill,rectangle(100,100,150,200),[100,100,250,300]]]],note);
  assert.equal(actualArt.decorationCount,0);assert.ok(actualArt.unsupportedArtwork);
});
test('painted chart paths remain visible artwork even among clip paths',()=>{
  const result=inspect([...Array.from({length:50},()=>[ops.constructPath,[ops.endPath,[],[0,0,612,792]]]),...Array.from({length:6},(_,i)=>[ops.constructPath,[ops.fill,[],[80+i*25,300,110+i*25,390]]])]);
  assert.equal(result.vectorPaints,6);assert.equal(result.regions.length,1);
});
test('cache upgrade regenerates only obsolete unanchored non-OCR extraction',()=>{
  const plain={page:1,paragraphs:['old text']};
  assert.equal(usableCachedPdfPage(plain,9,new Set()),false);
  assert.equal(usableCachedPdfPage(plain,10,new Set()),true);
  assert.equal(usableCachedPdfPage(plain,9,new Set([1])),true);
  assert.equal(usableCachedPdfPage({...plain,ocr:true},9,new Set()),true);
  assert.equal(usableCachedPdfPage({...plain,pending:true},10,new Set([1])),false);
});
