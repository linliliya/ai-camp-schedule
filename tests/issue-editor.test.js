'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {IDBFactory}=require('fake-indexeddb');
const {GitHubClient,Problem}=require('../scripts/github-issue.cjs');

const read=name=>fs.readFileSync(require.resolve('../'+name),'utf8');
const draft=(id,repo,body)=>({id,repo,body,updated:'2026-10-27T00:00:00Z',created:'2026-10-27T00:00:00Z'});
const first=draft('first-draft','me/first','甲'),second=draft('other-draft','me/second','乙');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=','base64');
const pause=()=>new Promise(resolve=>setImmediate(resolve));
async function until(predicate){
  const deadline=Date.now()+4000;
  while(!predicate()){
    if(Date.now()>deadline)throw Error('Timed out: '+predicate);
    await pause();
  }
}
function mockGitHub(){
  const issues=[];
  const request=async(method,path,payload)=>{
    if(path==='/user')return {login:'me',id:1};
    const name=path.match(/^\/repos\/(me\/(?:first|second))$/)?.[1];
    if(name)return {owner:{login:'me'},private:true,has_issues:true,default_branch:'main',full_name:name};
    if(path.includes('/issues?'))return path.includes('/first/')?issues:[];
    if(method==='GET'&&path.startsWith('/repos/me/first/issues/')){
      const result=issues.find(row=>row.number===Number(path.split('/').at(-1)));
      if(!result)throw new Problem('deleted',404);
      return result;
    }
    if(method==='POST'){
      const row={...payload,number:issues.length+1,html_url:'https://github.com/me/first/issues/'+(issues.length+1),created_at:new Date().toISOString(),state:'open'};
      issues.unshift(row);return row;
    }
    throw Error('Unexpected fixture request '+path);
  };
  return {issues,client:new GitHubClient({request,journal:new Map()})};
}
// Run the shipped bundle, using a fresh in-memory origin and fixture-only transport for every test.
async function workspace(t,drafts,client=mockGitHub().client){
  const dom=new JSDOM(read('issue-intake.html'),{runScripts:'outside-only',url:'http://127.0.0.1:8902/issue-intake.html',pretendToBeVisual:true});
  const w=dom.window,doc=w.document;
  t.after(()=>w.close());
  Object.assign(w,{indexedDB:new IDBFactory(),structuredClone,TextEncoder,TextDecoder,Blob,File});
  Object.defineProperty(w,'crypto',{value:crypto});
  w.URL.createObjectURL=URL.createObjectURL.bind(URL);
  w.URL.revokeObjectURL=URL.revokeObjectURL.bind(URL);
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  w.fetch=async(endpoint,opt)=>{
    const url=new URL(endpoint,w.location.href),route=url.pathname.split('/').at(-1),repo=url.searchParams.get('repo');
    const data=opt.body?JSON.parse(opt.body):{};
    try{
      const body=await ({
        session:()=>client.session(),repository:()=>client.repository(repo),
        history:()=>client.history(repo),submit:()=>client.submit(data),
        reconcile:()=>client.reconcile(data.repo,data.id,data)
      })[route]();
      return {ok:true,json:async()=>body};
    }catch(e){return {ok:false,json:async()=>({error:e.message,uncertain:e.uncertain,canCopy:e.canCopy})};}
  };
  w.localStorage.setItem('camp-issue-notebook-v2',JSON.stringify({schema:2,repo:drafts[0].repo,activeId:drafts[0].id,drafts,records:[]}));
  for(const script of doc.querySelectorAll('script[src]'))w.eval(read(script.getAttribute('src')));
  const $=id=>doc.getElementById(id);
  await until(()=>doc.documentElement.dataset.intakeReady==='true');
  const view=async()=>{
    const store=await w.IssueRichStore.Store.open();
    try{return store.drafts;}finally{store.close();}
  };
  const openDraft=async title=>{
    await $('open-drafts').onclick();
    const selected=[...doc.querySelectorAll('.draft-select')].find(el=>el.textContent.includes(title));
    assert.ok(selected);await selected.onclick();
  };
  const paste=async({text='',html='',files=[]})=>{
    const element=doc.querySelector('.tiptap');
    const event=new w.Event('paste',{bubbles:true,cancelable:true});
    event.clipboardData={files,getData:type=>type==='text/plain'?text:type==='text/html'?html:''};
    element.dispatchEvent(event);
    await until(()=>$('draft-status').textContent.includes('已保存在本机'));
  };
  return {$,view,openDraft,paste,doc};
}

