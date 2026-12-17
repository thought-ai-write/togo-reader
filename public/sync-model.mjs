// Account checkpoints are encrypted in the browser. No credentials or passphrase
// are written into localStorage. This module has no network side effects.
export const SYNC_KEYS=Object.freeze([
 'folio-reading-progress-v1','folio-reading-management-v1','folio-settings-v1',
 'folio-library-v1','folio-bookmarks-v1','folio-positions-v1','folio-pdf-settings-v1',
 'folio-pdf-states-v1','folio-unified-library-v1','folio-study-workspaces-v1',
 'folio-language-settings-v1','folio-language-vocabulary-v1','folio-language-positions-v1'
]);
export const MAX_BYTES=2*1024*1024;
const ITERATIONS=600000;
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function validateConfig(value){
 if(!value||typeof value.url!=='string'||typeof value.key!=='string')return null;
 const url=value.url.trim().replace(/\/$/,'');
 // Hosted Supabase only; never publish an admin/service-role JWT.
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(value.key))return null;
 return {url,key:value.key};
}
export function makeCheckpoint(backup){
 if(!backup||backup.product!=='Folio Reader'||backup.schemaVersion!==1||!backup.storage||typeof backup.storage!=='object'||Array.isArray(backup.storage))throw Error('Unsupported reading backup.');
 const storage={};
 for(const key of SYNC_KEYS)if(Object.hasOwn(backup.storage,key))storage[key]=backup.storage[key];
 const snapshot={product:'Folio Reader',schemaVersion:1,exportedAt:typeof backup.exportedAt==='string'?backup.exportedAt:new Date().toISOString(),includesDocumentFiles:false,storage};
 const bytes=encoder.encode(JSON.stringify(snapshot));if(bytes.length>MAX_BYTES)throw Error('Reading state exceeds the 2 MiB cloud checkpoint limit. Export a local backup instead.');
 return snapshot;
}
function binding(user,revision){
 if(!uuid.test(user)||!uuid.test(revision))throw Error('Invalid account or checkpoint revision.');
 return encoder.encode('folio-checkpoint-v1:'+user+':'+revision);
}
function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
function unb64(value,limit){
 if(typeof value!=='string'||value.length>Math.ceil(limit/3)*4||!(/^[A-Za-z0-9+/]*={0,2}$/.test(value))||value.length%4!==0)throw Error('Invalid encrypted checkpoint.');
 const decoded=Uint8Array.from(atob(value),c=>c.charCodeAt(0));if(decoded.length>limit)throw Error('Encrypted checkpoint exceeds limit.');return decoded;
}
async function derive(passphrase,salt){
 if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>1024)throw Error('Use a separate backup passphrase of at least 12 characters.');
 const material=await crypto.subtle.importKey('raw',encoder.encode(passphrase),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function encryptCheckpoint(backup,passphrase,user,revision){
 const snapshot=makeCheckpoint(backup),data=encoder.encode(JSON.stringify(snapshot));
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const key=await derive(passphrase,salt);
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:binding(user,revision)},key,data);
 return {version:1,kdf:'PBKDF2-SHA256',iterations:ITERATIONS,cipher:'AES-256-GCM',salt:b64(salt),iv:b64(iv),data:b64(new Uint8Array(ciphertext))};
}
export async function decryptCheckpoint(envelope,passphrase,user,revision){
 if(envelope?.version!==1||envelope.kdf!=='PBKDF2-SHA256'||envelope.iterations!==ITERATIONS||envelope.cipher!=='AES-256-GCM')throw Error('Unsupported checkpoint encryption format.');
 const salt=unb64(envelope.salt,16),iv=unb64(envelope.iv,12),data=unb64(envelope.data,MAX_BYTES+16);
 if(salt.length!==16||iv.length!==12||data.length<16)throw Error('Invalid checkpoint encryption fields.');
 try{
  const key=await derive(passphrase,salt);
  const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:binding(user,revision)},key,data);
  return makeCheckpoint(JSON.parse(decoder.decode(clear)));
 }catch{throw Error('Unable to decrypt checkpoint. Verify your backup passphrase and account.');}
}
// Compare only a revision the user has explicitly inspected; null means empty.
export function revisionMatches(expected,actual){return (expected===null||uuid.test(expected))&&expected===actual;}
