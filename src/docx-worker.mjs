import mammoth from 'mammoth';
self.onmessage=async event=>{
  try{
    const result=await mammoth.convertToHtml({arrayBuffer:event.data},{externalFileAccess:false,includeEmbeddedStyleMap:false});
    if(result.value.length>8*1024*1024)throw new Error('Converted Word document exceeds the output limit.');
    self.postMessage({ok:true,html:result.value,warnings:result.messages.length});
  }catch(error){self.postMessage({ok:false,error:String(error?.message||error)});}
};
