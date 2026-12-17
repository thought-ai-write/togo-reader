// Evaluate independently published PDF excerpts against human-reviewed references.
// No remote fetch, automatic transcription, or redistribution of source PDFs.
import {readFile,writeFile,realpath,stat} from 'node:fs/promises';
import {resolve,dirname,relative,isAbsolute,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {buildProsePage} from '../public/document-engine.mjs';
import {scoreText} from '../public/document-quality.mjs';
const manifestPath=resolve(process.argv[2]||'benchmarks/published/manifest.json');
const root=await realpath(dirname(manifestPath));
const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
if(!Array.isArray(manifest)||!manifest.length||manifest.length>100)throw new Error('Provide 1–100 labelled published document entries.');
async function localFile(name,limit){
  if(typeof name!=='string'||!name||isAbsolute(name))throw Error('Use relative file names inside the corpus directory.');
  const path=await realpath(resolve(root,name)),rel=relative(root,path);
  if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('Corpus file escapes its directory.');
  const info=await stat(path);if(!info.isFile()||info.size>limit)throw Error('Corpus file size limit exceeded.');
  return readFile(path);
}
const results=[];
for(const entry of manifest){
  const {id,title,sourceUrl,license,file,sha256,pages}=entry;
  if(!id||!title||!/^https:\/\//.test(sourceUrl||'')||!license||!Array.isArray(pages)||!pages.length||pages.length>20)throw Error('Each entry needs source, license, checksum and 1–20 labelled pages.');
  const bytes=await localFile(file,80*1024*1024);
  if(createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('Digest mismatch: '+id);
  const task=getDocument({data:new Uint8Array(bytes),useSystemFonts:true,isEvalSupported:false,verbosity:0});
  try{
    const doc=await task.promise;
    for(const label of pages){
      const row={id,title,page:label.page,expected:label.expected,pass:false};
      try{
        if(!Number.isInteger(label.page)||label.page<1||label.page>doc.numPages)throw Error('Invalid source page');
        const page=await doc.getPage(label.page),view=page.getViewport({scale:1}),content=await page.getTextContent({includeMarkedContent:false});
        const result=buildProsePage(content,view.width,view.height);
        row.status=result.status;row.reason=result.reason||'';
        if(label.expected==='prose'){
          if(!label.reference||label.referenceReviewed!==true)throw Error('Human-reviewed reference required');
          const reference=(await localFile(label.reference,64*1024)).toString('utf8');
          if(!reference.trim())throw Error('Empty reference');
          const actual=result.blocks?.map(b=>b.text).join(' ')||'';
          row.metrics=scoreText(reference,actual);
          row.pass=result.status==='prose'&&row.metrics.characterAccuracy>=.999&&row.metrics.wordAccuracy>=.995;
        }else if(label.expected==='source-or-legacy')row.pass=['source','legacy'].includes(result.status);
        else if(label.expected==='visual-review'){row.pass=null;row.note='Manual source-to-reader figure/caption inventory required; not scored.';}
        else throw Error('Unknown expected behavior');
      }catch(error){row.error=String(error);}
      results.push(row);
    }
  }finally{await task.destroy();}
}
const report={scope:'Human-labelled published PDF excerpts; visual review is unscored',documents:manifest.length,scored:results.filter(r=>r.pass!==null).length,passed:results.filter(r=>r.pass===true).length,manualReview:results.filter(r=>r.pass===null).length,results};
await writeFile(resolve(root,'published-report.json'),JSON.stringify(report,null,2)+'\n');
console.table(results.map(r=>({id:r.id,page:r.page,status:r.status,pass:r.pass,wordAccuracy:r.metrics?.wordAccuracy,error:r.error})));
console.log(JSON.stringify({documents:report.documents,scored:report.scored,passed:report.passed,manualReview:report.manualReview}));
if(results.some(r=>r.pass===false)||!report.scored)process.exitCode=1;
