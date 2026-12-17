// Import structured Docling JSON without trusting its HTML, URLs, or arbitrary references.
// This adapter preserves converter reading order; it does not claim the converter is correct.
export const MAX_CONVERTED_BYTES=16*1024*1024;
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const refPattern=/^#\/(texts|groups|pictures|tables|key_value_items|form_items)\/(0|[1-9]\d{0,5})$/;
function array(x){return Array.isArray(x)?x:[];}
function pageOf(node){return array(node?.prov).map(x=>x?.page_no).find(n=>Number.isInteger(n)&&n>0&&n<=10000)||null;}
function imageOf(node){
 const uri=node?.image?.uri;
 // No external URLs, SVG, HTML, file references, or dynamic resource requests.
 if(typeof uri==='string'&&uri.length<=2*1024*1024&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(uri))return uri;
 return '';
}
function tableMarkup(node){
 const data=node?.data,r=data?.num_rows,c=data?.num_cols,cells=data?.table_cells;
 if(!Number.isInteger(r)||!Number.isInteger(c)||r<1||c<1||r*c>10000||!Array.isArray(cells)||cells.length>10000)throw Error('Unsupported table dimensions.');
 const slots=Array.from({length:r},()=>Array(c).fill(null)),texts=[];
 for(const cell of cells){
  const a=cell?.start_row_offset_idx,b=cell?.end_row_offset_idx,x=cell?.start_col_offset_idx,y=cell?.end_col_offset_idx;
  if(![a,b,x,y].every(Number.isInteger)||a<0||x<0||b<=a||y<=x||b>r||y>c||typeof cell.text!=='string')throw Error('Invalid table geometry.');
  for(let i=a;i<b;i++)for(let j=x;j<y;j++){if(slots[i][j])throw Error('Overlapping table cells.');slots[i][j]={cell,start:i===a&&j===x,rs:b-a,cs:y-x};}
  texts.push(cell.text);
 }
 let html='<table><tbody>';
 for(let i=0;i<r;i++){html+='<tr>';for(let j=0;j<c;j++){
  const slot=slots[i][j];if(!slot){html+='<td></td>';continue;}if(!slot.start)continue;
  const tag=slot.cell.column_header||slot.cell.row_header?'th':'td';
  html+='<'+tag+' rowspan="'+slot.rs+'" colspan="'+slot.cs+'">'+escape(slot.cell.text)+'</'+tag+'>';
 }html+='</tr>';}
 return {html:html+'</tbody></table>',text:texts.join(' ')};
}
export function convertDocling(input){
 const wrapped=input?.format==='folio-docling-v1',doc=wrapped?input.document:input;
 if(doc?.schema_name!=='DoclingDocument'||typeof doc.version!=='string'||!/^1\.\d+\.\d+$/.test(doc.version)||!Array.isArray(doc.body?.children))throw Error('Choose a supported DoclingDocument JSON export.');
 const sourceSha=wrapped&&/^[a-f0-9]{64}$/.test(input.sourceSha256||'')?input.sourceSha256:'';
 const blocks=[],seen=new Set(),warnings=[],active=new Set();
 let operations=0,total=0;
 const add=(type,node,extra={})=>{
  if(blocks.length>=25000)throw Error('Converted document exceeds 25,000 blocks.');
  const text=typeof extra.text==='string'?extra.text:typeof node?.text==='string'?node.text:'';
  const block={id:'import-block-'+blocks.length,type,text,sourcePage:pageOf(node),...extra};
  total+=JSON.stringify(block).length;if(total>MAX_CONVERTED_BYTES)throw Error('Converted content exceeds the reading limit.');
  blocks.push(block);
 };
 const lookup=ref=>{
  const m=typeof ref==='string'&&ref.match(refPattern);
  if(!m||!Array.isArray(doc[m[1]])||!doc[m[1]][Number(m[2])])throw Error('Invalid converter document reference.');
  const n=doc[m[1]][Number(m[2])];if(n.self_ref&&n.self_ref!==ref)throw Error('Mismatched converter reference.');
  return n;
 };
 const note=(node,message)=>{warnings.push(message);add('conversion-note',node,{text:message});};
 // Captions often occur both in the body and in floating-item references. Consume
 // each caption once, in the place the converter associates it with the artwork.
 const ownedCaptions=new Set();
 for(const node of [...array(doc.pictures),...array(doc.tables)])for(const c of array(node?.captions))if(typeof c?.$ref==='string')ownedCaptions.add(c.$ref);
 function walk(ref,depth=0,caption=false){
  if(++operations>60000||depth>64)throw Error('Converter document nesting or item count exceeds limits.');
  if(active.has(ref))throw Error('Cyclic converter document reference.');
  if(seen.has(ref)||(!caption&&ownedCaptions.has(ref)))return;
  const node=lookup(ref);active.add(ref);seen.add(ref);
  const label=node.label||'';
  const captions=()=>{for(const c of array(node.captions))walk(c.$ref,depth+1,true);};
  if(ref.startsWith('#/groups/')){
   for(const c of array(node.children))walk(c.$ref,depth+1);
  }else if(ref.startsWith('#/pictures/')){
   const src=imageOf(node);
   if(src)add('image',node,{src,alt:'Source illustration'});
   else note(node,'Illustration not embedded. Consult the original PDF for its artwork and labels.');
   captions();
  }else if(ref.startsWith('#/tables/')){
   try{add('table',node,tableMarkup(node));}catch{note(node,'Table could not be safely reconstructed. Consult the original PDF.');}
   captions();
  }else if(ref.startsWith('#/texts/')){
   if(label==='page_header'||label==='page_footer'){
    add('source-note',node,{text:node.text||''});
   }else if(label==='title'||label==='section_header'){
    add('heading',node,{level:label==='title'?1:Math.min(6,Math.max(2,Number(node.level)||2))});
   }else if(label==='list_item'){
    const marker=typeof node.marker==='string'?node.marker:'';
    add('list-item',node,{text:(marker?marker+' ':'')+(node.text||'')});
   }else if(label==='caption')add('caption',node);
   else if(label==='footnote')add('footnote',node);
   else if(label==='formula'){
    const formula=typeof node.text==='string'&&node.text.trim()?node.text:typeof node.orig==='string'?node.orig:'';
    if(formula)add('formula',node,{text:formula});
    else note(node,'Formula not extracted. Consult the original PDF.');
   }else if(label==='code')add('pre',node);
   else if(typeof node.text==='string'&&node.text.trim())add('paragraph',node);
   else note(node,'Unrecognized or empty converted text item. Consult the original PDF.');
  }else note(node,'Unsupported converted document item. Consult the original PDF.');
  if(!ref.startsWith('#/groups/'))for(const c of array(node.children))walk(c.$ref,depth+1);
  active.delete(ref);
 }
 for(const c of doc.body.children)walk(c.$ref);
 if(!blocks.length)throw Error('No readable converted body content.');
 // Unattached captions or unvisited floating items can represent lost content.
 // Make uncertainty visible rather than silently declaring a complete import.
 for(const kind of ['pictures','tables'])for(let i=0;i<array(doc[kind]).length;i++){
  const ref='#/'+kind+'/'+i;if(!seen.has(ref)){note(doc[kind][i],'Converted artwork outside the reading-order body. Consult the original PDF.');if(operations++>60000)throw Error('Too many converter items.');}
 }
 return {title:String(doc.name||'Converted document').slice(0,240),sourceSha,blocks,warnings};
}
