// Conservative quality gate. Never guess replacement words.
export function assessTextQuality(items){
  const parts=(items||[]).filter(x=>typeof x?.str==='string').map(x=>x.str);
  const text=parts.join(' ');
  const visible=[...text].filter(c=>!/\s/u.test(c));
  if(!visible.length)return {ok:false,reason:'no selectable text'};
  const bad=visible.filter(c=>/[\uFFFD\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(c)).length;
  if(bad>=2&&bad/visible.length>=.01)return {ok:false,reason:'unreliable character encoding'};
  // Only a high-confidence run of explicit separated Latin letters is flagged.
  // Do not classify normal non-Latin scripts, maths, or short initials as corrupt.
  if(/(?:\b[A-Za-z]\s+){13}[A-Za-z]\b/u.test(text))return {ok:false,reason:'fragmented character spacing'};
  if(/[|¦]{12,}|(?:[|¦]\s*){18,}/u.test(text))return {ok:false,reason:'barcode-like extracted text'};
  return {ok:true,reason:''};
}
export function assessOcrResult(data){
  const text=String(data?.text||'').replace(/\r/g,'').trim();
  const confidence=Number(data?.confidence);
  const quality=assessTextQuality([{str:text}]);
  if(!quality.ok)return {accepted:false,reason:quality.reason,confidence:null};
  // Missing confidence is not proof of accuracy.
  if(!Number.isFinite(confidence)||confidence<55)return {accepted:false,reason:'low or unavailable OCR confidence',confidence:Number.isFinite(confidence)?confidence:null};
  return {accepted:true,confidence,review:confidence<85,paragraphs:text.split(/\n\s*\n+/).map(p=>p.replace(/[ \t]*\n[ \t]*/g,' ').trim()).filter(Boolean)};
}
export function editDistance(a,b){
  if(a.length*b.length>4000000)throw new Error('Benchmark reference exceeds scoring budget.');
  let prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){const row=[i];for(let j=1;j<=b.length;j++)row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=row;}
  return prev[b.length];
}
export function scoreText(reference,actual){
  const normalize=x=>String(x).normalize('NFC').replace(/\s+/gu,' ').trim();
  const a=normalize(reference),b=normalize(actual);
  const chars=[...a],words=a?a.split(' '):[];
  const charErrors=editDistance(chars,[...b]),wordErrors=editDistance(words,b?b.split(' '):[]);
  return {characters:chars.length,words:words.length,charErrors,wordErrors,characterAccuracy:Math.max(0,1-charErrors/Math.max(1,chars.length)),wordAccuracy:Math.max(0,1-wordErrors/Math.max(1,words.length))};
}
