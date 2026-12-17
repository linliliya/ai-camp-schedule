'use strict';
// Run from the project root after npm --prefix local-sop ci. A fresh browser and
// mocked auth/RPC keep this check independent of real teams and saved drafts.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createRequire}=require('node:module');
const {chromium}=createRequire(path.resolve(__dirname,'../local-sop/package.json'))('playwright-core');
const executablePath=[process.env.LOCAL_SOP_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(f=>f&&fs.existsSync(f));
assert(executablePath,'Set LOCAL_SOP_CHROME to Chrome or Edge');
const site='https://camp-check.invalid/';
const assets=new Set(['index.html','config.js','cloud.js','data.js','task-scripts-data.js','task-scripts.js','prompt-library.js']);
async function openPage(browser,width,height,errors){
  const page=await browser.newPage({viewport:{width,height},timezoneId:'Asia/Shanghai',isMobile:width<=900,hasTouch:width<=900});
  page.setDefaultTimeout(5000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url()),file=url.pathname.slice(1);
    if(url.origin+'/'===site && assets.has(file))
      return route.fulfill({body:fs.readFileSync(file),contentType:file==='index.html'?'text/html; charset=utf-8':'text/javascript; charset=utf-8'});
    return route.fulfill({body:'',contentType:file.endsWith('.css')?'text/css':'text/javascript'});
  });
  await page.addInitScript(()=>{
    const camps=['2026-09-27','2026-11-01','2026-11-29'].map((open_date,i)=>({
      id:'camp-'+i,program:'ai',term:i+3,open_date,skips:[],exam_week:6,version:1
    }));
    const tasks=[];
    const client={
      auth:{getSession:async()=>({data:{session:{user:{id:'mock',email:'test@example.test'}}}}),
        onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
      channel:()=>({on(){return this},subscribe(){return this}}),removeChannel(){},
      async rpc(name,p){
        if(name==='schedule_snapshot')return {data:structuredClone({camps,tasks})};
        if(name==='set_schedule_task'){
          let task=tasks.find(t=>t.task_key===p.p_task_key&&t.camp_id===p.p_camp_id);
          if(!task)tasks.push(task={task_key:p.p_task_key,camp_id:p.p_camp_id,version:0});
          task.completed=p.p_completed;task.version++;
          return {data:{...task}};
        }
        if(name==='save_schedule_camp'){
          const camp={id:'new',version:1,program:p.p_program,term:p.p_term,open_date:p.p_open_date,skips:p.p_skips,exam_week:p.p_exam_week};
          camps.push(camp);return {data:{...camp}};
        }
        throw Error(name);
      }
    };
    window.supabase={createClient:()=>client};
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.lastCopy=text;}}});
  });
  await page.clock.setFixedTime(new Date('2026-12-16T10:00:00+08:00'));
  await page.goto(site+'index.html');
  await page.locator('#camp-3').waitFor();
  return page;
}

async function metrics(page){
  return page.evaluate(()=>{
    const rects=selector=>Array.from(document.querySelectorAll(selector),el=>el.getBoundingClientRect());
    const visible=r=>r.height>0&&r.top>=0&&r.bottom<=innerHeight;
    const boxes=rects('.today-sec .ckb');
    return {size:[innerWidth,innerHeight],first:Math.round(boxes[0].top),box:boxes[0].width,
      boxesVisible:boxes.filter(visible).length,
      currentSharedVisible:rects('.td-shared .task:not(:has(.task-late))').filter(visible).length,
      overflow:document.documentElement.scrollWidth-innerWidth};
  });
}

