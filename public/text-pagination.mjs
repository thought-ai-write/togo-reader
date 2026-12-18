// Screen columns are presentation, not source pages. Store a block and character
// anchor independently of column geometry so typography changes do not lose place.
export function normalizeTextAnchor(value){
 if(!value||typeof value.blockId!=='string'||!value.blockId||value.blockId.length>256)return null;
 return {blockId:value.blockId,offset:Number.isInteger(value.offset)&&value.offset>=0?Math.min(value.offset,10000000):0,quote:typeof value.quote==='string'?value.quote.slice(0,64):'',fraction:Math.max(0,Math.min(1,Number(value.fraction)||0))};
}
export function resolveOffset(text,anchor){
 const offset=Math.max(0,Math.min(Math.max(0,text.length-1),anchor?.offset||0));
 if(!anchor?.quote||text.slice(offset,offset+anchor.quote.length)===anchor.quote)return offset;
 const first=text.indexOf(anchor.quote);
 return first>=0&&text.indexOf(anchor.quote,first+1)<0?first:offset;
}
export function pageExtent(lastRight,width){
 if(!Number.isFinite(width)||width<1||!Number.isFinite(lastRight))return 0;
 return Math.max(width,Math.ceil(Math.max(1,lastRight-.5)/width)*width);
}
export function pageTarget(left,width,extent,direction){
 if(!Number.isFinite(width)||width<1)return 0;
 return Math.max(0,Math.min(Math.max(0,extent-width),(Math.round(left/width)+Math.sign(direction))*width));
}
function nodesFor(block){
 const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement?.closest('button,.converted-source-label')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
 const nodes=[];let length=0;
 while(walker.nextNode()){const node=walker.currentNode;if(node.length){nodes.push({node,start:length});length+=node.length;}}
 return {nodes,text:nodes.map(x=>x.node.data).join('')};
}
function rectAt(nodes,offset){
 let lo=0,hi=nodes.length-1;
 while(lo<=hi){const mid=(lo+hi)>>1,x=nodes[mid];if(offset<x.start)hi=mid-1;else if(offset>=x.start+x.node.length)lo=mid+1;else{const r=document.createRange();r.setStart(x.node,offset-x.start);r.setEnd(x.node,offset-x.start+1);return r.getBoundingClientRect();}}
 return null;
}
function rects(block){return [...block.getClientRects()].filter(r=>r.width>0&&r.height>0);}
export function captureTextAnchor(elements,viewport,paged){
 if(!elements.length)return null;
 const v=paged?viewport.getBoundingClientRect():{left:0,right:innerWidth,top:64,bottom:innerHeight};
 const threshold=paged?v.left+1:v.top+1;
 // Blocks are in source order; their final fragment is monotonic along the flow.
 let low=0,high=elements.length-1,found=elements.length-1;
 while(low<=high){const mid=(low+high)>>1,rs=rects(elements[mid]);const r=rs.at(-1);if(r&&(paged?r.right:r.bottom)>threshold){found=mid;high=mid-1;}else low=mid+1;}
 const block=elements[found],rs=rects(block),visible=rs.find(r=>paged?r.right>v.left+1&&r.left<v.right-1:r.bottom>v.top&&r.top<v.bottom)||rs[0];
 if(!block||!visible)return null;
 const {nodes,text}=nodesFor(block);let offset=0;
 if(text.length&&nodes.length){let lo=0,hi=text.length-1;while(lo<hi){const mid=(lo+hi)>>1,r=rectAt(nodes,mid);if(r&&(paged?r.right:r.bottom)<=threshold)lo=mid+1;else hi=mid;}offset=lo;}
 return normalizeTextAnchor({blockId:block.id,offset,quote:text.slice(offset,offset+64),fraction:paged?0:Math.max(0,(v.top-visible.top)/Math.max(1,visible.height))});
}
export function locateTextAnchor(anchor){
 const safe=normalizeTextAnchor(anchor);if(!safe)return null;
 const block=document.getElementById(safe.blockId);if(!block||!block.closest('#readingContent'))return null;
 const {nodes,text}=nodesFor(block);
 return {block,rect:text.length?rectAt(nodes,resolveOffset(text,safe))||rects(block)[0]:rects(block)[0],anchor:safe};
}
