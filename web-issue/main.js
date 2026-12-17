import {makeEditor} from './editor.js';
import {exportDrafts,importDrafts,additions,backupSelection,validDraftDates,MAX_ARCHIVE_BYTES} from './archive.js';
const $=id=>document.getElementById(id);
const prefix=location.pathname.startsWith('/ai-camp-schedule/')?'/ai-camp-schedule':'';
const apiBase=['http://127.0.0.1:8899','http://localhost:8899'].includes(location.origin)?'http://127.0.0.1:8902/api/issue/':prefix+'/api/issue/';
let store,current,rich,editorDraft='',pool=[],session=null,target=null,busy=false,dirty=false,saveError=false,queue=Promise.resolve();
let historyView=null,editVersion=0,connectionVersion=0;
const date=value=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function notify(text){$('intake-notice').textContent=text;$('intake-notice').hidden=!text;}
function problem(error){saveError=true;$('draft-status').textContent='草稿未能保存，请保留当前输入';$('recover-draft').hidden=false;notify(error.message||'操作未完成，请保留原文。');update();}
function enqueue(action){const job=queue.then(action);queue=job.catch(()=>{});return job;}
async function api(route,{method='GET',body}={}){
  let response;try{response=await fetch(apiBase+route,{method,credentials:'same-origin',headers:{...(session?{'X-Camp-CSRF':session.csrf}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(method==='POST'?240000:90000)});}catch{const error=Error(method==='POST'?'连接中断，请先核对提交结果，图文草稿仍保留。':'本机服务未连接。请双击项目中的“启动本地网站”，再检查连接。');error.uncertain=method==='POST';throw error;}
  let data;try{data=await response.json();}catch{const error=Error(method==='POST'?'提交回执未能读取，请先核对结果；图文草稿仍保留。':'本机服务未连接。请使用“启动本地网站”打开，图文草稿仍可保留。');error.uncertain=method==='POST';throw error;}
  if(!response.ok){const error=Error(data.error||'GitHub 操作未完成。');error.uncertain=data.uncertain;error.canCopy=data.canCopy===true;throw error;}return data;
}
function update(){
  if(!current)return;
  const invalidDate=!validDraftDates(current),locked=busy||current.uncertain||invalidDate;
  $('draft-count').textContent=store.count;$('image-count').textContent=`${current.images.length}/9 · 每张不超过 10 MB`;$('character-count').textContent=`${rich?.editor.getText().length||0} 字`;
  $('submit-issue').disabled=locked||!!current.needsCopy||!target||target.repo.toLowerCase()!==current.repo.toLowerCase()||!current.body.trim()||saveError;
  $('submit-issue').textContent=busy?'正在处理…':'提交 Issue';$('reconcile').hidden=!current.uncertain;$('reconcile').disabled=busy||!session;
  for(const id of ['open-drafts','clear-draft','connect-local','open-records','export-drafts','import-drafts','new-draft'])$(id).disabled=busy;
  for(const id of ['issue-repo','save-repo','add-images'])$(id).disabled=locked;
  $('recover-draft').disabled=busy||current.uncertain;
  if(rich&&rich.editor.isEditable===!!locked)rich.editor.setEditable(!locked,false);
  for(const button of document.querySelectorAll('.editor-toolbar button,.editor-toolbar select'))button.disabled=locked;
  $('submit-hint').textContent=current.uncertain?'上次提交结果尚未确认，请先核对。暂时锁定本稿内容。':
    invalidDate?'日期异常的旧稿可以另存，原稿会保留。':
    current.needsCopy?'当前稿与原提交不一致，请核对后另存新稿。':
    busy?'正在处理图文草稿，请保留此页面。':
    target?`图文将提交到 ${target.repo}。`:'草稿留在本机，连接并保存仓库后即可直接提交。';
}
function save(){
  if(!store||!current)return Promise.reject(Error('草稿未准备好。'));
  if(!validDraftDates(current))return queue;
  const snapshot=structuredClone(current),version=editVersion;return enqueue(async()=>{await store.save(snapshot);if(version===editVersion)dirty=false;saveError=false;$('draft-status').textContent=dirty?'正在保存图文草稿…':'图文草稿已保存在本机';update();});
}
function changed(){editVersion++;current.body=rich.body();current.images=rich.images(pool);dirty=true;$('draft-status').textContent='正在保存图文草稿…';update();save().catch(problem);}
function installEditor(){
  rich?.destroy();$('rich-editor').replaceChildren();rich=makeEditor($('rich-editor'),{body:current.body,images:pool,onUpdate:changed,onFiles:files,onWarning:notify});editorDraft=current.id;
  rich.editor.on('selectionUpdate',()=>{for(const button of document.querySelectorAll('[data-command]'))button.setAttribute('aria-pressed',String(rich.editor.isActive(button.dataset.command)));});
}
function load(){
  current=store.current;
  pool=[...current.images];
  if(editorDraft!==current.id)installEditor();else rich.set(current.body,pool);
  $('issue-repo').value=store.repo;
  dirty=false;saveError=false;
  const damaged=!validDraftDates(current);
  $('draft-status').textContent=damaged?'旧稿日期异常，已只读打开':'图文草稿已保存在本机';
  $('recover-draft').hidden=(!damaged&&!current.needsCopy)||current.uncertain;
  notify(damaged?'这份旧稿的日期异常。请先核对内容，再另存新稿。原稿会保留。':
    rich.originalMode?'为保留特殊标记，已按原文打开。若看到本机图片标识，请保留整段标识。':'');
  update();
}
async function transition(action){
  if(busy)return false;
  busy=true;update();
  try{await save();await enqueue(action);load();return true;}
  catch(error){problem(error);return false;}
  finally{busy=false;update();}
}
async function connect(){
  const ticket=++connectionVersion,repo=current.repo;
  const stale=()=>ticket!==connectionVersion||repo!==current.repo;
  $('connection-state').textContent='正在检查本机 GitHub…';session=null;target=null;update();
  try{
    const connected=await api('session');
    if(stale())return;
    session=connected;
    $('connection-state').textContent=`已连接 · ${session.login}`;
    if(repo){
      const checked=await api('repository?'+new URLSearchParams({repo}));
      if(stale())return;
      target=checked;
      $('connection-state').textContent=`已连接 · ${session.login} · ${target.repo}`;
    }
  }catch(error){if(stale())return;$('connection-state').textContent=error.message;}
  $('repository-settings').open=!target;
  update();
}
async function saveRepository(){
  if(busy||current.uncertain||!validDraftDates(current))return;
  try{
    const raw=$('issue-repo').value,value=window.IssueIntake.repository(raw),id=current.id;
    if(!session)await connect();
    if(!session)throw Error('请先连接本机 GitHub。');
    const ticket=++connectionVersion;
    const checked=await api('repository?'+new URLSearchParams({repo:value}));
    if(ticket!==connectionVersion||current.id!==id||$('issue-repo').value!==raw||busy)return;
    if(current.repo&&current.repo.toLowerCase()!==checked.repo.toLowerCase()&&(current.body.trim()||current.images.length)){
      throw Error('当前稿已绑定其他仓库，请先存下这条，再从空白草稿更换仓库。');
    }
    if(!await transition(()=>store.setRepo(checked.repo)))return;
    target=checked;
    $('connection-state').textContent=`已连接 · ${session.login} · ${target.repo}`;
    $('repository-settings').open=false;
    notify(`提交到 ${target.repo}`);update();
  }catch(error){notify(error.message);}
}
function files(selected){
  if(busy||current.uncertain||!validDraftDates(current))return [];
  const rows=[...selected];
  if(current.images.length+rows.length>9)throw Error('每条记录最多 9 张原图，可以另记一条。');
  for(const file of rows){
    if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)||file.size<1||file.size>10000000)throw Error('请选择 PNG、JPG、WebP 或 GIF，每张不超过 10 MB。');
  }
  const added=rows.map(file=>({id:crypto.randomUUID(),name:file.name||'截图',mime:file.type,blob:file}));
  pool.push(...added);
  return added;
}
function listItem(title,meta,url){const item=document.createElement('article');item.className='library-item';const strong=document.createElement('strong');strong.textContent=title;const text=document.createElement('span');text.textContent=meta;item.append(strong,text);if(url&&/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/issues\/[1-9][0-9]*$/.test(url)){const a=document.createElement('a');a.href=url;a.textContent='查看 Issue ↗';a.target='_blank';a.rel='noopener noreferrer';item.append(a);}return item;}
function renderDrafts(){
  $('draft-list').replaceChildren();
  for(const draft of store.drafts){
    const stamp=validDraftDates(draft)?date(draft.updated):'日期异常，可只读恢复';
    const item=listItem(window.IssueRichStore.title(draft.body),`${stamp} · ${draft.images.length} 张图 · ${draft.repo||'未选择仓库'}${draft.uncertain?' · 结果待核对':''}${draft.id===current.id?' · 当前稿':''}`);
    const button=document.createElement('button');
    button.type='button';button.className='draft-select';button.append(...item.childNodes);
    button.onclick=async()=>{
      if(await transition(async()=>{await store.select(draft.id);$('draft-library').close();target=null;}))await connect();
    };
    $('draft-list').append(button);
  }
  if(!$('draft-list').children.length)$('draft-list').textContent='还没有其他草稿，直接记下一条吧。';
}
function renderHistory(view){
  const {rows,nextPage,checked,loading,repo}=view;
  $('record-list').replaceChildren();
  const seen=new Set();
  for(const row of rows){
    if(seen.has(row.number))continue;
    seen.add(row.number);
    const status=row.state==='closed'?'GitHub 已关闭':row.state==='submitted'?'本机提交回执':'GitHub 开放中';
    $('record-list').append(listItem(`#${row.number} ${row.title}`,`${date(row.created)} · ${status}`,row.url));
  }
  if(!rows.length)$('record-list').textContent=repo?'当前仓库暂无已读取的提交记录。':'请选择仓库后查看记录。';
  $('more-records').hidden=!nextPage;
  $('more-records').disabled=loading;
  $('refresh-records').disabled=loading||!repo;
  $('record-state').textContent=!repo?'':loading?'正在读取 GitHub…':checked?`最近刷新：${date(checked)}（北京时间）`:'尚未读取 GitHub，以下为本机记录。';
}
async function history(reset=true){
  const repo=current.repo,key=repo.toLowerCase();
  // Every refresh owns a new view. Late responses from an earlier dialog must not paint this one.
  if(reset){
    const cached=store.state.history[key]?.entries||[];
    const local=store.state.records.filter(row=>row.state==='submitted'&&row.repo.toLowerCase()===key);
    const rows=repo?[...cached,...local].filter(row=>row.repo?.toLowerCase()===key).sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)):[];
    historyView={repo,rows,checked:'',nextPage:null,loading:false};
    $('record-library-notice').hidden=true;
  }
  const view=historyView;
  if(!repo){renderHistory(view);return;}
  if(view.loading||!reset&&!view.nextPage)return;
  const stale=()=>historyView!==view||current.repo!==repo;
  view.loading=true;renderHistory(view);
  try{
    if(!session)throw Error('尚未连接本机 GitHub。');
    const result=await api('history?'+new URLSearchParams({repo,page:reset?1:view.nextPage}));
    if(stale())return;
    if(result.repo?.toLowerCase()!==key||result.entries.some(row=>row.repo?.toLowerCase()!==key))throw Error('返回的仓库不符，请重新检查连接。');
    view.rows=reset?result.entries:[...view.rows,...result.entries];
    view.nextPage=result.nextPage;view.checked=result.checked;
    const value={entries:view.rows,checked:view.checked,nextPage:view.nextPage};
    await enqueue(()=>{if(!stale())return store.cache(repo,value);});
  }catch(error){
    if(stale())return;
    $('record-library-notice').textContent=error.message+' 已保留现有缓存。';
    $('record-library-notice').hidden=false;
  }finally{
    view.loading=false;
    if(!stale())renderHistory(view);
  }
}
async function finish(receipt,submitted){
  if(submitted.version!==editVersion||submitted.id!==current.id)throw Error('提交期间原稿已变化，已保留当前稿。请核对提交结果。');
  await enqueue(()=>store.receipt(receipt,submitted.id));
  load();notify(`已提交 Issue #${receipt.number}。其他草稿保留。`);
  const a=document.createElement('a');
  a.textContent=' 查看记录 ↗';a.href=receipt.url;a.target='_blank';a.rel='noopener noreferrer';
  $('intake-notice').append(a);
}
function base64(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(Error('本机图片未能读取，原稿保留。'));
    reader.readAsDataURL(blob);
  });
}
async function submissionSnapshot(){
  const {id,repo,body,images}=current,version=editVersion;
  const payload={id,repo,body,images:[]};
  for(const row of images)payload.images.push({id:row.id,mime:row.mime,data:await base64(row.blob)});
  if(version!==editVersion||id!==current.id)throw Error('原稿已变化，请检查后重试。');
  return {id,version,payload};
}
async function submit(){
  if(busy||current.uncertain||current.needsCopy||!validDraftDates(current))return;
  busy=true;update();
  try{
    await save();
    if(window.IssueIntake.repository($('issue-repo').value).toLowerCase()!==current.repo.toLowerCase())throw Error('仓库输入已变化，请先保存仓库。');
    if(!target||target.repo.toLowerCase()!==current.repo.toLowerCase()||!session)throw Error('请先检查连接并保存仓库。');
    const submitted=await submissionSnapshot();
    // Persist the lock before sending. Closing the tab must never turn an unknown result into a retry.
    current.uncertain=true;
    await save();update();
    const result=await api('submit',{method:'POST',body:submitted.payload});
    try{await finish(result.receipt,submitted);}
    catch(error){error.uncertain=true;throw error;}
  }catch(error){
    current.uncertain=!!error.uncertain;
    if(error.canCopy)current.needsCopy=true;
    try{await save();}catch(failure){problem(failure);}
    if(error.canCopy)$('recover-draft').hidden=false;
    notify(error.message);
  }finally{busy=false;update();}
}
async function reconcile(){
  if(busy||!current.uncertain)return;
  busy=true;update();
  try{
    const submitted=await submissionSnapshot();
    const result=await api('reconcile',{method:'POST',body:submitted.payload});
    if(result.receipt)await finish(result.receipt,submitted);
    else if(result.canRetry===true){
      current.uncertain=false;
      if(!validDraftDates(current))$('recover-draft').hidden=false;
      await save();
      notify('已完整核对，未找到这份稿件。可以再次点击提交。');
    }else throw Error('未能确认提交结果，已保留草稿。');
  }catch(error){
    if(error.canCopy){
      current.uncertain=false;current.needsCopy=true;
      $('recover-draft').hidden=false;
      try{await save();}catch(failure){problem(failure);}
    }
    notify(error.message);
  }finally{busy=false;update();}
}
function clearDownloads(){
  for(const link of $('archive-downloads').querySelectorAll('a'))URL.revokeObjectURL(link.href);
  $('archive-downloads').replaceChildren();
}
function archiveNotice(text){
  $('draft-library-notice').textContent=text;$('draft-library-notice').hidden=false;
}
async function exportBackups(){
  if(busy)return;
  busy=true;update();clearDownloads();
  const links=[];
  try{
    await save();
    const drafts=store.drafts;
    if(!drafts.length)throw Error('没有需要备份的草稿。');
    const {groups,skipped}=await backupSelection(drafts);
    const available=drafts.length-skipped.length;
    const stamp=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    for(const [i,group] of groups.entries()){
      const text=await exportDrafts(group),a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));
      a.download=(skipped.length?'营期草稿-部分备份-':'营期草稿-')+stamp+(groups.length>1?'-'+(i+1)+'-of-'+groups.length:'')+'.json';
      a.textContent=(skipped.length?'下载部分备份':'下载')+'第 '+(i+1)+' 卷（'+group.length+' 稿）';
      a.className='text-button';links.push(a);
    }
    if(skipped.length){
      const details=skipped.map(({draft,reason})=>'「'+window.IssueRichStore.title(draft.body)+'」'+reason);
      const summary=available?'仅可备份 '+available+' 份，另有 '+skipped.length+' 份未导出。请点下方链接下载可用稿。':'未生成备份，'+skipped.length+' 份均未导出。';
      archiveNotice(summary+' 未导出的原稿仍在本机。\n'+details.join('\n'));
      $('archive-downloads').append(...links);
    }else if(links.length===1){
      links[0].click();setTimeout(()=>URL.revokeObjectURL(links[0].href),30000);
      archiveNotice('图文备份已生成并通过回读校验，请妥善保存下载文件。');
    }else{
      $('archive-downloads').append(...links);
      archiveNotice('已分为 '+links.length+' 个备份文件，均已校验。请逐一下载并妥善保管，恢复时逐个导入。');
    }
  }catch(error){
    for(const link of links)URL.revokeObjectURL(link.href);
    archiveNotice(error.message);
  }finally{busy=false;update();}
}
async function importBackup(){
  const file=$('archive-file').files[0];$('archive-file').value='';
  if(!file||busy)return;
  busy=true;update();clearDownloads();
  try{
    if(file.size>MAX_ARCHIVE_BYTES)throw Error('备份超过 150 MB，请核对文件。');
    await save();
    const decoded=await importDrafts(await file.text()),rows=await additions(store.state.drafts,decoded);
    await enqueue(()=>store.mergeDrafts(rows));
    load();target=null;await connect();renderDrafts();
    archiveNotice(`已导入 ${rows.length} 份草稿，跳过 ${decoded.length-rows.length} 份重复稿。没有提交到 GitHub。`);
  }catch(error){archiveNotice(error.message+' 当前草稿仍保留。');}
  finally{busy=false;update();}
}
async function start(){
  try{
    store=await window.IssueRichStore.Store.open();current=store.current;pool=[...current.images];
    load();
    $('issue-form').onsubmit=event=>event.preventDefault();$('connect-local').onclick=connect;
    $('save-repo').onclick=saveRepository;
    $('add-images').onclick=()=>$('image-files').click();
    $('image-files').onchange=()=>{rich.insertFiles($('image-files').files);$('image-files').value='';};
    $('submit-issue').onclick=submit;$('reconcile').onclick=reconcile;
    $('copy-body').onclick=async()=>{try{await navigator.clipboard.writeText(current.body);notify(current.images.length?'正文已复制；截图仍在本机草稿，提交时会一同上传。':'正文已复制。');}catch{notify('剪贴板未能写入，请在编辑区选中文字复制。');}};
    $('open-drafts').onclick=async()=>{try{await save();renderDrafts();$('draft-library').showModal();}catch(error){problem(error);}};
    $('close-drafts').onclick=()=>$('draft-library').close();$('new-draft').onclick=()=>transition(async()=>{await store.newDraft();$('draft-library').close();});
    $('export-drafts').onclick=exportBackups;
    $('import-drafts').onclick=()=>$('archive-file').click();
    $('archive-file').onchange=importBackup;
    $('draft-library').onclose=()=>{clearDownloads();$('draft-library-notice').hidden=true;};
    $('clear-draft').onclick=()=>$('confirm-clear').showModal();
    $('cancel-clear').onclick=()=>$('confirm-clear').close();
    $('confirm-clear-button').onclick=async()=>{
      if(await transition(async()=>{await store.clear();$('confirm-clear').close();}))notify('当前稿已清空，其他草稿保留。');
    };
    $('recover-draft').onclick=async()=>{
      if(busy||current.uncertain)return;
      busy=true;update();
      try{
        const value=structuredClone(current);
        await enqueue(()=>store.recover(value));
        load();notify('当前输入已另存新稿，原稿和其他窗口的内容均保留。');
      }catch(error){problem(error);}
      finally{busy=false;update();}
    };
    $('open-records').onclick=()=>{
      $('records-repo').textContent=current.repo||'尚未选择仓库';$('all-records').hidden=!current.repo;
      $('record-library').showModal();$('record-library-notice').hidden=true;$('old-record-list').replaceChildren();
      const legacy=store.state.records.filter(row=>row.state!=='submitted'&&row.repo.toLowerCase()===current.repo.toLowerCase());$('old-records').hidden=!legacy.length;
      for(const row of legacy)$('old-record-list').append(listItem(row.title,`${date(row.created)} · ${row.state==='linked'?'本人关联，未核验':'已打开 GitHub，待核对'}`,row.state==='linked'?row.url:undefined));
      $('all-records').href=`https://github.com/${current.repo}/issues`;void history(true);
    };
    $('close-records').onclick=()=>$('record-library').close();$('refresh-records').onclick=()=>history(true);$('more-records').onclick=()=>history(false);
    $('block-type').onchange=()=>{const value=$('block-type').value;const chain=rich.editor.chain().focus();(value==='paragraph'?chain.setParagraph():chain.toggleHeading({level:Number(value)})).run();};
    for(const button of document.querySelectorAll('[data-command]'))button.onclick=()=>{const command=button.dataset.command,chain=rich.editor.chain().focus();if(command==='link'){$('link-url').value=rich.editor.getAttributes('link').href||'';$('link-error').textContent='';$('link-dialog').showModal();return;}
      const methods={bold:'toggleBold',italic:'toggleItalic',bulletList:'toggleBulletList',orderedList:'toggleOrderedList',blockquote:'toggleBlockquote',codeBlock:'toggleCodeBlock',undo:'undo',redo:'redo'};if(command==='table')chain.insertTable({rows:3,cols:2,withHeaderRow:true}).run();else chain[methods[command]]().run();};
    $('cancel-link').onclick=()=>$('link-dialog').close();$('save-link').onclick=()=>{const value=$('link-url').value.trim();try{const url=new URL(value);if(!['https:','http:'].includes(url.protocol))throw Error();rich.editor.chain().focus().extendMarkRange('link').setLink({href:url.href}).run();$('link-dialog').close();}catch{$('link-error').textContent='请填写 http 或 https 链接。';}};
    window.addEventListener('beforeunload',event=>{if(dirty||saveError||busy){event.preventDefault();event.returnValue='';}});
    const task=new URLSearchParams(location.search).get('task');if(task&&task.length<=4000){await store.newDraft();current=store.current;current.body=task;await store.save(current);load();historyReplace();}
    await connect();document.documentElement.dataset.intakeReady='true';
  }catch(error){$('rich-editor').textContent='图文草稿未能打开，原数据未覆盖。';$('draft-status').textContent='未能读取草稿';notify(error.message);}
}
function historyReplace(){window.history.replaceState(null,'',location.pathname);}
void start();