async function checkDashboard(page,width,height){
  const $=selector=>page.locator(selector);
  const mobile=width<=900;
  const result=await metrics(page);
  assert.equal(result.overflow,0);
  assert(result.first<height,'first task outside screen');
  assert(result.box>=(mobile?32:16));
  if(width===390){
    assert(result.first<=271,'first check pushed down');
    assert.equal(result.currentSharedVisible,3,'Wednesday work must precede overdue tasks');
  }
  if(width===1366)assert(result.boxesVisible>=7,'desktop lost visible checks');
  assert(await page.getByRole('button',{name:'提示词库'}).isVisible());
  assert.equal(await $('.group-reminder .share-topic:visible').count(),mobile?1:3);
  assert(await $('.group-reminder [aria-current=date]').isVisible());
  assert(await $('.group-reminder a').isVisible());
  assert(await $('.share-alert').isVisible());
  assert(await $('.td-shared .task-late').count()>0);
  assert.equal(await $('.syncbar').isVisible(),!mobile);
  if(mobile){
    for(const id of ['td-late','td-camps']){
      await $('.td-jumps [aria-controls="'+id+'"]').press('Enter');
      assert(await $('#'+id).evaluate(el=>document.activeElement===el && el.getBoundingClientRect().top<innerHeight));
      await page.keyboard.press('Tab');
      assert(await page.evaluate(()=>document.activeElement.matches('.ckb')));
    }
    await $('.group-reminder .mobile-toggle').tap();
    assert.equal(await $('.group-reminder .share-topic:visible').count(),3);
    await $('#setup-entry-2').click();
    await $('#agent-setup[open]').waitFor();
    await page.keyboard.press('Escape');
    await $('.group-reminder .mobile-toggle').click();
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await $('.syncbar.offline').waitFor();
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await $('.syncbar').waitFor({state:'hidden'});
  }

  // Both the per-camp control and whole-group control must still write.
  const task=$('.td-shared .task').first();
  const chips=task.locator('.td-scopes button');
  assert(await chips.count()>=2);
  await chips.first().click();
  await task.locator('.ckb[aria-pressed=mixed]').waitFor();
  assert.equal(await task.locator('.td-scopes [aria-pressed=true]').count(),1);
  await task.locator('.ckb').press('Space');
  await task.locator('.ckb[aria-pressed=true]').waitFor();
  assert.equal(await task.locator('.td-scopes [aria-pressed=true]').count(),await chips.count());
  if(mobile){
    await task.locator('.ckb').scrollIntoViewIfNeeded();
    const {x,y,height}=await task.locator('.ckb').boundingBox();
    // The touch area extends past the drawn box.
    await page.touchscreen.tap(x-3,y+height/2);
    await task.locator('.ckb[aria-pressed=false]').waitFor();
  }
  if(mobile)await $('.hdr .mobile-toggle').click();
  assert(await $('.legend').isVisible());
  assert(await $('.syncbar').isVisible());
  assert(await $('#add-camp').isVisible());
  if(mobile){
    await page.evaluate(()=>{legacy.local=[{term:20,openDate:'2027-01-03',skips:[]}];render();});
    await $('#import-camps').tap();
    await $('.import-list').waitFor();
    await page.keyboard.press('Escape');
    assert(await $('#import-camps').evaluate(el=>el===document.activeElement));
  }
  return result;
}

async function checkForm(page,width,height){
  const $=selector=>page.locator(selector);
  const active=()=>page.evaluate(()=>document.activeElement.id);
  const saveBottom=async()=>{
    const box=await $('#camp-save').boundingBox();
    assert(box && box.y>=0 && box.y+box.height<=page.viewportSize().height);
    await $('#camp-save').click({trial:true});
    return Math.round(box.y+box.height);
  };
  await $('#edit-camp-3').click();
  assert.equal(await active(),'form-title');
  assert(await $('#root').evaluate(e=>e.inert));
  const bottom=await saveBottom();
  const scroller=$('.camp-fields'),before=await page.evaluate(()=>scrollY);
  if(await scroller.evaluate(e=>e.scrollHeight>e.clientHeight)){
    await scroller.hover();
    await page.mouse.wheel(0,500);
    await page.waitForFunction(()=>document.querySelector('.camp-fields').scrollTop>0);
    assert.equal(await page.evaluate(()=>scrollY),before);
    assert.equal(await saveBottom(),bottom);
  }
  await page.keyboard.press('Shift+Tab');
  assert.equal(await active(),'camp-save');
  await page.keyboard.press('Tab');
  assert.equal(await active(),'f-term');
  await $('#f-exam-week').selectOption('9');
  await $('.skipchip[data-n="12"]').click();
  page.once('dialog',dialog=>dialog.dismiss());
  await page.keyboard.press('Escape');
  assert.equal(await $('#f-exam-week').inputValue(),'9');
  assert.equal(await $('.skipchip[data-n="12"]').getAttribute('aria-pressed'),'true');
  page.once('dialog',dialog=>dialog.accept());
  await $('.modal-acts .ghost').click();
  assert.equal(await active(),'edit-camp-3');
  assert(!await $('#root').evaluate(e=>e.inert));

  await $('#add-camp').click();
  // Resize after focusing the field, as happens when a software keyboard opens.
  if(width===390 || width===844){
    await $('#f-date').focus();
    await page.setViewportSize({width,height:width===844?190:290});
    await page.waitForFunction(()=>{
      const bounds=s=>document.querySelector(s).getBoundingClientRect();
      const field=bounds('#f-date'),panel=bounds('.camp-fields');
      return Math.abs(bounds('.overlay').height-innerHeight)<2 && field.top>=panel.top-1 && field.bottom<=panel.bottom+1;
    });
    await saveBottom();
  }
  if(width===320)await page.addStyleTag({content:'.camp-dialog *{font-size:20px!important}'});
  await $('#f-term').fill('9');
  await $('#f-date').fill('2027-01-03');
  await $('#f-exam-week').selectOption('8');
  await $('.skipchip[data-n="12"]').click();
  await saveBottom();
  assert(await $('.camp-dialog').evaluate(e=>e.scrollWidth===e.clientWidth));
  await $('#camp-save').click();
  await $('#camp-9').waitFor();
  assert.equal(await active(),'add-camp');
  assert.deepEqual(await page.evaluate(()=>{
    const {openDate,examWeek,skips}=camps.find(c=>c.term===9);
    return {openDate,examWeek,skips};
  }),{openDate:'2027-01-03',examWeek:8,skips:[12]});
  if(width===390 || width===844)await page.setViewportSize({width,height});
  return bottom;
}

