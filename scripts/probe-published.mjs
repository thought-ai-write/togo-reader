// Exploratory evidence only. Does not modify or replace the human-labelled release gate.
import {readFile,writeFile,realpath,stat} from 'node:fs/promises';
import {resolve,dirname,relative,isAbsolute,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {getDocument,OPS,version} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {buildProsePage,inspectPageVisuals,planIllustratedPage} from '../public/document-engine.mjs';
import {scoreText} from '../public/document-quality.mjs';

const manifestPath=resolve(process.argv[2]||'benchmarks/published/seed-manifest.json');
const root=await realpath(dirname(manifestPath));
const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
if(!Array.isArray(manifest)||!manifest.length||manifest.length>100)throw Error('Provide 1–100 entries.');
async function localFile(name,limit){
  if(typeof name!=='string'||!name||isAbsolute(name))throw Error('Relative corpus path required');
  const path=await realpath(resolve(root,name)), rel=relative(root,path);
  if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('Corpus path escapes directory');
  const info=await stat(path);
  if(!info.isFile()||info.size>limit)throw Error('Corpus file exceeds size limit');
  return readFile(path);
}
const norm=s=>String(s).normalize('NFC').replace(/\s+/gu,' ').trim();
function boundaries(blocks){
  let offset=0;return blocks.slice(0,-1).map(b=>(offset+=norm(b).split(' ').length));
}
function paragraphF1(reference,actual){
  if(norm(reference.join(' '))!==norm(actual.join(' ')))return null;
  const expected=new Set(boundaries(reference)), predicted=new Set(boundaries(actual));
  if(!expected.size&&!predicted.size)return 1;
  const tp=[...predicted].filter(x=>expected.has(x)).length;
  return 2*tp/(expected.size+predicted.size);
}
const rows=[],seen=new Set();
for(const e of manifest){
  if(!e.id||seen.has(e.id)||!e.title||!e.category||!e.license||![e.sourceUrl,e.downloadUrl,e.rightsUrl].every(u=>/^https:\/\//.test(u||''))||!/^([a-f0-9]{64})$/.test(e.sha256)||!Array.isArray(e.pages)||!e.pages.length||e.pages.length>20)throw Error('Invalid provenance: '+e.id);
  seen.add(e.id);
  const bytes=await localFile(e.file,80*1024*1024);
  if(bytes.length!==e.bytes||createHash('sha256').update(bytes).digest('hex')!==e.sha256)throw Error('Source bytes changed: '+e.id);
  const task=getDocument({data:new Uint8Array(bytes),useSystemFonts:true,isEvalSupported:false,verbosity:0});
  try{
    const doc=await task.promise;
    if(doc.numPages!==e.pageCount)throw Error('Page count changed: '+e.id);
    for(const label of e.pages){
      if(!Number.isInteger(label.page)||label.page<1||label.page>doc.numPages||!['prose','source','complex'].includes(label.expected))throw Error('Invalid page label: '+e.id);
      const row={id:e.id,category:e.category,page:label.page,expected:label.expected,review:label.review,inventory:label.inventory,metrics:null,paragraphF1:null};
      try{
        const page=await doc.getPage(label.page),v=page.getViewport({scale:1});
        const content=await page.getTextContent({includeMarkedContent:false});
        const result=buildProsePage(content,v.width,v.height);
        row.status=result.status;row.reason=result.reason||'';
        row.textItems=content.items.filter(x=>x.str?.trim()).length;
        const list=await page.getOperatorList(), ops=list.fnArray;
        row.imageOperators=ops.filter(x=>[OPS.paintImageXObject,OPS.paintInlineImageXObject,OPS.paintImageMaskXObject].includes(x)).length;
        row.pathOperators=ops.filter(x=>x===OPS.constructPath).length;
        const blocks=result.blocks?.map(b=>b.text)||[];
        row.blocks=blocks.length;
        const visual=inspectPageVisuals(list,OPS,v,result.marginNote);
        const plan=planIllustratedPage(blocks,result.blocks?.map(b=>b.kind),result.blocks?.map(b=>b.source),visual.regions,v.height);
        row.paintedVectors=visual.vectorPaints;
        row.decorativeMarginShapes=visual.decorationCount||0;
        row.detectedRegions=visual.regions.length;
        row.artworkFallback=visual.unsupportedArtwork||plan.sourceRequired||(visual.vectorPaints>=35&&!visual.regions.length);
        row.sharedEngineRoute=result.status==='prose'&&!row.artworkFallback?'reflow-candidate':'original-fallback';
        row.marginNotes=result.marginNote?1:0;
        // This is shared engine evidence, not a browser/legacy-layout verdict.
        if(label.expected==='prose')row.observation=result.status==='prose'?'prose-candidate':'unexpected-text-engine-fallback';
        else if(label.expected==='source')row.observation=result.status==='prose'?'requires-artwork-routing-check':'text-engine-fallback';
        else row.observation='requires-layout-and-artwork-review';
        if(label.reference){
          if(label.referenceReviewed!==false||label.review!=='model-visual')throw Error('Probe accepts explicitly provisional references only; human-reviewed references belong in the release benchmark');
          const reference=(await localFile(label.reference,64*1024)).toString('utf8').trim();
          if(!reference)throw Error('Empty provisional reference');
          row.referenceScope='Model-transcribed from rendered source; not human verified; running headers included';
          if(blocks.length){
            row.metrics=scoreText(reference,blocks.join(' '));
            row.paragraphF1=paragraphF1(reference.split(/\n\s*\n/),blocks);
            row.paragraphExact=JSON.stringify(reference.split(/\n\s*\n/).map(norm))===JSON.stringify(blocks.map(norm));
          }
        }
      }catch(error){row.error=String(error);}
      rows.push(row);
    }
  }finally{await task.destroy();}
}
const report={scope:'Exploratory published PDF text and artwork-engine probe; no human-approved ground truth or rendered reader fidelity verdict',pdfjsVersion:version,documents:manifest.length,pages:rows.length,provisionalScored:rows.filter(r=>r.metrics).length,humanReviewed:0,results:rows};
await writeFile(resolve(root,'probe-report.json'),JSON.stringify(report,null,2)+'\n');
console.table(rows.map(r=>({id:r.id,page:r.page,expected:r.expected,status:r.status,observation:r.observation,images:r.imageOperators,paths:r.pathOperators,painted:r.paintedVectors,route:r.sharedEngineRoute,notes:r.marginNotes,blocks:r.blocks,charAccuracy:r.metrics?.characterAccuracy,wordAccuracy:r.metrics?.wordAccuracy,paragraphF1:r.paragraphF1,error:r.error})));
console.log(JSON.stringify({documents:report.documents,pages:report.pages,provisionalScored:report.provisionalScored,humanReviewed:0}));
if(rows.some(r=>r.error))process.exitCode=1;
