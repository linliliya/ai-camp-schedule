'use strict';
const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {createRequire}=require('node:module');
const {chromium}=createRequire(path.resolve('local-sop/package.json'))('playwright-core');
const {createService}=require('./issue-service.cjs');const {GitHubClient,Journal,Problem}=require('./github-issue.cjs');
const executablePath=[process.env.LOCAL_SOP_CHROME,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome'].find(file=>file&&fs.existsSync(file));
assert.ok(executablePath,'Install Chrome/Edge or set LOCAL_SOP_CHROME');
const outputRoot=path.resolve('artifacts/web-rich-intake');fs.mkdirSync(outputRoot,{recursive:true});
const output=fs.mkdtempSync(path.join(outputRoot,'run-'));
console.log('Screenshots:',output);
async function verifyRecoveredDrafts(browser,base,request,backupText,issues){
  // One service has the original local journal, another only sees the same remote Issues.
  const other=createService({port:0,client:new GitHubClient({request,journal:new Map()})});
  try{
    await new Promise((resolve,reject)=>other.once('error',reject).listen(0,'127.0.0.1',resolve));
    for(const origin of [base,'http://127.0.0.1:'+other.address().port]){
      for(const scenario of origin===base?['edited','original','deleted']:['edited','original']){
        const edited=scenario==='edited';
        const context=await browser.newContext(),page=await context.newPage();
        page.setDefaultTimeout(12000);
        const errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        const removed=scenario==='deleted'?issues.shift():null;
        try{
          await page.goto(origin+'/issue-intake.html');
          await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');
          await page.locator('#open-drafts').click();
          await page.locator('#archive-file').setInputFiles({name:'saved.json',mimeType:'application/json',buffer:Buffer.from(backupText)});
          await page.locator('#draft-library-notice').filter({hasText:'已导入 1 份'}).waitFor();
          await page.locator('#close-drafts').click();
          await page.locator('.tiptap img').waitFor();
          if(edited){
            await page.locator('.tiptap').click();await page.keyboard.press('Control+End');
            await page.keyboard.press('Enter');await page.keyboard.insertText('恢复后修改的正文');
            await page.locator('#draft-status').filter({hasText:'已保存在本机'}).waitFor();
          }
          await page.locator('#submit-issue').click();
          if(edited||removed){
            await page.locator('#reconcile').click();
            // Both submit and reconcile say “已保留本稿”. Only the latter unlocks
            // the copy action after saving the reconciliation result to IndexedDB.
            await page.locator('#recover-draft:enabled').waitFor();
            assert.match(await page.locator('#intake-notice').innerText(),/已保留本稿.*另存新稿/);
            await page.reload();
            await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');
            await page.locator('.tiptap').filter({hasText:edited?'恢复后修改的正文':'旧稿'}).waitFor();
            assert.equal(await page.locator('.tiptap img').count(),1);
            assert.equal(await page.locator('#submit-issue').isDisabled(),true);
            await page.locator('#recover-draft').click();
            await page.locator('#draft-count').filter({hasText:'2'}).waitFor();
            assert.equal(await page.locator('.tiptap img').count(),1);
            await page.waitForFunction(()=>!document.getElementById('submit-issue').disabled);
          }else{
            await page.locator('#intake-notice').filter({hasText:'已提交 Issue #2'}).waitFor();
            assert.equal(await page.locator('#draft-count').innerText(),'0');
          }
          assert.deepEqual(errors,[]);
        }catch(error){
          console.error('Draft restore:',origin===base?'original journal':'fresh journal',scenario,errors,
            await page.locator('#submit-hint, #intake-notice').allTextContents().catch(()=>[]));
          throw error;
        }finally{if(removed)issues.unshift(removed);await context.close();}
      }
    }
  }finally{if(other.listening)await new Promise(resolve=>other.close(resolve));}
}
async function verifyMixedPaste(page){
  await page.evaluate(async()=>{
    const editor=document.querySelector('.tiptap');
    const send=data=>editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    const plain=new DataTransfer();
    plain.setData('text/plain','![截图](https://example.com/img(1).png) 重要要求 [参考](https://example.com/b) 结尾\n\n第二段（保留括号）');
    send(plain);
    const canvas=document.createElement('canvas');canvas.width=41;canvas.height=30;
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    const mixed=new DataTransfer();
    mixed.items.add(new File([blob],'示例.png',{type:'image/png'}));
    mixed.setData('text/html','<p>图片前文字</p><img src="cid:test"><p>图片后<a href="https://example.com/link">链接</a></p>');
    send(mixed);
  });
  await page.locator('#draft-status').filter({hasText:'已保存在本机'}).waitFor();
  await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');
  const text=await page.locator('.tiptap').innerText();
  for(const phrase of ['重要要求','参考','结尾','第二段（保留括号）','图片前文字','图片后','链接'])assert.ok(text.includes(phrase),phrase);
  assert.equal(await page.locator('.tiptap a[href="https://example.com/b"]').count(),1);
  assert.equal(await page.locator('.tiptap a[href="https://example.com/link"]').count(),1);
  await page.waitForFunction(()=>document.querySelector('.tiptap img')?.naturalWidth===41);
  await page.locator('.tiptap').click();await page.keyboard.press('Control+End');
  await page.evaluate(()=>{
    for(const [text,html] of [['- [x] 已处理\n- [ ] 待处理'],['## 正文\n\n说明 <product-name> 更新'],['另一份纯文本说明','<img src="cid:missing">']]){
      const data=new DataTransfer();data.setData('text/plain',text);
      if(html)data.setData('text/html',html);
      document.querySelector('.tiptap').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    }
  });
  await page.locator('#draft-status').filter({hasText:'已保存在本机'}).waitFor();
  await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');
  await page.locator('#intake-notice').filter({hasText:'原文'}).waitFor();
  await page.locator('.tiptap').click();await page.keyboard.press('Control+End');await page.keyboard.insertText('重新打开后追加');
  await page.locator('#draft-status').filter({hasText:'已保存在本机'}).waitFor();
  const saved=await page.evaluate(async()=>{
    const store=await window.IssueRichStore.Store.open();
    try{return {body:store.current.body,images:store.current.images.length};}finally{store.close();}
  });
  for(const phrase of ['重要要求','- [x] 已处理\n- [ ] 待处理','## 正文\n\n说明 <product-name> 更新','另一份纯文本说明','重新打开后追加'])assert.ok(saved.body.includes(phrase),phrase);
  assert.equal(saved.images,1);
}
async function verifyPartialBackup(browser,base){
  const context=await browser.newContext();
  try{
    await context.addInitScript(()=>{
      const drafts=['只读旧稿','正常甲','正常乙'].map((body,i)=>({id:'recovery-'+i,repo:'me/inbox',body,created:'2026-01-01',updated:i?'2026-01-01':1}));
      localStorage.setItem('camp-issue-notebook-v2',JSON.stringify({schema:2,repo:'me/inbox',activeId:drafts[0].id,drafts,records:[]}));
    });
    const page=await context.newPage();page.setDefaultTimeout(12000);
    await page.goto(base+'/issue-intake.html');await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');
    await page.locator('#recover-draft').click();await page.locator('#open-drafts').click();
    await page.locator('#export-drafts').click();
    await page.locator('#draft-library-notice').filter({hasText:/3 份.*1 份未导出.*只读旧稿/s}).waitFor();
    const downloaded=page.waitForEvent('download');
    await page.locator('#archive-downloads a').filter({hasText:'部分备份'}).click();
    const file=await downloaded;
    assert.match(file.suggestedFilename(),/部分备份/);
    const decoded=JSON.parse(fs.readFileSync(await file.path(),'utf8')).drafts;
    assert.equal(decoded.length,3);
    assert.ok(decoded.every(row=>row.id!=='recovery-0'));
    assert.equal(await page.locator('#draft-count').innerText(),'4');
  }finally{await context.close();}
}
// Each complete pass gets a fresh browser context and a fixture-only backend.
async function verify(iteration){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'camp-rich-browser-'));
  let failPost=false,posts=0;const issues=[{number:1,title:'手机提交的课程提醒补充',body:'课程提醒',created_at:'2026-10-28T03:00:00Z',state:'open',html_url:'https://github.com/me/inbox/issues/1'}],uploads=new Map();
  const request=async(method,endpoint,body)=>{
    if(endpoint==='/user')return {login:'me',id:1};
    if(endpoint==='/repos/me/inbox')return {full_name:'me/inbox',private:true,owner:{login:'me'},has_issues:true,default_branch:'main'};
    if(endpoint.includes('/contents/')){if(method==='GET'){if(uploads.has(endpoint))return uploads.get(endpoint);throw new Problem('missing',404);}const bytes=Buffer.from(body.content,'base64');uploads.set(endpoint,{sha:require('node:crypto').createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')});return {};}
    if(method==='POST'){posts++;if(failPost)throw Error('timeout');const issue={...body,number:issues.length+1,html_url:`https://github.com/me/inbox/issues/${issues.length+1}`,state:'open',created_at:new Date().toISOString()};issues.unshift(issue);return issue;}
    if(endpoint.includes('/issues?'))return issues;
    if(method==='GET'&&endpoint.startsWith('/repos/me/inbox/issues/')){
      const issue=issues.find(row=>row.number===Number(endpoint.split('/').at(-1)));
      if(!issue)throw new Problem('missing',404);
      return issue;
    }
    throw Error('Unexpected operation '+method+' '+endpoint);
  };
  const server=createService({port:0,siteOrigins:iteration===3?['http://127.0.0.1:8899']:[],client:new GitHubClient({request,journal:new Journal(temp)})});
  let browser,page;
  const errors=[];
  try{
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const base=`http://127.0.0.1:${server.address().port}`;
    browser=await chromium.launch({executablePath,headless:true});
    const context=await browser.newContext({viewport:iteration===2?{width:390,height:844}:{width:1280,height:960}});page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
    const navigationBase=iteration===3?'http://127.0.0.1:8899':base;
    if(iteration===3)for(const origin of ['http://127.0.0.1:8899','http://127.0.0.1:8902'])await context.route(origin+'/**',async route=>{const url=new URL(route.request().url()),response=await route.fetch({url:base+url.pathname+url.search});await route.fulfill({response});});
    await context.addInitScript(()=>{if(!localStorage.getItem('fixture-seeded')){localStorage.setItem('camp-issue-web-v1',JSON.stringify({repo:'me/inbox',body:'旧稿：第 3 周课程提醒'}));localStorage.setItem('fixture-seeded','1');}});
    const waitSaved=()=>page.locator('#draft-status').filter({hasText:'已保存在本机'}).waitFor();
    await page.goto(navigationBase+'/issue-intake.html');await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');
    await page.locator('.tiptap').filter({hasText:'旧稿'}).waitFor();
    await page.locator('.tiptap').click();await page.evaluate(()=>{const range=document.createRange();range.selectNodeContents(document.querySelector('.tiptap'));range.collapse(false);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});await page.keyboard.press('Enter');await page.keyboard.type('截图中的提醒需要保留原位置。');await waitSaved();
    await page.evaluate(async()=>{
      const canvas=document.createElement('canvas');canvas.width=520;canvas.height=170;const c=canvas.getContext('2d');c.fillStyle='#f3f5f8';c.fillRect(0,0,520,170);c.fillStyle='#3659b8';c.fillRect(20,20,4,130);c.fillStyle='#182230';c.font='22px Microsoft YaHei';c.fillText('第 3 周 · 课程提醒',45,63);c.font='16px Microsoft YaHei';c.fillStyle='#475467';c.fillText('课程更新后，在群里同步链接与作业说明。',45,110);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const data=new DataTransfer();data.items.add(new File([blob],'课程截图.png',{type:'image/png'}));document.querySelector('.tiptap').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    });
    await page.locator('.tiptap img').waitFor();await waitSaved();assert.match(await page.locator('#image-count').innerText(),/^1\/9/);
    await page.keyboard.press('Control+z');await page.waitForFunction(()=>document.getElementById('image-count').textContent.startsWith('0/9'));await page.keyboard.press('Control+Shift+z');await page.waitForFunction(()=>document.getElementById('image-count').textContent.startsWith('1/9'));await waitSaved();
    await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');await page.locator('.tiptap img').waitFor();assert(await page.locator('.tiptap img').evaluate(img=>img.complete&&img.naturalWidth===520));
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('camp-issue-web-v1')).body),'旧稿：第 3 周课程提醒');
    await page.evaluate(()=>{const data=new DataTransfer();data.setData('text/html','<p><strong>格式保留</strong>，含<a href="javascript:alert(1)">危险链接</a></p><script>window.__bad=true</script>');document.querySelector('.tiptap').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});await waitSaved();
    assert.equal(await page.locator('.tiptap strong').count(),1);assert.equal(await page.evaluate(()=>window.__bad),undefined);assert.equal(await page.locator('.tiptap a[href^="javascript"]').count(),0);
    await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));await page.screenshot({path:path.join(output,`compose-${iteration}.png`),fullPage:true});
    await page.locator('#open-drafts').click();const downloaded=page.waitForEvent('download');await page.locator('#export-drafts').click();const backup=await downloaded;const backupText=fs.readFileSync(await backup.path(),'utf8');assert.equal(JSON.parse(backupText).drafts[0].images.length,1);
    await page.locator('#archive-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(backupText)});await page.locator('#draft-library-notice').filter({hasText:'跳过 1 份重复稿'}).waitFor();await page.locator('#close-drafts').click();
    const restoreContext=await browser.newContext();const restored=await restoreContext.newPage();await restored.goto(base+'/issue-intake.html');await restored.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');await restored.locator('#open-drafts').click();await restored.locator('#archive-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(backupText)});await restored.locator('#draft-library-notice').filter({hasText:'已导入 1 份'}).waitFor();await restored.locator('#close-drafts').click();await restored.locator('.tiptap img').waitFor();assert.equal(await restored.locator('.tiptap img').evaluate(img=>img.naturalWidth),520);
    await restored.locator('#open-drafts').click();const corrupt=JSON.parse(backupText);corrupt.drafts[0].images[0].sha256='broken';await restored.locator('#archive-file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(corrupt))});await restored.locator('#draft-library-notice').filter({hasText:'校验失败'}).waitFor();await restored.locator('#close-drafts').click();assert.equal(await restored.locator('.tiptap img').count(),1);await restoreContext.close();assert.equal(posts,0,'backup operations never submit');
    await page.locator('#open-drafts').click();await page.locator('#new-draft').click();await page.waitForFunction(()=>document.querySelector('.tiptap').isContentEditable&&!document.getElementById('draft-library').open);await page.locator('.tiptap').click();await page.keyboard.press('Control+z');assert.equal(await page.locator('.tiptap img').count(),0);assert.equal((await page.locator('.tiptap').innerText()).trim(),'');await page.locator('.tiptap').fill('第二份草稿，图片独立。');await waitSaved();assert.equal(await page.locator('.tiptap img').count(),0);
    await page.locator('#open-drafts').click();await page.locator('.draft-select').filter({hasText:'旧稿'}).click();await page.locator('.tiptap img').waitFor();await page.waitForFunction(()=>!document.getElementById('submit-issue').disabled);
    await page.locator('#open-records').click();await page.locator('#record-list').filter({hasText:'手机提交的课程提醒补充'}).waitFor();await page.locator('#close-records').click();
    const pagesBeforeSubmit=context.pages().length;await page.locator('#submit-issue').click();await page.locator('#intake-notice').filter({hasText:'已提交 Issue #2'}).waitFor();assert.equal(posts,1);assert.equal(context.pages().length,pagesBeforeSubmit);assert.equal(await page.locator('.tiptap img').count(),0);assert.equal(uploads.size,1);
    if(iteration===1){
      await verifyRecoveredDrafts(browser,base,request,backupText,issues);
      assert.equal(posts,1,'restores never post a duplicate');
      assert.equal(uploads.size,1,'restores never upload a duplicate');
      console.log('PASS: original and fresh journals, restored attachments, edited and unchanged drafts, deleted remote Issue, reload and safe copy.');
    }
    await page.locator('#open-records').click();await page.locator('#record-list').filter({hasText:'#2'}).waitFor();await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));await page.screenshot({path:path.join(output,`history-${iteration}.png`),fullPage:true});await page.locator('#close-records').click();
    await page.locator('#open-drafts').click();await page.locator('.draft-select').filter({hasText:'第二份草稿'}).click();await page.waitForFunction(()=>!document.getElementById('submit-issue').disabled);
    failPost=true;await page.locator('#submit-issue').click();await page.locator('#reconcile').waitFor();await page.waitForFunction(()=>!document.getElementById('reconcile').disabled);assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'),'false');
    await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');await page.locator('#reconcile').click();await page.locator('#intake-notice').filter({hasText:'未找到这份稿件'}).waitFor();assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'),'true');failPost=false;
    await page.evaluate(()=>{window.__put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException('quota','QuotaExceededError');};});await page.locator('.tiptap').fill('保存失败时，当前文字不能消失。');await page.locator('#draft-status').filter({hasText:'未能保存'}).waitFor();assert.match(await page.locator('.tiptap').innerText(),/不能消失/);assert.equal(await page.locator('#submit-issue').isDisabled(),true);
    await page.evaluate(()=>{IDBObjectStore.prototype.put=window.__put;});await page.locator('#recover-draft').click();await waitSaved();assert.match(await page.locator('.tiptap').innerText(),/不能消失/);
    const other=await context.newPage();await other.goto(navigationBase+'/issue-intake.html');await other.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');
    await page.locator('.tiptap').fill('窗口一已保存的内容');await waitSaved();await other.locator('.tiptap').fill('窗口二不能覆盖窗口一');await other.locator('#draft-status').filter({hasText:'未能保存'}).waitFor();await other.locator('#recover-draft').click();await other.locator('#draft-status').filter({hasText:'已保存在本机'}).waitFor();await other.locator('#open-drafts').click();await other.locator('.draft-select').filter({hasText:'窗口一已保存'}).waitFor();await other.locator('.draft-select').filter({hasText:'窗口二不能覆盖'}).waitFor();
    if(iteration===1){
      const recovery=await browser.newContext();await recovery.addInitScript(()=>localStorage.setItem('camp-issue-web-v1',JSON.stringify({repo:'me/not-accessible',body:''})));const repair=await recovery.newPage();await repair.goto(base+'/issue-intake.html');await repair.waitForFunction(()=>document.documentElement.dataset.intakeReady==='true');await repair.locator('#issue-repo').fill('https://github.com/me/inbox.git/');await repair.locator('#save-repo').click();await repair.locator('#connection-state').filter({hasText:'me/inbox'}).waitFor();assert.equal(await repair.locator('#repository-settings').getAttribute('open'),null);
      await verifyMixedPaste(repair);await recovery.close();
      await verifyPartialBackup(browser,base);
      console.log('PASS: repository URL, mixed HTML and image, links, literal text and task lists after editing and reload, partial backup download.');
    }
    assert.deepEqual(errors,[]);console.log(`PASS ${iteration}: paste, rich text, migration, image restore/undo, independent drafts/undo, direct submit, real-source history, uncertain retry, save failure, conflicting tabs${iteration===3?', legacy preview CORS bridge':''}.`);
  }catch(error){
    if(page&&!page.isClosed()){
      console.error('Browser diagnostics:',errors,await page.locator('body').innerText().catch(()=>''));
      await page.screenshot({path:path.join(output,`failure-${iteration}.png`),fullPage:true}).catch(()=>{});
    }
    throw error;
  }
  finally{
    try{await browser?.close();}
    finally{
      if(server.listening)await new Promise(resolve=>server.close(resolve));
      assert.equal(path.dirname(path.resolve(temp)),path.resolve(os.tmpdir()));
      fs.rmSync(temp,{recursive:true,force:true});
    }
  }
}
(async()=>{for(let i=1;i<=3;i++)await verify(i);})().catch(error=>{console.error(error);process.exitCode=1;});
