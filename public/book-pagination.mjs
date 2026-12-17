// Bounded pagination windows retain source page identities.
export function bookWindow(page,total,size=6){
  if(!Number.isInteger(total)||total<1)return {start:0,end:0};
  const n=Math.max(1,Math.min(total,Math.round(Number(page)||1)));
  const step=Math.max(1,Math.min(24,Math.floor(Number(size)||6)));
  const start=Math.floor((n-1)/step)*step+1;
  return {start,end:Math.min(total,start+step-1)};
}
export function bookColumn(left,width,maxLeft){
  if(!Number.isFinite(width)||width<1)return 0;
  return Math.max(0,Math.min(Math.max(0,maxLeft),Math.round((Number(left)||0)/width)*width));
}
export function columnForRect(rect,viewport,left,width,maxLeft){
  if(!rect||!viewport||!Number.isFinite(width)||width<1)return 0;
  const x=left+rect.left-viewport.left;
  return Math.max(0,Math.min(Math.max(0,maxLeft),Math.floor(Math.max(0,x)/width)*width));
}

/** A generated column is only reusable when the source window and layout match.
 * The source-text anchor remains authoritative when dimensions/preferences change. */
export function normalizeBookPosition(value){
  if(!value||!Number.isInteger(value.start)||value.start<1||!Number.isInteger(value.end)||value.end<value.start||!Number.isInteger(value.column)||value.column<0||value.column>100000||typeof value.layout!=='string'||!value.layout||value.layout.length>512)return null;
  return {start:value.start,end:value.end,column:value.column,layout:value.layout};
}
export function restoreBookColumn(saved,current,width,maxLeft){
  const position=normalizeBookPosition(saved);
  if(!position||!current||position.start!==current.start||position.end!==current.end||position.layout!==current.layout||!Number.isFinite(width)||width<1||!Number.isFinite(maxLeft)||maxLeft<0)return null;
  const left=position.column*width;
  // If the content has repaginated, do not silently clamp a stale reading column.
  return left<=maxLeft+2?Math.min(left,maxLeft):null;
}