async function checkClosing(page){
  const morning=async day=>{
    await page.clock.setFixedTime(new Date(`2026-12-${day}T10:00:00+08:00`));
    await page.evaluate(()=>syncPage(cloud.state));
  };
  const row=title=>page.locator('#camp-3 .wkpanel .task').filter({
    has:page.locator('.task-title-action').filter({hasText:title})
  });
  const review=row('批改第12周作业').locator('.ckb');
  const rank=row('统计最终成长值').locator('.ckb');
  const address=row('收齐并核对 Top 5').locator('.ckb');
  const dm=row('逐一私信 Top 5');
  const follow=page.locator('.followsec .task-title-action').filter({hasText:'逐一私信 Top 5'});
  const survey=row('截止收集毕业作品');
  await morning(23);
  await review.waitFor();
  assert(await rank.isDisabled() && await address.isDisabled());
  await review.click();
  await rank.click();
  await address.click();
  await dm.getByText(/结营周周四.*起可私信/).waitFor();
  assert(await dm.locator('.ckb').isDisabled());
  assert.equal(await follow.count(),0);
  assert.equal(await survey.locator('.ckb').getAttribute('aria-pressed'),'false');
  await morning(24);
  await follow.waitFor();
  assert(await dm.locator('.ckb').isEnabled());
  await survey.locator('.task-title-action').click();
  await page.locator('#task-detail-content [onclick="openTaskScripts()"]').click();
  const card=page.locator('#script-results .script-card').first();
  await card.locator('summary').first().click();
  assert.match(await card.locator('.script-timing').textContent(),/已过期/);
  await card.getByRole('button',{name:'仅复制供核对'}).click();
  assert.equal(await page.evaluate(()=>window.lastCopy),await card.locator('.script-body').textContent());
  await page.locator('#task-scripts-menu [onclick="closeTaskScripts()"]').click();
  await page.locator('#task-detail-content [onclick="closeTaskDetail()"]').click();
  await address.click();
  await follow.waitFor({state:'detached'});
  assert(await dm.locator('.ckb').isDisabled());
  await address.click();
  await follow.waitFor();
  await dm.locator('.ckb').click();
  await follow.waitFor({state:'detached'});
  assert.equal(await dm.locator('.ckb').getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
}

(async()=>{
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']});
  const errors=[];
  try{
    for(const [width,height] of [[390,844],[320,568],[844,390],[1366,855]]){
      const page=await openPage(browser,width,height,errors);
      const result=await checkDashboard(page,width,height);
      result.saveBottom=await checkForm(page,width,height);
      if(width===390 || width===1366)await checkClosing(page);
      console.log(JSON.stringify(result));
      await page.close();
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
