function median(values){const a=values.filter(Number.isFinite).sort((a,b)=>a-b);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2:0}

function joinWrappedLine(a,b){if(!a)return b;if(!b)return a;return a.endsWith('\u00ad')?a.slice(0,-1)+b:/[-\u2010\u2011]$/u.test(a)?a+b:a+' '+b}

function buildProsePage(content,width=612,height=792){
  const items=(content?.items||[]).map((item,index)=>({...item,sourceIndex:index})).filter(i=>typeof i.str==='string'&&i.str.length&&(Array.isArray(i.transform)||ArrayBuffer.isView(i.transform)));
  if(!items.some(i=>i.str.trim()))return {status:'source',reason:'no selectable text'};
  if(items.some(i=>i.dir==='rtl'||i.dir==='ttb'||Math.abs(i.transform[1])>Math.abs(i.transform[0])*.25||Math.abs(i.transform[2])>Math.abs(i.transform[3])*.25))return {status:'legacy',reason:'non-horizontal or RTL text'};
  const fragments=items.map(i=>({index:i.sourceIndex,text:i.str,x:i.transform[4],y:i.transform[5],w:Number(i.width)||0,size:Math.max(1,Math.abs(i.transform[3])||Number(i.height)||10)})).filter(i=>Number.isFinite(i.x)&&Number.isFinite(i.y));
  const bodySize=median(fragments.filter(i=>i.text.trim()).map(i=>i.size))||10;
  const bad=fragments.map(i=>i.text).join('').match(/[\uFFFD\uE000-\uF8FF]/gu)||[];
  if(bad.length>=3 && bad.length/fragments.map(i=>i.text).join('').length>.025)return {status:'source',reason:'unreliable character encoding'};
  const sorted=fragments.slice().sort((a,b)=>b.y-a.y||a.x-b.x);
  const rows=[];
  for(const f of sorted){let row=rows.at(-1);if(!row||Math.abs(row.y-f.y)>Math.max(1.5,Math.min(f.size,bodySize)*.22)){row={y:f.y,items:[]};rows.push(row)}row.items.push(f)}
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
  const blocks=[];
  let block=null, prev=null;
  for(const line of joined){
    const kind=isHeading(line)?'heading':/^(?:[•▪◦]|\d{1,3}[.)])\s/u.test(line.text)?'list':'paragraph';
    const gap=prev?prev.y-line.y:0;
    const indent=line.x>baseline+Math.max(8,bodySize*.8)&&prev&&prev.x<=baseline+bodySize*.5;
    const shortEnd=prev&&prev.right<typicalRight-bodySize*2.8&&/[.!?…][”’"')\]]*$/u.test(prev.text);
    const newBlock=!block||kind!=='paragraph'||block.kind==='heading'||(gap>leading*1.65)||indent||shortEnd;
    if(newBlock){block={kind,text:line.text,source:{top:line.y,bottom:line.y,itemIndices:line.indices.slice()}};blocks.push(block)}
    else{block.text=joinWrappedLine(block.text,line.text);block.source.bottom=line.y;block.source.itemIndices.push(...line.indices)}
    prev=line;
  }
  return {status:'prose',blocks,metrics:{sourceItems:fragments.length,lines:joined.length,blocks:blocks.length},pageHeight:height};
}

function canJoinSourceBlocks(previous,next){
  if(!previous||!next||previous.pending||next.pending||previous.complex||next.complex||previous.corruptText||next.corruptText||previous.vectorHeavy||next.vectorHeavy||previous.visuals?.length||next.visuals?.length)return false;
  if(previous.layout!=='prose'||next.layout!=='prose')return false;
  const a=(previous.paragraphs||[]).map((text,i)=>({text,kind:previous.paragraphKinds?.[i]})).filter(x=>x.text.trim()).at(-1);
  const b=(next.paragraphs||[]).map((text,i)=>({text,kind:next.paragraphKinds?.[i]})).find(x=>x.text.trim());
  if(!a||!b||a.kind==='heading'||b.kind==='heading'||a.kind==='list'||b.kind==='list')return false;
  return a.text.length>=12&&b.text.length>=5&&!/[.!?…:;][”’"')\]]*$/u.test(a.text)&&!/[-\u2010\u2011]$/u.test(a.text)&&/^\p{Ll}/u.test(b.text);
}

export { buildProsePage, joinWrappedLine, canJoinSourceBlocks };
