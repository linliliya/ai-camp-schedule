export const MAX_ARCHIVE_BYTES=150000000;
const MAX_DRAFTS=200,MAX_BODY=55000,MAX_IMAGE_BYTES=10000000;
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9-]{8,100}$/.test(value);
const hash=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
const byteLength=text=>new Blob([text]).size;

function validDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)||!Number.isFinite(Date.parse(value)))return false;
  const day=value.slice(0,10);
  return new Date(day).toISOString().slice(0,10)===day;
}
export const validDraftDates=row=>validDate(row.created)&&validDate(row.updated);

function checkMetadata(row,ids,index){
  const label='第 '+(index+1)+' 份草稿';
  if(!row||!validId(row.id)||ids.has(row.id)||typeof row.body!=='string'||typeof row.repo!=='string'||
    (row.repo&&!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(row.repo))||['.','..'].includes(row.repo.split('/')[1])||
    !Array.isArray(row.images)||row.images.length>9||typeof row.uncertain!=='boolean')throw Error(label+'的标识、仓库或图片信息异常。');
  if(!validDraftDates(row))throw Error(label+'的日期异常，请先核对原稿。');
  if(row.body.length>MAX_BODY)throw Error(label+'超过 55,000 字符，请先拆分，原稿仍保留。');
  ids.add(row.id);
}
function signature(bytes,mime){
  return mime==='image/png'&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)||
    mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255||
    mime==='image/gif'&&/^GIF8[79]a$/.test(String.fromCharCode(...bytes.slice(0,6)))||
    mime==='image/webp'&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
}
async function imageRecord(image){
  const bytes=new Uint8Array(await image.blob.arrayBuffer());
  if(bytes.length<1||bytes.length>MAX_IMAGE_BYTES||!signature(bytes,image.mime))throw Error('备份包含无法识别的图片，请保留原稿并检查。');
  let binary='';
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  return {id:image.id,name:image.name||'截图',mime:image.mime,data:btoa(binary),sha256:await hash(bytes)};
}
function decodeImage(data){
  const binary=atob(data),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}
function metadata(draft,images){
  return {id:draft.id,repo:draft.repo,body:draft.body,created:draft.created,updated:draft.updated,uncertain:!!draft.uncertain,...(draft.needsCopy===true?{needsCopy:true}:{}),images};
}
function checkImageId(image,ids){
  if(!image||!validId(image.id)||ids.has(image.id)||typeof image.name!=='string'||image.name.length>500)throw Error('图片名称或标识异常。');
  ids.add(image.id);
}
function checkReferences(row,ids,index){
  for(const match of row.body.matchAll(/camp-image:([A-Za-z0-9-]+)/g)){
    if(!ids.has(match[1]))throw Error('第 '+(index+1)+' 份草稿引用的截图缺失。');
  }
}
// Only the explicit partial-backup UI uses this preflight. Import stays all-or-nothing.
export async function backupSelection(drafts){
  const usable=[],skipped=[],ids=new Set();
  for(const [index,row] of drafts.entries()){
    try{
      checkMetadata(row,ids,index);
      const imageIds=new Set();
      for(const image of row.images){
        checkImageId({...image,name:image.name||'截图'},imageIds);
        const blob=image.blob;
        if(!blob||blob.size<1||blob.size>MAX_IMAGE_BYTES||!signature(new Uint8Array(await blob.slice(0,12).arrayBuffer()),image.mime)){
          throw Error('第 '+(index+1)+' 份草稿的原图无法读取，请核对附件。');
        }
      }
      checkReferences(row,imageIds,index);
      usable.push(row);
    }catch(error){skipped.push({draft:row,reason:error.message});}
  }
  return {groups:draftVolumes(usable),skipped};
}
// Count the encoded bytes before loading images. Keep an allowance for the JSON envelope and commas.
export function draftVolumes(drafts){
  const volumes=[],ids=new Set();
  let rows=[],size=256;
  for(const [i,draft] of drafts.entries()){
    checkMetadata(draft,ids,i);
    const images=draft.images.map(image=>({id:image.id,name:image.name||'截图',mime:image.mime,data:'',sha256:'0'.repeat(64)}));
    const bytes=byteLength(JSON.stringify(metadata(draft,images)))+1+draft.images.reduce((sum,image)=>sum+4*Math.ceil(image.blob.size/3),0);
    if(rows.length&&(rows.length===MAX_DRAFTS||size+bytes>MAX_ARCHIVE_BYTES)){
      volumes.push(rows);rows=[];size=256;
    }
    if(size+bytes>MAX_ARCHIVE_BYTES)throw Error('第 '+(i+1)+' 份草稿超过 150 MB，请先拆分。');
    size+=bytes;rows.push(draft);
  }
  if(rows.length)volumes.push(rows);
  return volumes;
}
export async function exportDrafts(drafts){
  if(!drafts.length)throw Error('没有需要备份的草稿。');
  if(drafts.length>MAX_DRAFTS)throw Error('每个文件最多 200 份草稿，请分批导出。');
  const rows=[],ids=new Set();
  for(const [i,draft] of drafts.entries()){
    checkMetadata(draft,ids,i);
    const images=[];
    for(const image of draft.images)images.push(await imageRecord(image));
    rows.push(metadata(draft,images));
  }
  const text=JSON.stringify({format:'camp-issue-drafts',version:1,exportedAt:new Date().toISOString(),drafts:rows});
  // A download is only offered once this version can read it back, including image references.
  await importDrafts(text);
  return text;
}
export async function importDrafts(text){
  if(typeof text!=='string'||byteLength(text)>MAX_ARCHIVE_BYTES)throw Error('备份超过 150 MB 或无法读取。');
  let archive;
  try{archive=JSON.parse(text);}catch{throw Error('备份不是完整的 JSON 文件。');}
  if(archive?.format!=='camp-issue-drafts'||archive.version!==1||!Array.isArray(archive.drafts))throw Error('备份格式或版本不支持。');
  if(archive.drafts.length>MAX_DRAFTS)throw Error('每个文件最多 200 份草稿，未导入任何内容。');
  const ids=new Set(),rows=[];
  for(const [i,row] of archive.drafts.entries()){
    checkMetadata(row,ids,i);
    const images=[],imageIds=new Set();
    for(const image of row.images){
      checkImageId(image,imageIds);
      if(typeof image.data!=='string'||image.data.length>13333336||image.data.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(image.data))throw Error('图片数据异常，未导入任何内容。');
      const bytes=decodeImage(image.data);
      if(bytes.length<1||bytes.length>MAX_IMAGE_BYTES||!signature(bytes,image.mime)||await hash(bytes)!==image.sha256)throw Error('图片校验失败，未导入任何内容。');
      images.push({id:image.id,name:image.name,mime:image.mime,blob:new Blob([bytes],{type:image.mime})});
    }
    checkReferences(row,imageIds,i);
    rows.push(metadata(row,images));
  }
  return rows;
}
export async function additions(existing,incoming){
  const fingerprint=async draft=>JSON.stringify({repo:draft.repo.toLowerCase(),body:draft.body,uncertain:draft.uncertain,images:await Promise.all(draft.images.map(async image=>({id:image.id,mime:image.mime,sha256:await hash(await image.blob.arrayBuffer())})))});
  const result=[];for(const row of incoming){const old=existing.find(d=>d.id===row.id);if(old){if(await fingerprint(old)!==await fingerprint(row))throw Error('同一份草稿存在不同内容，已停止导入；现有草稿未覆盖。');}else result.push(row);}return result;
}
