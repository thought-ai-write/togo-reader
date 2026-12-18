import { assessTextQuality } from './document-quality.mjs';
function median(values){const a=values.filter(Number.isFinite).sort((a,b)=>a-b);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2:0}

function joinWrappedLine(a,b){if(!a)return b;if(!b)return a;return a.endsWith('\u00ad')?a.slice(0,-1)+b:/[-\u2010\u2011]$/u.test(a)?a+b:a+' '+b}

function buildProsePage(content,width=612,height=792){
  const items=(content?.items||[]).map((item,index)=>({...item,sourceIndex:index})).filter(i=>typeof i.str==='string'&&i.str.length&&(Array.isArray(i.transform)||ArrayBuffer.isView(i.transform)));
  const quality=assessTextQuality(items);
  if(!quality.ok)return {status:'source',reason:quality.reason};
  if(items.some(i=>i.dir==='rtl'||i.dir==='ttb'||Math.abs(i.transform[1])>Math.abs(i.transform[0])*.25||Math.abs(i.transform[2])>Math.abs(i.transform[3])*.25))return {status:'legacy',reason:'non-horizontal or RTL text'};
  const fragments=items.map(i=>({index:i.sourceIndex,text:i.str,x:i.transform[4],y:i.transform[5],w:Number(i.width)||0,size:Math.max(1,Math.abs(i.transform[3])||Number(i.height)||10)})).filter(i=>Number.isFinite(i.x)&&Number.isFinite(i.y));
  const bodySize=median(fragments.filter(i=>i.text.trim()).map(i=>i.size))||10;
  const bad=fragments.map(i=>i.text).join('').match(/[\uFFFD\uE000-\uF8FF]/gu)||[];
  if(bad.length>=3 && bad.length/fragments.map(i=>i.text).join('').length>.025)return {status:'source',reason:'unreliable character encoding'};
  const sorted=fragments.slice().sort((a,b)=>b.y-a.y||a.x-b.x);
  const rows=[];
  for(const f of sorted){let row=rows.at(-1);if(!row||Math.abs(row.y-f.y)>Math.max(1.5,Math.min(f.size,bodySize)*.22)){row={y:f.y,items:[]};rows.push(row)}row.items.push(f)}
  // PDF.js can emit a whitespace-only item whose width bridges the column gutter.
  // Inspect visible glyph geometry before whitespace is allowed to join a line.
  // Require repeated, similarly aligned right-hand starts, not one large word gap.
  const gutterCandidates=[];
  for(const row of rows){
    const visible=row.items.filter(f=>f.text.trim()).sort((a,b)=>a.x-b.x||a.index-b.index);
    if(visible.length<2)continue;
    let edge=visible[0].x+visible[0].w;
    for(let i=1;i<visible.length;i++){
      const f=visible[i],gap=f.x-edge;
      if(gap>=Math.max(bodySize*3,width*.045)&&visible[0].x<width*.45&&f.x>=width*.35&&f.x<=width*.85&&f.x-visible[0].x>=width*.23){
        gutterCandidates.push({y:row.y,start:f.x,end:edge});break;
      }
      edge=Math.max(edge,f.x+f.w);
    }
  }
  const aligned=gutterCandidates.some(g=>gutterCandidates.filter(other=>Math.abs(other.start-g.start)<=Math.max(bodySize*1.5,width*.025)&&other.end<g.start-Math.max(bodySize*2,width*.025)).length>=4);
  if(aligned)return {status:'legacy',reason:'potential columns'};
  const lines=[];
  for(const row of rows){
    const ordered=row.items.sort((a,b)=>a.x-b.x||a.index-b.index);
    let group=[],right=-Infinity;
    for(const f of ordered){if(group.length&&f.x-right>Math.max(bodySize*3,width*.045)){if(group.some(i=>i.text.trim()))lines.push(group);group=[];right=-Infinity}group.push(f);right=Math.max(right,f.x+f.w)}
    if(group.some(i=>i.text.trim()))lines.push(group);
  }
  const joined=lines.map(parts=>{
    let text='',right=-Infinity;const size=median(parts.filter(i=>i.text.trim()).map(i=>i.size))||bodySize;
    for(const f of parts){const gap=f.x-right;if(text&&!/\s$/u.test(text)&&!/^\s/u.test(f.text)&&gap>Math.max(.65,size*.11)&&!/^([,.;:!?%)\]}\u2019\u201d])/u.test(f.text))text+=' ';text+=f.text;right=Math.max(right,f.x+f.w)}
    return {text:text.replace(/[ \t\u00a0]+/gu,' ').trim(),x:parts[0].x,y:parts[0].y,right,size,indices:parts.map(p=>p.index)};
  }).filter(l=>l.text);
  if(!joined.length)return {status:'source',reason:'empty reconstructed text'};
  const left=joined.filter(l=>l.x<width*.45), right=joined.filter(l=>l.x>width*.5&&l.x<width*.9);
  if(left.length>=4&&right.length>=4&&Math.abs(median(left.map(l=>l.x))-median(right.map(l=>l.x)))>width*.23)return {status:'legacy',reason:'potential columns'};
  const ordinary=joined.filter(l=>l.size<=bodySize*1.18);
  const baseline=median(ordinary.map(l=>l.x));
  const typicalRight=median(ordinary.map(l=>l.right));
  const gaps=joined.slice(1).map((l,i)=>joined[i].y-l.y).filter(g=>g>bodySize*.55&&g<bodySize*2.5);
  const leading=median(gaps)||bodySize*1.3;
  const isHeading=l=>l.size>=bodySize*1.22&&l.text.length<150;
  // Page markers at the physical margin are independent of body prose. A
  // dashed folio must never be interpreted as a word split at a line break.
  const isFolio=l=>!!l&&(l.y>=height*.88||l.y<=height*.12)&&/^(?:[-–—]\s*)?\d{1,5}(?:\s*[-–—])?$/u.test(l.text);
  const blocks=[];
  let block=null, prev=null;
  for(const line of joined){
    const kind=/^(?:fig(?:ure)?\.?|map|chart|diagram|illustration|plate|table)\s+(?:[A-Z]?\d+(?:[.\-]\d+)*|[IVXLCDM]+)(?:\s*[:.\-–—]|\s|$)/iu.test(line.text)?'caption':isHeading(line)?'heading':/^(?:[•▪◦]|\d{1,3}[.)])\s/u.test(line.text)?'list':'paragraph';
    const gap=prev?prev.y-line.y:0;
    const indent=line.x>baseline+Math.max(8,bodySize*.8)&&prev&&prev.x<=baseline+bodySize*.5;
    const shortEnd=prev&&prev.right<typicalRight-bodySize*2.8&&/[.!?…][”’"')\]]*$/u.test(prev.text);
    const newBlock=!block||isFolio(line)||isFolio(prev)||kind!=='paragraph'||block.kind==='heading'||(block.kind==='caption' && (line.size>prev.size*1.13 || shortEnd))||(gap>leading*1.65)||indent||shortEnd;
    if(newBlock){block={kind,text:line.text,source:{top:line.y,bottom:line.y,left:line.x,right:line.right,fontSize:line.size,itemIndices:line.indices.slice()}};blocks.push(block)}
    else{block.text=joinWrappedLine(block.text,line.text);block.source.bottom=line.y;block.source.left=Math.min(block.source.left,line.x);block.source.right=Math.max(block.source.right,line.right);block.source.fontSize=Math.max(block.source.fontSize,line.size);block.source.itemIndices.push(...line.indices)}
    prev=line;
  }
  return {status:'prose',blocks,metrics:{sourceItems:fragments.length,lines:joined.length,blocks:blocks.length},pageHeight:height};
}

