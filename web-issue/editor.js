import {Editor,Node as TiptapNode,createDocument} from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import {Markdown} from '@tiptap/markdown';
import {TableKit} from '@tiptap/extension-table';
// Text that Markdown would discard or reinterpret stays editable without adding fences or escapes.
const OriginalText=TiptapNode.create({
  name:'originalText',group:'block',content:'text*',marks:'',code:true,defining:true,
  renderHTML:()=>['pre',{'data-original-text':'true'},0],
  renderMarkdown:node=>(node.content||[]).map(child=>child.text||'').join(''),
});
const literal=text=>({type:'originalText',content:text?[{type:'text',text}]:[]});
const needsLiteral=text=>/^\s*(?:[-+*]|\d+[.)])\s+\[[ xX]\](?:\s|$)|<[^<>\s][^<>\n]*>/m.test(text);
export function makeEditor(element,{body='',images=[],onUpdate,onFiles,onWarning}){
  let urls=new Map(),suspended=false,originalMode=false;
  const Picture=Image.extend({
    addAttributes(){return {...this.parent?.(),src:{default:null,parseHTML:node=>{const src=node.getAttribute('src')||'';return /^camp-image:[A-Za-z0-9-]+$/.test(src)?src:null;}}};},
    renderHTML({HTMLAttributes}){const id=(HTMLAttributes.src||'').replace('camp-image:','');return ['img',{...HTMLAttributes,src:urls.get(id)||'',alt:HTMLAttributes.alt||'截图',loading:'lazy'}];},
  });
  const imageNode=row=>({type:'image',attrs:{src:'camp-image:'+row.id,alt:'截图'}});
  function originalBlocks(text,rows){
    // Preserve isolated local images as image nodes. Unusual inline references remain visible text.
    const images=new Map(rows.map(row=>[row.id,row])),blocks=[],lines=[];
    function flush(){if(lines.length)blocks.push(literal(lines.splice(0).join('\n\n')));}
    for(const block of text.split('\n\n')){
      const match=block.match(/^!\[截图\]\(camp-image:([A-Za-z0-9-]+)\)$/);
      const row=match&&images.get(match[1]);
      if(!row){lines.push(block);continue;}
      flush();blocks.push(imageNode(row));
    }
    flush();return blocks;
  }
  function prepareFiles(selected){
    const rows=onFiles(selected);
    for(const row of rows)urls.set(row.id,URL.createObjectURL(row.blob));
    return rows;
  }
  function insertFiles(selected){
    if(!editor.isEditable)return;
    try{
      const rows=prepareFiles(selected);
      if(rows.length)editor.chain().focus().insertContent(rows.map(imageNode)).run();
    }catch(error){onWarning(error.message);}
  }
  function paste(view,event){
    if(!editor.isEditable)return true;
    const clipboard=event.clipboardData,files=[...(clipboard?.files||[])];
    const html=clipboard?.getData('text/html')||'',text=clipboard?.getData('text/plain')||'';
    const markdown=/^\s*(#{1,6}\s|[-*]\s|\x60{3}|\|.+\||\*\*)|!\[[^\]\n]*\](?:\(|\[)/m.test(text);
    const verbatim=needsLiteral(text);
    if(!files.length&&!html&&!markdown&&!verbatim)return false;
    event.preventDefault();
    const warnings=[],before=editor.state.doc;
    let rows=[],missing=0,plain=text;
    try{rows=prepareFiles(files);}catch(error){warnings.push(error.message);}
    const pending=rows.slice();
    function missingImage(alt){
      missing++;
      return alt?'（图片未导入，请粘贴原图「'+alt+'」）':'（图片未导入，请粘贴原图）';
    }
    function safeMarkdown(node,parent){
      if(node.type==='image'){
        const inline=['paragraph','heading'].includes(parent);
        if(!inline&&pending.length)return imageNode(pending.shift());
        const label=pending.length?'（见下方原图）':missingImage(node.attrs?.alt);
        const replacement={type:'text',text:label};
        return inline?replacement:{type:'paragraph',content:[replacement]};
      }
      if(node.content)node.content=node.content.map(child=>safeMarkdown(child,node.type));
      return node;
    }
    function textContent(){
      if(!text)return [];
      if(verbatim){
        warnings.push('为保留特殊标记，已按原文粘贴。');
        return [literal(text)];
      }
      if(markdown)return safeMarkdown(editor.markdown.parse(text)).content||[];
      return text.split(/\r?\n/).map(line=>({type:'paragraph',content:line?[{type:'text',text:line}]:[]}));
    }
    function htmlContent(){
      const template=document.createElement('template');
      template.innerHTML=html;
      const doc=template.content;
      doc.querySelectorAll('script,style,iframe,object,embed,svg,math,form,input,button,video,audio').forEach(node=>node.remove());
      const htmlText=doc.textContent.trim();
      if(!plain)plain=htmlText;
      doc.querySelectorAll('*').forEach(node=>{
        const alt=node.getAttribute('alt');
        for(const attribute of [...node.attributes]){
          if(attribute.name!=='href'||!/^https?:\/\//i.test(attribute.value))node.removeAttribute(attribute.name);
        }
        if(node.localName==='img'){
          const row=pending.shift();
          if(!row)node.replaceWith(document.createTextNode(missingImage(alt)));
          else{node.setAttribute('src','camp-image:'+row.id);node.setAttribute('alt','截图');}
        }
      });
      const parsed=createDocument(template.innerHTML,editor.schema);
      if(!htmlText&&text.trim()){
        // Some clipboard sources put only an image in HTML, with all captions in text/plain.
        const images=doc.querySelector('img')||missing?parsed.toJSON().content:[];
        return [...textContent(),...images];
      }
      if(!parsed.textContent.trim()&&htmlText)throw Error('HTML 内容未能解析');
      return parsed.toJSON().content||[];
    }
    function insert(nodes){
      if(!nodes.length)return false;
      // Validate the whole fragment before dispatch. Never commit a partial paste and then retry it.
      editor.schema.nodeFromJSON({type:'doc',content:nodes}).check();
      return editor.commands.insertContent(nodes,{errorOnInvalidContent:true});
    }
    suspended=true;
    try{
      const nodes=html&&!verbatim?htmlContent():textContent();
      if(!insert([...nodes,...pending.map(imageNode)])&&plain)throw Error('无法插入排版');
    }catch{
      if(before.eq(editor.state.doc)){
        try{
          if(!insert([...(plain?[literal(plain)]:[]),...rows.map(imageNode)]))throw Error('无可粘贴的内容');
          warnings.push('未能保留原排版，已按原文粘贴，请核对图片。');
        }catch{
          // A schema or command failure must not silently consume the only copy of clipboard text.
          if(plain){
            view.dispatch(view.state.tr.insertText(plain));
            warnings.push('已插入原文，请检查排版并重新添加图片。');
          }else warnings.push('粘贴失败，请保留原图并使用“添加图片”。');
        }
      }
    }finally{suspended=false;}
    if(!before.eq(editor.state.doc))onUpdate();
    if(missing)warnings.push(missing+' 张外部图片未导入，请直接粘贴原图或点击“添加图片”。');
    if(warnings.length)onWarning(warnings.join(' '));
    return true;
  }
  const editor=new Editor({element,extensions:[StarterKit.configure({link:{openOnClick:false,HTMLAttributes:{rel:'noopener noreferrer',target:'_blank'}}}),Markdown,TableKit,Picture,OriginalText],content:'',
    editorProps:{attributes:{'aria-label':'图文记录编辑区',spellcheck:'false'},
      handlePaste:paste,
      handleDrop(view,event){
        const files=[...(event.dataTransfer?.files||[])];
        if(!files.length)return false;
        event.preventDefault();
        const pos=view.posAtCoords({left:event.clientX,top:event.clientY});
        if(pos)editor.commands.setTextSelection(pos.pos);
        insertFiles(files);return true;
      },
    },onUpdate(){if(!suspended)onUpdate();},
  });
  function setPictures(rows){const ids=new Set(rows.map(row=>row.id));for(const [id,url]of urls)if(!ids.has(id)){URL.revokeObjectURL(url);urls.delete(id);}for(const row of rows)if(!urls.has(row.id))urls.set(row.id,URL.createObjectURL(row.blob));}
  function set(body,rows){
    suspended=true;
    try{
      setPictures(rows);
      originalMode=needsLiteral(body);
      if(!originalMode){
        try{
          const parsed=editor.markdown.parse(body);
          if(body.trim()){
            const doc=editor.schema.nodeFromJSON(parsed);
            doc.check();
            if(!doc.textContent.trim()&&!doc.content.size)throw Error('解析后正文为空');
          }
          if(editor.commands.setContent(parsed,{emitUpdate:false}))return;
        }catch{/* Show the original input below, preserving local image references. */}
      }
      originalMode=true;
      editor.commands.setContent(originalBlocks(body,rows),{emitUpdate:false,errorOnInvalidContent:true});
    }finally{suspended=false;}
  }
  set(body,images);
  return {editor,set,body:()=>editor.getMarkdown(),images:rows=>rows.filter(row=>editor.getMarkdown().includes(`camp-image:${row.id}`)),
    insertFiles,get originalMode(){return originalMode;},
    destroy(){editor.destroy();for(const url of urls.values())URL.revokeObjectURL(url);},
  };
}