test('an edited restored draft survives submission, reconciliation and a fresh ID copy',async t=>{
  const {client,issues}=mockGitHub();
  await client.submit({...first,images:[]});
  const {$,view}=await workspace(t,[{...first,body:'恢复后另外修改的内容'}],client);
  await $('submit-issue').onclick();
  assert.equal($('reconcile').hidden,false);
  await $('reconcile').onclick();
  assert.doesNotMatch($('intake-notice').textContent,/已提交 Issue/);
  assert.equal((await view())[0].body,'恢复后另外修改的内容');
  assert.equal($('recover-draft').hidden,false);
  await $('recover-draft').onclick();
  const copies=await view();
  assert.equal(copies.length,2);
  assert.equal(new Set(copies.map(row=>row.id)).size,2);
  assert.ok(copies.every(row=>row.body==='恢复后另外修改的内容'));
  assert.equal(issues.length,1);
  await $('submit-issue').onclick();
  assert.equal(issues.length,2);
  assert.equal((await view()).length,1);
});
test('a failed attempt followed by a changed retry offers a usable separate draft',async t=>{
  const {client}=mockGitHub(),request=client.request;
  client.request=async(method,...args)=>{if(method==='POST')throw Error('timeout');return request(method,...args);};
  const {$,doc,view}=await workspace(t,[first],client);
  await $('submit-issue').onclick();await $('reconcile').onclick();
  doc.querySelector('.tiptap').editor.commands.setContent('核对后的修改');
  await $('submit-issue').onclick();
  assert.match($('intake-notice').textContent,/另存新稿/);
  assert.equal($('recover-draft').hidden,false);
  await $('recover-draft').onclick();
  assert.equal((await view()).length,2);
});
test('deleting the remote Issue cannot turn a restored copy into a local success',async t=>{
  const {client,issues}=mockGitHub();
  await client.submit({...first,images:[]});
  issues.length=0;
  const {$,view}=await workspace(t,[first],client);
  await $('submit-issue').onclick();
  assert.equal($('reconcile').hidden,false);
  assert.equal((await view())[0].body,first.body);
  await $('reconcile').onclick();
  assert.equal((await view())[0].body,first.body);
  assert.equal($('recover-draft').hidden,false);
  assert.doesNotMatch($('intake-notice').textContent,/已提交 Issue/);
  assert.equal(issues.length,0);
});
test('the live repository field accepts GitHub URLs and rejects other domains',async t=>{
  const {$}=await workspace(t,[draft('empty-note','','')]);
  $('issue-repo').value='https://example.com/me/first';
  await $('save-repo').onclick();
  assert.equal($('repository-settings').open,true);
  $('issue-repo').value='https://github.com/me/first.git/';
  await $('save-repo').onclick();
  assert.equal($('issue-repo').value,'me/first');
  assert.equal($('repository-settings').open,false);
});
test('switching drafts during a slow history request cannot show the previous repository',async t=>{
  const {client}=mockGitHub();
  await client.submit({...first,images:[]});
  const {$,openDraft}=await workspace(t,[first,second,draft('no-repo-id','','无仓库')],client);
  $('open-records').click();
  await until(()=>$('record-list').textContent.includes('甲'));
  await until(()=>!$('refresh-records').disabled);
  const history=client.history.bind(client);
  const delayed=Promise.withResolvers();
  client.history=async repo=>{if(repo===first.repo)await delayed.promise;return history(repo);};
  $('refresh-records').click();$('close-records').click();
  await openDraft('乙');$('open-records').click();
  assert.equal($('records-repo').textContent,second.repo);
  assert.doesNotMatch($('record-list').textContent,/甲/);
  delayed.resolve();
  await until(()=>!$('refresh-records').disabled);
  await pause();
  assert.doesNotMatch($('record-list').textContent,/甲/);
  $('close-records').click();await openDraft('无仓库');$('open-records').click();
  assert.equal($('records-repo').textContent,'尚未选择仓库');
  assert.doesNotMatch($('record-list').textContent,/甲/);
});
test('mixed Markdown keeps surrounding links, nested parentheses and paragraphs after reopening',async t=>{
  const {paste,view,$}=await workspace(t,[{...first,body:''}]);
  await paste({text:'前文 ![截图](https://example.com/a(1).png) 重要要求 [参考](https://example.com/b) 结尾\n\n第二段（含括号）'});
  const {body}= (await view())[0];
  assert.match(body,/前文.*重要要求.*\[参考\]\(https:\/\/example\.com\/b\).*结尾/s);
  assert.match(body,/第二段（含括号）/);
  assert.match($('intake-notice').textContent,/图片.*未导入/);
});
test('a clipboard with both HTML and a screenshot keeps its text, link and original bytes',async t=>{
  const {paste,view}=await workspace(t,[{...first,body:''}]);
  const file=new File([png],'截图.png',{type:'image/png'});
  await paste({files:[file],html:'<p>截图前说明</p><img src="cid:shot"><p>截图后<a href="https://example.com/b">链接</a></p>'});
  const row=(await view())[0];
  assert.match(row.body,/截图前说明.*camp-image:.*截图后.*链接/s);
  assert.equal(row.images.length,1);
  assert.deepEqual(Buffer.from(await row.images[0].blob.arrayBuffer()),png);
});
for(const text of ['- [x] 已处理\n- [ ] 待处理','## 正文\n\n说明 <product-name> 更新']){
  test('pasting unsupported Markdown preserves the literal source and old text: '+text.split('\n')[0],async t=>{
    const {paste,view,doc,$,openDraft}=await workspace(t,[{...first,body:'旧稿'},second]);
    await paste({text});
    const original=(await view()).find(row=>row.id===first.id).body;
    assert.ok(original.includes('旧稿'));
    assert.ok(original.includes(text),original);
    assert.match($('intake-notice').textContent,/原文/);
    await openDraft('乙');await openDraft('旧稿');
    assert.ok(doc.querySelector('.tiptap').editor.getText().includes(text));
  });
}
test('a Markdown parser error falls back to literal content in the same draft',async t=>{
  const {paste,view,doc}=await workspace(t,[{...first,body:'旧稿'}]);
  const editor=doc.querySelector('.tiptap').editor;
  editor.markdown.parse=()=>{throw Error('fixture parser failure');};
  await paste({text:'## 标题\n\n必须保留'});
  const row=(await view())[0];
  assert.ok(row.body.includes('旧稿')&&row.body.includes('必须保留'));
});
test('image-only HTML must not take precedence over the clipboard text',async t=>{
  const {paste,view}=await workspace(t,[{...first,body:'旧稿'}]);
  await paste({text:'文字版本里的说明\n请别漏掉',html:'<p><img src="cid:image"></p>'});
  const row=(await view())[0];
  for(const key of ['文字版本里的说明','请别漏掉','旧稿','图片未导入'])assert.ok(row.body.includes(key),row.body);
});
test('editing a migrated draft with markup-like placeholders keeps the source and displays a warning',async t=>{
  const body='## 使用方式\n\n显示 <product-name> 之类的占位符\n\n核心说明';
  const {doc,$,view,openDraft}=await workspace(t,[{...first,body},second]);
  assert.match($('intake-notice').textContent,/原文/);
  const editor=doc.querySelector('.tiptap').editor;
  assert.ok(editor.getText().includes('<product-name>'));
  editor.commands.setTextSelection(editor.state.doc.content.size-1);
  editor.commands.insertContent('补充文字');
  await until(()=>$('draft-status').textContent.includes('已保存在本机'));
  const stored=(await view()).find(row=>row.id===first.id);
  assert.ok(stored.body.includes(body));
  assert.ok(stored.body.includes('补充文字'));
  await openDraft('乙');await openDraft('使用方式');
  assert.ok(doc.querySelector('.tiptap').editor.getText().includes('<product-name>'));
});
test('importing and editing a task list with an existing screenshot retains its bytes and position',async t=>{
  const {exportDrafts}=require('../web-issue/archive.js');
  const {doc,$,view}=await workspace(t,[{...first,body:''}]);
  const body='- [x] 已处理\n- [ ] 待处理\n\n![截图](camp-image:image-test-123)\n\n显示 <product-name>';
  const archive=await exportDrafts([{...first,id:'import-literal-list',body,uncertain:false,images:[
    {id:'image-test-123',name:'截图.png',mime:'image/png',blob:new Blob([png],{type:'image/png'})}
  ]}]);
  await $('open-drafts').onclick();
  Object.defineProperty($('archive-file'),'files',{value:[new File([archive],'valid.json')]});
  await $('archive-file').onchange();$('close-drafts').click();
  assert.equal(doc.querySelectorAll('.tiptap img').length,1);
  const editor=doc.querySelector('.tiptap').editor;
  editor.commands.setTextSelection(editor.state.doc.content.size-1);
  editor.commands.insertContent('补充说明');
  await until(()=>$('draft-status').textContent.includes('已保存在本机'));
  const saved=(await view())[0];
  assert.ok(saved.body.includes(body),saved.body);
  assert.equal(saved.images.length,1);
  assert.deepEqual(Buffer.from(await saved.images[0].blob.arrayBuffer()),png);
});
test('invalid historical dates offer read-only recovery without changing the original',async t=>{
  const {$,doc,view}=await workspace(t,[{...first,updated:1},second]);
  assert.equal(doc.querySelector('.tiptap').getAttribute('contenteditable'),'false');
  assert.equal($('recover-draft').hidden,false);
  await $('recover-draft').onclick();
  assert.equal(doc.querySelector('.tiptap').getAttribute('contenteditable'),'true');
  const rows=await view();
  assert.equal(rows.filter(row=>row.body==='甲').length,2);
  assert.equal(rows.find(row=>row.id===first.id).updated,1);
});
test('201 drafts give two readable backup downloads, and a bad restore preserves every draft',async t=>{
  const {resolveObjectURL}=require('node:buffer');
  const {importDrafts}=require('../web-issue/archive.js');
  const drafts=Array.from({length:201},(_,i)=>draft('bulk-draft-'+i,'me/first','短稿 '+i));
  const {$,view}=await workspace(t,drafts);
  await $('open-drafts').onclick();await $('export-drafts').onclick();
  const links=[...$('archive-downloads').querySelectorAll('a')];
  assert.equal(links.length,2);
  const parts=await Promise.all(links.map(link=>resolveObjectURL(link.href).text()));
  const restored=await Promise.all(parts.map(text=>importDrafts(text)));
  assert.deepEqual(restored.map(rows=>rows.length),[200,1]);
  assert.equal(new Set(restored.flat().map(row=>row.id)).size,201);
  const broken=JSON.parse(parts[0]);
  broken.drafts[0].id='incoming-record';
  broken.drafts[1].updated=1;
  Object.defineProperty($('archive-file'),'files',{value:[new File([JSON.stringify(broken)],'broken.json')]});
  await $('archive-file').onchange();
  assert.match($('draft-library-notice').textContent,/日期异常/);
  const persisted=await view();
  assert.equal(persisted.length,201);
  assert.ok(!persisted.some(row=>row.id==='incoming-record'));
});
test('a 55,001-character note is retained when the export cannot pass restore limits',async t=>{
  const {$,view}=await workspace(t,[{...first,body:'甲'.repeat(55001)}]);
  await $('open-drafts').onclick();await $('export-drafts').onclick();
  assert.match($('draft-library-notice').textContent,/第 1 份.*55,000/);
  assert.equal($('archive-downloads').children.length,0);
  assert.equal((await view())[0].body.length,55001);
});
test('a recovered old draft and healthy drafts can be exported separately from damaged originals',async t=>{
  const {resolveObjectURL}=require('node:buffer');
  const {importDrafts}=require('../web-issue/archive.js');
  const drafts=[{...first,body:'原来的坏日期稿',updated:1},second,draft('healthy-third','me/first','第三稿'),draft('overlong-draft','me/first','超长记录\n'+'甲'.repeat(55001))];
  const {$,view}=await workspace(t,drafts);
  await $('recover-draft').onclick();
  await $('open-drafts').onclick();await $('export-drafts').onclick();
  const link=$('archive-downloads').querySelector('a');
  assert.ok(link);
  assert.match(link.download,/部分/);
  const notice=$('draft-library-notice').textContent;
  assert.match(notice,/3 份.*2 份/);
  assert.ok(notice.includes('原来的坏日期稿')&&notice.includes('超长记录'));
  const usable=await importDrafts(await resolveObjectURL(link.href).text());
  assert.deepEqual(usable.map(row=>row.body).sort(),['原来的坏日期稿','乙','第三稿'].sort());
  const original=await view();
  assert.equal(original.length,5);
  assert.equal(original.find(row=>row.id===first.id).updated,1);
});
