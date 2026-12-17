// Original, deterministic PDF fixtures; no third-party documents or network.
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const escapePdf=s=>s.replace(/[\\()]/g,'\\$&');
const line=(text,x,y,size=12,font='F1')=>'BT /'+font+' '+size+' Tf 1 0 0 1 '+x+' '+y+' Tm ('+escapePdf(text)+') Tj ET\n';
const image='q 240 0 0 140 80 425 cm /Im1 Do Q\n';
const stream=(bytes,dict='')=>Buffer.concat([Buffer.from('<< /Length '+bytes.length+' '+dict+' >>\nstream\n'),bytes,Buffer.from('\nendstream')]);
function pdf(content,withImage=false,withStyles=false){
  if(withImage&&withStyles)throw new Error('Use separate image and style fixtures.');
  const pixels=Buffer.alloc(64*40);for(let y=0;y<40;y++)for(let x=0;x<64;x++)pixels[y*64+x]=((x>>3)+(y>>3))%2?220:50;
  const objects=[null,Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R '+(withStyles?'/F2 6 0 R /F3 7 0 R ':'')+'>> '+(withImage?'/XObject << /Im1 6 0 R >>':'')+' >> /Contents 5 0 R >>'),Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),stream(Buffer.from(content))];
  if(withImage)objects.push(stream(pixels,'/Type /XObject /Subtype /Image /Width 64 /Height 40 /ColorSpace /DeviceGray /BitsPerComponent 8'));
  if(withStyles)for(const name of ['Helvetica-Bold','Helvetica-Oblique'])objects.push(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /'+name+' /Encoding /WinAnsiEncoding >>'));
  const chunks=[Buffer.from('%PDF-1.4\n')],offsets=[0];let offset=chunks[0].length;
  for(let i=1;i<objects.length;i++){offsets.push(offset);const part=Buffer.concat([Buffer.from(i+' 0 obj\n'),objects[i],Buffer.from('\nendobj\n')]);chunks.push(part);offset+=part.length;}
  const xref='xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF\n';
  return Buffer.concat([...chunks,Buffer.from(xref)]);
}
function multiPagePdf(contents){
  const objects=[null,Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),null,Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')];
  const ids=[];
  for(const content of contents){
    const page=objects.length;ids.push(page+' 0 R');
    objects.push(Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(page+1)+' 0 R >>'),stream(Buffer.from(content)));
  }
  objects[2]=Buffer.from('<< /Type /Pages /Kids ['+ids.join(' ')+'] /Count '+ids.length+' >>');
  const chunks=[Buffer.from('%PDF-1.4\n')],offsets=[0];let offset=chunks[0].length;
  for(let i=1;i<objects.length;i++){offsets.push(offset);const part=Buffer.concat([Buffer.from(i+' 0 obj\n'),objects[i],Buffer.from('\nendobj\n')]);chunks.push(part);offset+=part.length;}
  return Buffer.concat([...chunks,Buffer.from('xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF\n')]);
}
export async function generateFixtures(directory){
  await mkdir(directory,{recursive:true});
  const manifest=[];
  async function add(id,category,content,expect,withImage=false){
    const bytes=pdf(content,withImage),file=id+'.pdf';await writeFile(join(directory,file),bytes);
    manifest.push({id,category,file,license:'Original generated test fixture; CC0-1.0',sha256:createHash('sha256').update(bytes).digest('hex'),page:1,...expect});
  }
  const topics=['trade','history','science','economics','literature'];
  for(let i=0;i<5;i++){
    const a='The study of '+topics[i]+' reveals important patterns.',b='Careful readers examine the evidence before drawing conclusions.';
    await add('prose-'+i,'prose',line('The study of '+topics[i]+' reveals',60,720)+line('important patterns.',60,705)+line('Careful readers examine the evidence',60,670)+line('before drawing conclusions.',60,655),{reference:a+' '+b,paragraphs:[a,b],expected:'prose'});
    const caption='Figure '+(i+1)+': Original illustration';
    await add('illustrated-'+i,'illustrated',line(a,60,720)+image+line(caption,80,405,10)+line(b,60,350),{reference:a+' '+caption+' '+b,expected:'inspect-artwork',imageOperators:1},true);
    let art='0.3 0.5 0.7 rg\n';for(let j=0;j<10;j++)art+=(80+j*30)+' 390 15 '+(40+j*9+i*3)+' re f\n';
    await add('chart-'+i,'chart',line('Chart '+(i+1)+': Example values',60,720)+art+line('Values rise across the series.',60,350),{expected:'inspect-artwork',minimumPaths:10});
    let columns='';for(let j=0;j<6;j++)columns+=line('Left column '+j+' example text.',45,720-j*18)+line('Right column '+j+' example text.',335,720-j*18);
    await add('columns-'+i,'technical',columns,{expected:'source-or-legacy'});
    await add('image-only-'+i,'scan-like',image,{expected:'source-or-legacy',imageOperators:1},true);
    const broken=i<3?'T h i s i s a b r o k e n p a g e':'||||||||||||||||||||||||';
    await add('encoding-'+i,'corrupt-text-like',line(broken,60,720),{expected:'source-or-legacy'});
  }
  // Extra navigation fixture is intentionally outside the 30-document scoring manifest.
  const navigation=Array.from({length:44},(_,i)=>line('Reading line '+(i+1)+' contains a complete sentence for navigation.',48,742-i*15,12)).join('');
  await writeFile(join(directory,'navigation-long.pdf'),pdf(navigation));
  const styled=line('A regular sentence.',50,720)+line('A bold sentence.',50,705,12,'F2')+line('An italic sentence.',50,690,12,'F3');
  await writeFile(join(directory,'styled-prose.pdf'),pdf(styled,false,true));
  await writeFile(join(directory,'book-window.pdf'),multiPagePdf(Array.from({length:7},(_,i)=>line('Source page '+(i+1)+' contains a distinct sentence.',60,720))));
  await writeFile(join(directory,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');return manifest;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const manifest=await generateFixtures(process.argv[2]||'benchmarks/generated');console.log('Generated '+manifest.length+' PDF fixtures.');}
