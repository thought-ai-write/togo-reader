import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import {Readability} from '@mozilla/readability';
const markdown=new MarkdownIt({html:false,linkify:false,typographer:false});
const tags=['p','h1','h2','h3','h4','h5','h6','div','section','article','main','span','b','strong','i','em','u','s','del','sub','sup','br','blockquote','pre','code','ul','ol','li','table','thead','tbody','tfoot','tr','th','td','caption','figure','figcaption','img','a','hr'];
const config={ALLOWED_TAGS:tags,ALLOWED_ATTR:['alt','title','src','colspan','rowspan','start','value'],ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,FORBID_TAGS:['script','style','iframe','form','object','embed','svg','math','video','audio','input','button','link','meta','base']};
function safeFragment(html){
  const fragment=DOMPurify.sanitize(html,{...config,RETURN_DOM_FRAGMENT:true});
  for(const img of fragment.querySelectorAll('img')){
    const src=img.getAttribute('src')||'';
    // No imported page can load tracking pixels or external image requests.
    if(!/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(src)||src.length>2*1024*1024){
      const label=document.createElement('span');label.textContent=img.alt?'[Image: '+img.alt+']':'[External image omitted]';img.replaceWith(label);
    }
  }
  return fragment;
}
function blocksFromFragment(fragment){
  const blocks=[];
  const add=(type,node,extra={})=>{const text=node.textContent||'';if(!text.trim()&&!node.querySelector?.('img')&&type!=='image')return;blocks.push({id:'import-block-'+blocks.length,type,text,html:node.innerHTML||'',...extra});};
  function walk(node){
    if(node.nodeType===3){const text=node.textContent.trim();if(text)blocks.push({id:'import-block-'+blocks.length,type:'paragraph',text});return;}
    if(node.nodeType!==1&&node.nodeType!==11)return;
    const tag=node.nodeName.toLowerCase();
    if(/^h[1-6]$/.test(tag))add('heading',node,{level:Number(tag[1])});
    else if(tag==='p')add('paragraph',node);
    else if(tag==='pre')add('pre',node);
    else if(tag==='blockquote')add('blockquote',node);
    else if(tag==='li')add('list-item',node,{html:node.innerHTML});
    else if(tag==='ol'||tag==='ul')add('list',node,{html:node.outerHTML});
    else if(tag==='table')add('table',node,{html:node.outerHTML});
    else if(tag==='figcaption'||tag==='caption')add('caption',node);
    else if(tag==='img')add('image',node,{src:node.getAttribute('src'),alt:node.alt});
    else if(tag==='hr')blocks.push({id:'import-block-'+blocks.length,type:'separator',text:''});
    else if(node.childNodes.length){for(const child of node.childNodes)walk(child);}
  }
  walk(fragment);
  return blocks;
}
export function markdownBlocks(text){return blocksFromFragment(safeFragment(markdown.render(text)));}
export function htmlBlocks(html){return blocksFromFragment(safeFragment(html));}
export function articleBlocks(html){
  // Keep structure and title for Readability; strip resource URLs and active content first.
  const cleaned=DOMPurify.sanitize(html,{WHOLE_DOCUMENT:true,FORBID_TAGS:['script','style','iframe','form','object','embed','svg','math','video','audio','link','base','meta'],FORBID_ATTR:['src','srcset','poster','background','href','style','action','formaction']});
  const doc=new DOMParser().parseFromString(cleaned,'text/html');
  const parsed=new Readability(doc,{maxElemsToParse:30000}).parse();
  if(!parsed?.content)throw new Error('No article could be extracted. Save the page or paste its text instead.');
  return {title:parsed.title,author:parsed.byline||'',blocks:htmlBlocks(parsed.content)};
}
