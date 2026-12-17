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