function canJoinSourceBlocks(previous,next){
  if(!previous||!next||previous.pending||next.pending||previous.complex||next.complex||previous.corruptText||next.corruptText||previous.vectorHeavy||next.vectorHeavy||previous.visuals?.length||next.visuals?.length)return false;
  if(previous.layout!=='prose'||next.layout!=='prose')return false;
  const a=(previous.paragraphs||[]).map((text,i)=>({text,kind:previous.paragraphKinds?.[i]})).filter(x=>x.text.trim()).at(-1);
  const b=(next.paragraphs||[]).map((text,i)=>({text,kind:next.paragraphKinds?.[i]})).find(x=>x.text.trim());
  if(!a||!b||a.kind==='heading'||b.kind==='heading'||a.kind==='list'||b.kind==='list'||a.kind==='caption'||b.kind==='caption')return false;
  return a.text.length>=12&&b.text.length>=5&&!/[.!?…:;][”’"')\]]*$/u.test(a.text)&&!/[-\u2010\u2011]$/u.test(a.text)&&/^\p{Ll}/u.test(b.text);
}

function planIllustratedPage(paragraphs, kinds, bounds, regions, pageHeight) {
  const entries=(regions||[]).filter(r=>[r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.w>0&&r.h>0).map(r=>({...r,captionIndex:null,beforeIndex:paragraphs.length})).sort((a,b)=>a.y-b.y||a.x-b.x);
  if(!entries.length)return {figures:[],sourceRequired:false};
  const rows=paragraphs.map((text,index)=>{
    const b=bounds?.[index];
    if(!b||![b.top,b.bottom,b.left,b.right,b.fontSize].every(Number.isFinite))return null;
    return {index,text,kind:kinds?.[index],x:b.left,y:pageHeight-b.top-b.fontSize*.8,w:b.right-b.left,h:b.top-b.bottom+b.fontSize};
  }).filter(Boolean);
  if(rows.length!==paragraphs.length)return {figures:entries,sourceRequired:true,reason:'missing geometry'};
  const overlap=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const xOverlap=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x));
  const used=new Set();
  for(const fig of entries){
    // A crop intersecting substantial text can duplicate content or omit artwork.
    // Preserve the whole source instead of inventing reading order.
    // Even a short chart label can occupy very little of a large figure. Check
    // coverage relative to the text as well as the graphic, so labels cannot be
    // accidentally duplicated as prose outside a source crop.
    if(rows.some(r=>r.text.trim()&&overlap(fig,r)>12&&(overlap(fig,r)>r.w*r.h*.12||overlap(fig,r)>fig.w*fig.h*.03)))return {figures:[],sourceRequired:true,reason:'illustration overlaps text'};
    const candidates=rows.filter(r=>r.kind==='caption'&&!used.has(r.index)&&xOverlap(fig,r)>=Math.min(r.w,fig.w)*.35)
      .map(r=>({r,gap:Math.max(r.y-(fig.y+fig.h),fig.y-(r.y+r.h),0)}))
      .filter(x=>x.gap<=Math.min(48,pageHeight*.07)).sort((a,b)=>a.gap-b.gap);
    // Require unique nearby caption. Ambiguous captions remain in the original text.
    if(candidates.length && (candidates.length===1||candidates[1].gap-candidates[0].gap>8)){
      const chosen=candidates[0].r;
      const between=rows.some(r=>r.index!==chosen.index&&r.kind!=='caption'&&r.y>=Math.min(chosen.y+chosen.h,fig.y+fig.h)&&r.y+r.h<=Math.max(chosen.y,fig.y));
      const rival=entries.some(other=>other!==fig&&xOverlap(other,chosen)>=Math.min(chosen.w,other.w)*.35&&Math.max(chosen.y-(other.y+other.h),other.y-(chosen.y+chosen.h),0)<=candidates[0].gap+8);
      if(!between&&!rival){fig.captionIndex=chosen.index;used.add(chosen.index);}
    }
    const following=rows.find(r=>r.y>=fig.y+fig.h-3);
    fig.beforeIndex=following?.index??paragraphs.length;
    if(fig.captionIndex!==null)fig.beforeIndex=Math.min(fig.beforeIndex,fig.captionIndex);
  }
  return {figures:entries.sort((a,b)=>a.beforeIndex-b.beforeIndex||a.y-b.y||a.x-b.x),sourceRequired:false};
}

