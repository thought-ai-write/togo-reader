// Formatting is optional metadata: never change extracted text to infer a style.
export function inferFontStyle(names){
  const name=(Array.isArray(names)?names:[names]).filter(x=>typeof x==='string').join(' ').replace(/[A-Z]{6}\+/g,'');
  return {bold:/bold|demi|semibold|heavy|black/i.test(name),italic:/italic|oblique/i.test(name)};
}
export function collectStyleSpans(block,items,fontStyles){
  if(!block?.text||!Array.isArray(block.source?.itemIndices))return [];
  const text=block.text,spans=[];let cursor=0;
  for(const index of block.source.itemIndices){
    const item=items[index];
    const part=String(item?.str||'').replace(/[ \t\u00a0]+/gu,' ').trim();
    if(!part)continue;
    while(cursor<text.length&&/\s/u.test(text[cursor]))cursor++;
    // Soft-hyphen repair or another normalization can make the mapping ambiguous.
    // In that case omit styles for this block, never change text or offsets.
    if(text.slice(cursor,cursor+part.length)!==part)return [];
    const flags=fontStyles?.[item.fontName];
    if(flags&&(flags.bold||flags.italic)){
      const last=spans.at(-1),end=cursor+part.length;
      if(last&&last.end===cursor&&last.bold===Boolean(flags.bold)&&last.italic===Boolean(flags.italic))last.end=end;
      else spans.push({start:cursor,end,bold:Boolean(flags.bold),italic:Boolean(flags.italic)});
    }
    cursor+=part.length;
  }
  return text.slice(cursor).trim()?[]:spans;
}
export function styledSlice(text,start,end,spans,escape){
  let cursor=start,html='';
  for(const span of spans||[]){
    if(!Number.isInteger(span.start)||!Number.isInteger(span.end)||span.end<=cursor||span.start>=end)continue;
    const from=Math.max(cursor,span.start),to=Math.min(end,span.end);
    if(to<=from)continue;
    html+=escape(text.slice(cursor,from));
    let part=escape(text.slice(from,to));
    if(span.italic===true)part='<em>'+part+'</em>';
    if(span.bold===true)part='<strong>'+part+'</strong>';
    html+=part;cursor=to;
  }
  return html+escape(text.slice(cursor,end));
}
