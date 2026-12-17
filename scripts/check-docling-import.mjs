// Exercise the production adapter on actual converter outputs, not only mock JSON.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {convertDocling} from '../public/docling-import.mjs';
const root=resolve(process.argv[2]||'benchmarks/generated');
const report=JSON.parse(await readFile(resolve(root,'docling/trial-report.json'),'utf8'));
if(!Array.isArray(report)||!report.length)throw Error('No converter outputs.');
for(const row of report){
 if(row.exit!==0||!row.json||!/^[a-z]+(?:-[a-z]+)*-\d+$/.test(row.id))throw Error('Missing successful output for '+row.id);
 const doc=JSON.parse(await readFile(resolve(root,'docling',row.id+'.json'),'utf8'));
 const converted=convertDocling(doc);
 if(!converted.blocks.length)throw Error('Empty import for '+row.id);
 console.log(JSON.stringify({id:row.id,blocks:converted.blocks.length,warnings:converted.warnings.length,types:[...new Set(converted.blocks.map(b=>b.type))]}));
}
