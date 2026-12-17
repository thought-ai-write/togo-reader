import {normalizeBookPosition} from './book-pagination.mjs';
function normalizeAnchor(value,maxPage=10000){
  if(!value||!Number.isInteger(value.page)||value.page<1||value.page>maxPage)return null;
  const number=(n,min,max,fallback)=>Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;
  return {page:value.page,kind:value.kind==='text'?'text':'source',paragraph:Number.isInteger(value.paragraph)&&value.paragraph>=0?Math.min(value.paragraph,100000):null,offset:Math.round(number(value.offset,0,1000000,0)),quote:typeof value.quote==='string'?value.quote.slice(0,80):'',fraction:number(value.fraction,0,1,0),inset:number(value.inset,-1000,1000,0),...(normalizeBookPosition(value.bookPosition)?{bookPosition:normalizeBookPosition(value.bookPosition)}:{})};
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

// Measure page boundaries against real line/figure rectangles, not a fixed line-height guess.
// Coordinates are in the scroll container's content space. A long figure may require
// more than one screen; in that case retain the safe overlapping scroll fallback.
function lineAwareTurn(top,height,maxTop,direction,boxes,inset=16){
  if(!Number.isFinite(top)||!Number.isFinite(height)||height<=0)return 0;
  const fallback=screenTurnTop(top,height,maxTop,direction,26);
  const start=top+inset,end=top+height-inset;
  const valid=(Array.isArray(boxes)?boxes:[]).filter(b=>Number.isFinite(b.top)&&Number.isFinite(b.bottom)&&b.bottom>b.top).sort((a,b)=>a.top-b.top||a.bottom-b.bottom);
  const minMove=Math.max(20,height*.18);
  if(direction>0){
    // The first line or figure not completely displayed becomes the next start.
    const next=valid.find(b=>b.bottom>end+.5&&b.top>=start+minMove&&b.top<=end+height*.22);
    const oversized=valid.some(b=>b.kind==='figure'&&b.top<start+minMove&&b.bottom>end);
    if(!next||oversized)return fallback;
    return Math.max(0,Math.min(maxTop,next.top-inset));
  }
  const wanted=start-height+2*inset;
  const previous=valid.find(b=>b.top>=wanted-.5&&b.top<start-minMove);
  if(!previous||previous.top-wanted>height*.22)return fallback;
  return Math.max(0,Math.min(maxTop,previous.top-inset));
}

export {normalizeAnchor,resolveTextOffset,screenTurnTop,lineAwareTurn,recordJump,traverseJump};
