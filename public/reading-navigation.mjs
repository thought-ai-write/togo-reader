function normalizeAnchor(value,maxPage=10000){
  if(!value||!Number.isInteger(value.page)||value.page<1||value.page>maxPage)return null;
  const number=(n,min,max,fallback)=>Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;
  return {page:value.page,kind:value.kind==='text'?'text':'source',paragraph:Number.isInteger(value.paragraph)&&value.paragraph>=0?Math.min(value.paragraph,100000):null,offset:Math.round(number(value.offset,0,1000000,0)),quote:typeof value.quote==='string'?value.quote.slice(0,80):'',fraction:number(value.fraction,0,1,0),inset:number(value.inset,-1000,1000,0)};
}

function resolveTextOffset(text,anchor){
  const expected=Math.min(text.length,Math.max(0,anchor.offset||0));
  if(!anchor.quote)return expected;
  if(text.slice(expected,expected+anchor.quote.length)===anchor.quote)return expected;
  const first=text.indexOf(anchor.quote);
  return first>=0&&text.indexOf(anchor.quote,first+1)<0?first:expected;
}

function screenTurnTop(top,height,maxTop,direction,lineHeight=26){
  if(!Number.isFinite(top)||!Number.isFinite(height)||height<=0)return 0;
  const overlap=Math.min(height*.15,Math.max(0,lineHeight));
  return Math.max(0,Math.min(Math.max(0,maxTop),top+(direction<0?-1:1)*Math.max(1,height-overlap)));
}

function recordJump(history,from,to,maxPage=10000){
  const source=normalizeAnchor(from,maxPage),target=normalizeAnchor(to,maxPage);
  const back=(Array.isArray(history?.back)?history.back:[]).map(a=>normalizeAnchor(a,maxPage)).filter(Boolean).slice(-40);
  const forward=(Array.isArray(history?.forward)?history.forward:[]).map(a=>normalizeAnchor(a,maxPage)).filter(Boolean).slice(-40);
  if(!source||!target||source.page===target.page)return {back,forward};
  return {back:[...back,source].slice(-40),forward:[]};
}

function traverseJump(history,current,direction,maxPage=10000){
  const back=(Array.isArray(history?.back)?history.back:[]).map(a=>normalizeAnchor(a,maxPage)).filter(Boolean).slice(-40);
  const forward=(Array.isArray(history?.forward)?history.forward:[]).map(a=>normalizeAnchor(a,maxPage)).filter(Boolean).slice(-40);
  const here=normalizeAnchor(current,maxPage);
  const source=direction<0?back:forward,dest=direction<0?forward:back;
  const target=source.pop()||null;
  if(target&&here)dest.push(here);
  return {target,history:{back:back.slice(-40),forward:forward.slice(-40)}};
}

export {normalizeAnchor,resolveTextOffset,screenTurnTop,recordJump,traverseJump};
