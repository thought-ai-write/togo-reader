import {validateConfig,makeCheckpoint,encryptCheckpoint,decryptCheckpoint,revisionMatches,SYNC_KEYS} from './sync-model.mjs';
const $=id=>document.getElementById(id);
let config=null,session=null,checked=false,cloud=null,preview=null,busy=false,emailRequested='',nextRequestAt=0;
const dialog=$('readerSyncDialog');
function status(message){$('syncStatus').textContent=message;}
function render(){
 const signed=Boolean(session&&session.expiresAt>Date.now());
 $('syncDisabled').hidden=Boolean(config);
 $('syncSignIn').hidden=!config||signed;
 $('syncAccount').hidden=!signed;
 $('syncApply').hidden=!signed||!preview;
 $('syncPreview').hidden=!signed||!preview;
 $('syncPreview').textContent=preview?('Checkpoint exported '+preview.backup.exportedAt+' · '+Object.keys(preview.backup.storage['folio-pdf-states-v1']||{}).length+' PDF reading states · '+Object.keys(preview.backup.storage).length+' data groups. Applying it replaces the selected local state groups.') : '';
 $('syncAccountLabel').textContent=signed?session.email:'';
 $('syncCloudLabel').textContent=!checked?'Check cloud status first.':cloud?'Cloud copy revision checked · '+new Date(cloud.updated_at).toLocaleString():'No cloud copy yet.';
 for(const button of dialog.querySelectorAll('button'))button.disabled=busy;
 $('syncSave').disabled=busy||!checked;
 $('syncRead').disabled=busy||!checked||!cloud;
 $('syncDelete').disabled=busy||!checked||!cloud;
}
async function request(path,{method='GET',body,auth=false,prefer}={}){
 if(!config)throw Error('Cloud sync has not been configured.');
 if(auth&&(!session||session.expiresAt<=Date.now())){session=null;checked=false;cloud=null;preview=null;throw Error('Sign in again to continue.');}
 const headers={apikey:config.key,Accept:'application/json'};
 if(auth)headers.Authorization='Bearer '+session.token;
 if(body!==undefined)headers['Content-Type']='application/json';
 if(prefer)headers.Prefer=prefer;
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),20000);
 try{
  const response=await fetch(config.url+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:abort.signal});
  if(response.status===401&&auth){session=null;checked=false;cloud=null;preview=null;throw Error('Session expired. Sign in again.');}
  if(response.status===409)throw Error('Cloud copy changed. Check its latest revision before trying again.');
  if(!response.ok)throw Error('Cloud request failed (HTTP '+response.status+'). Check account setup or retry.');
  if(response.status===204)return null;
  const reader=response.body?.getReader();if(!reader)return null;
  const decoder=new TextDecoder();let bytes=0,text='';
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>3_200_000)throw Error('Cloud response is too large.');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  finally{await reader.cancel().catch(()=>{});}
  return text?JSON.parse(text):null;
 }finally{clearTimeout(timer);}
}
async function run(action){if(busy)return;busy=true;render();try{await action();}catch(e){status(e?.message||'Cloud operation failed. Local documents were not changed.');}finally{busy=false;render();}}
async function loadConfig(){
 try{const r=await fetch('/vendor/imports/sync-config.json',{cache:'no-store',credentials:'same-origin',redirect:'error'});const next=r.ok?validateConfig(await r.json()):null;if(session&&JSON.stringify(config)!==JSON.stringify(next))clearSession();config=next;}catch{config=null;clearSession();}
 render();
}
function open(){
 if(!dialog.open)dialog.showModal();
 if(session&&session.expiresAt<=Date.now()){session=null;checked=false;cloud=null;preview=null;}
 render();void loadConfig();
}
function clearSession(){session=null;checked=false;cloud=null;preview=null;emailRequested='';$('syncCode').value='';$('syncPassphrase').value='';$('syncPassphraseConfirm').value='';}
async function sendCode(){
 const email=$('syncEmail').value.trim();
 if(!email||!$('syncEmail').checkValidity())throw Error('Enter a valid email address.');
 if(Date.now()<nextRequestAt)throw Error('Wait at least 60 seconds before requesting another code.');
 nextRequestAt=Date.now()+60000;
 await request('/auth/v1/otp',{method:'POST',body:{email,create_user:true}});
 emailRequested=email;status('Check your email for the one-time sign-in code.');$('syncCode').focus();
}
async function verifyCode(){
 const email=$('syncEmail').value.trim(),token=$('syncCode').value.trim();
 if(email!==emailRequested||!/^\d{6,10}$/.test(token))throw Error('Request a code for this email and enter the complete code.');
 const result=await request('/auth/v1/verify',{method:'POST',body:{email,token,type:'email'}});
 if(!result?.access_token||!result.user?.id||!Number.isFinite(Number(result.expires_in)))throw Error('Sign-in response was incomplete.');
 clearSession();session={token:result.access_token,user:result.user.id,email:result.user.email||email,expiresAt:Date.now()+Math.min(3600,Number(result.expires_in))*1000};
 status('Signed in. Nothing has been uploaded. Check cloud status to continue.');
}
function query(select='revision,updated_at'){
 return '/rest/v1/folio_checkpoints?user_id=eq.'+encodeURIComponent(session.user)+'&select='+select;
}
async function check(){
 preview=null;checked=false;cloud=null;
 const rows=await request(query(),{auth:true});if(!Array.isArray(rows)||rows.length>1)throw Error('Unexpected cloud response.');
 cloud=rows[0]||null;checked=true;status(cloud?'Cloud copy found. Restore it or explicitly replace it with this device’s state.':'No saved cloud copy. You may create one.');
}
async function readCloud(){
 if(!checked||!cloud)throw Error('Check the cloud copy first.');
 const rows=await request(query('revision,updated_at,envelope'),{auth:true});
 const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
 if(!revisionMatches(cloud.revision,row?.revision??null)){checked=false;cloud=null;preview=null;throw Error('Cloud copy changed. Check again before continuing.');}
 return row;
}
function passphrase(){return $('syncPassphrase').value;}
function clearPassphrase(){$('syncPassphrase').value='';$('syncPassphraseConfirm').value='';}
async function save(){
 if(!checked)throw Error('Check cloud status first.');
 const pass=passphrase();
 if(pass!==$('syncPassphraseConfirm').value)throw Error('Enter the same backup passphrase twice before saving.');
 if(cloud){
  const prior=await readCloud();
  await decryptCheckpoint(prior.envelope,pass,session.user,prior.revision);
  if(!confirm('Replace the checked cloud copy with this device’s current reading state? Changes on other devices will not be merged automatically.'))return;
 }else if(!confirm('Upload an encrypted reading-state checkpoint? Document names, reading positions, annotations, quotes and preferences are included; original files are not. Keep the backup passphrase safe.'))return;
 window.FolioPDFLibrary?.savePosition?.();window.FolioHtmlLibrary?.savePosition?.();
 const backup=window.FolioBackupRestore.validateBackup(makeCheckpoint(window.FolioBackupRestore.buildBackup()));
 const revision=crypto.randomUUID(),expected=cloud?.revision??null;
 const envelope=await encryptCheckpoint(backup,pass,session.user,revision);
 const body={revision,envelope,updated_at:new Date().toISOString()};
 let rows;
 if(expected===null)rows=await request('/rest/v1/folio_checkpoints?select=revision,updated_at',{method:'POST',auth:true,prefer:'return=representation',body:{user_id:session.user,...body}});
 else rows=await request(query()+'&revision=eq.'+encodeURIComponent(expected),{method:'PATCH',auth:true,prefer:'return=representation',body});
 if(!Array.isArray(rows)||rows.length!==1||rows[0].revision!==revision){checked=false;cloud=null;throw Error('Cloud copy changed. Check again; no automatic overwrite was performed.');}
 cloud=rows[0];preview=null;clearPassphrase();status('Encrypted checkpoint saved. On another device, sign in and restore it using the same passphrase.');
}
async function read(){
 const row=await readCloud();
 const backup=await decryptCheckpoint(row.envelope,passphrase(),session.user,row.revision);
 preview={backup:window.FolioBackupRestore.validateBackup(backup),revision:row.revision};
 clearPassphrase();status('Decrypted '+Object.keys(preview.backup.storage).length+' reading-state groups. Review and apply, or close without changing local data.');
}
async function apply(){
 if(!preview)throw Error('Decrypt a checkpoint first.');
 const current=await readCloud();if(current.revision!==preview.revision)throw Error('Cloud copy changed. Decrypt the new version first.');
 if(!confirm('Replace the supported reading state on this device with this cloud checkpoint? A local JSON backup download will be attempted first. Make sure you have a separate backup. Original cached files remain on this device.'))return;
 window.FolioPDFLibrary?.savePosition?.();window.FolioHtmlLibrary?.savePosition?.();
 if(!window.FolioBackupRestore.downloadBackup())throw Error('Could not create a local backup; restore cancelled.');
 if(!window.FolioBackupRestore.applyCheckpoint(preview.backup,SYNC_KEYS))throw Error('Restore could not be completed. Check your local JSON backup before trying again.');
 preview=null;status('Restored. Reloading the reader.');location.reload();
}
async function remove(){
 if(!checked||!cloud)throw Error('Check cloud status first.');
 if(!confirm('Delete this encrypted cloud checkpoint? This does not delete the account or local documents.'))return;
 const rows=await request(query()+'&revision=eq.'+encodeURIComponent(cloud.revision),{method:'DELETE',auth:true,prefer:'return=representation'});
 if(!Array.isArray(rows)||rows.length!==1){checked=false;cloud=null;throw Error('Cloud copy changed. Check again.');}
 cloud=null;preview=null;status('Cloud checkpoint deleted. Local reading data is unchanged.');
}
async function signOut(){
 try{if(session)await request('/auth/v1/logout?scope=local',{method:'POST',auth:true});}
 finally{clearSession();status('Signed out on this page. Local library and reading history remain on this browser.');}
}
document.querySelectorAll('[data-sync-open]').forEach(b=>b.addEventListener('click',open));
dialog.querySelectorAll('[data-sync-close]').forEach(b=>b.addEventListener('click',()=>dialog.close()));
dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
dialog.addEventListener('close',()=>{preview=null;clearPassphrase();$('syncCode').value='';});
$('syncEmailForm').addEventListener('submit',e=>{e.preventDefault();void run(sendCode);});
$('syncVerifyForm').addEventListener('submit',e=>{e.preventDefault();void run(verifyCode);});
for(const [id,action] of [['syncCheck',check],['syncSave',save],['syncRead',read],['syncApply',apply],['syncDelete',remove],['syncSignOut',signOut]])$(id).addEventListener('click',()=>void run(action));
render();
