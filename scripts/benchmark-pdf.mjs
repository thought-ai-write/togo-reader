import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {getDocument,OPS} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {buildProsePage} from '../public/document-engine.mjs';
import {scoreText} from '../public/document-quality.mjs';
import {generateFixtures} from './generate-pdf-fixtures.mjs';
const directory=process.argv[2]||'benchmarks/generated';
const manifest=await generateFixtures(directory),results=[];
for(const entry of manifest){
  const bytes=await readFile(join(directory,entry.file));
  if(createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('Fixture digest mismatch');
  const task=getDocument({data:new Uint8Array(bytes),useSystemFonts:true,isEvalSupported:false,verbosity:0});
  try{
    const doc=await task.promise,page=await doc.getPage(entry.page),viewport=page.getViewport({scale:1}),content=await page.getTextContent({includeMarkedContent:false});
    const extraction=buildProsePage(content,viewport.width,viewport.height);
    const actual=extraction.blocks?.map(b=>b.text).join(' ')||'';
    const ops=(await page.getOperatorList()).fnArray;
    const imageOps=ops.filter(x=>[OPS.paintImageXObject,OPS.paintInlineImageXObject].includes(x)).length;
    const pathOps=ops.filter(x=>x===OPS.constructPath).length;
    const metrics=entry.reference?scoreText(entry.reference,actual):null;
    const paragraphMatch=entry.paragraphs?JSON.stringify(extraction.blocks?.map(b=>b.text))===JSON.stringify(entry.paragraphs):null;
    let pass;
    if(entry.expected==='prose')pass=extraction.status==='prose'&&metrics.characterAccuracy>=.999&&metrics.wordAccuracy>=.995&&paragraphMatch;
    else if(entry.expected==='source-or-legacy')pass=['source','legacy'].includes(extraction.status);
    else pass=(entry.imageOperators?imageOps>=entry.imageOperators:pathOps>=entry.minimumPaths);
    results.push({id:entry.id,category:entry.category,status:extraction.status,reason:extraction.reason||'',metrics,paragraphMatch,imageOps,pathOps,pass,scope:entry.expected==='inspect-artwork'?'source operator detection only; not visual fidelity':'extraction'});
  }catch(e){results.push({id:entry.id,pass:false,error:String(e)});}
  finally{await task.destroy();}
}
const report={generatedAt:new Date().toISOString(),parser:'PDF.js',total:results.length,passed:results.filter(r=>r.pass).length,results};
await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2)+'\n');console.table(results.map(r=>({id:r.id,status:r.status,pass:r.pass,characterAccuracy:r.metrics?.characterAccuracy,wordAccuracy:r.metrics?.wordAccuracy,error:r.error})));
console.log(report.passed+'/'+report.total+' checks passed. Artwork checks do not measure actual figure placement.');
if(report.passed!==report.total)process.exitCode=1;