function clusterVectorRegions(paths,width,height){
  const area=width*height;
  const valid=paths.filter(r=>[r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.w>=0&&r.h>=0&&r.w*r.h<area*.85);
  if(valid.length>600)return {regions:[],uncertain:true};
  const clusters=[];
  for(const path of valid){
    let c={x:path.x,y:path.y,w:Math.max(path.w,1),h:Math.max(path.h,1),count:1};
    for(let i=clusters.length-1;i>=0;i--){
      const b=clusters[i];
      if(c.x>b.x+b.w+12||b.x>c.x+c.w+12||c.y>b.y+b.h+12||b.y>c.y+c.h+12)continue;
      const x=Math.min(c.x,b.x),y=Math.min(c.y,b.y);
      c={x,y,w:Math.max(c.x+c.w,b.x+b.w)-x,h:Math.max(c.y+c.h,b.y+b.h)-y,count:c.count+b.count};
      clusters.splice(i,1);
    }
    clusters.push(c);
  }
  return {regions:clusters.filter(r=>r.count>=5&&r.w>=55&&r.h>=35&&r.w*r.h>=area*.012).map(r=>({x:Math.max(0,r.x-4),y:Math.max(0,r.y-4),w:Math.min(width,r.x+r.w+4)-Math.max(0,r.x-4),h:Math.min(height,r.y+r.h+4)-Math.max(0,r.y-4),kind:'vector'})),uncertain:false};
}

export { buildProsePage, joinWrappedLine, canJoinSourceBlocks, planIllustratedPage, clusterVectorRegions };
