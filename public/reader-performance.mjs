// Keep only a small set of persisted book objects in memory. IndexedDB remains
// the authoritative cache; unsaved session copies are retained, never silently evicted.
export function trimBookMemory(cache,keepKey,maxBooks=3,maxBytes=24*1024*1024){
 const groups=new Map();
 for(const [key,record] of cache){
  const id=record?.book?.sourceUrl||key;
  let group=groups.get(id);
  if(!group){group={keys:[],record,keep:false,at:0};groups.set(id,group);}
  group.keys.push(key);group.keep ||= key===keepKey;group.at=Math.max(group.at,record?.lastAccess||0);
  if(record?.persistent===false)group.record=record;
 }
 const persisted=[...groups.values()].filter(g=>g.record?.persistent!==false).sort((a,b)=>Number(b.keep)-Number(a.keep)||b.at-a.at);
 let count=0,bytes=0,removed=0;
 for(const g of persisted){
  const size=Number.isFinite(g.record?.estimatedBytes)?g.record.estimatedBytes:0;
  if(!g.keep&&(count>=maxBooks||bytes+size>maxBytes)){
   for(const key of g.keys){cache.delete(key);removed++;}
  }else{count++;bytes+=size;}
 }
 return removed;
}
export function chooseRenderPage(pages,current){
 return [...pages].sort((a,b)=>Math.abs(a-current)-Math.abs(b-current)||a-b)[0]??null;
}
