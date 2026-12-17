const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const { JSDOM }=require(process.env.JSDOM_MODULE || 'jsdom');
const root=path.resolve(__dirname,'..');
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const copy=x=>JSON.parse(JSON.stringify(x));
function server(){
 let camps=[],tasks=[];let sequence=0;
 return {calls:[], async rpc(name,p){
  this.calls.push([name,copy(p)]);
  const active=()=>camps.filter(c=>c.program===p.p_program);
  if(name==='schedule_snapshot')return {data:copy({camps:active(),tasks:tasks.filter(t=>active().some(c=>c.id===t.camp_id))})};
  const conflict=()=>({error:{code:'P0001',message:'schedule_conflict'}});
  if(name==='save_schedule_camp'){
   if(!p.p_id){const c={id:'camp-'+(++sequence),program:p.p_program,term:p.p_term,open_date:p.p_open_date,skips:p.p_skips,exam_week:p.p_exam_week ?? 7,version:1};camps.push(c);return {data:copy(c)};}
   const c=active().find(c=>c.id===p.p_id);if(!c || c.version!==p.p_version)return conflict();
   Object.assign(c,{term:p.p_term,open_date:p.p_open_date,skips:p.p_skips,exam_week:p.p_exam_week ?? c.exam_week,version:c.version+1});return {data:copy(c)};
  }
  if(name==='set_schedule_task'){
   let task=tasks.find(t=>t.camp_id===p.p_camp_id&&t.task_key===p.p_task_key);
   if((task?.version||0)!==p.p_version)return conflict();
   if(!task){task={camp_id:p.p_camp_id,task_key:p.p_task_key,version:0};tasks.push(task);}
   Object.assign(task,{completed:p.p_completed,version:task.version+1});return {data:copy(task)};
  }
  if(name==='import_schedule_camps'){
   const inserted=[],skipped=[];
   for(const c of p.p_camps){if(active().some(x=>x.term===c.term)){skipped.push(c.term);continue;}
    const saved=(await this.rpc('save_schedule_camp',{...p,p_id:null,p_term:c.term,p_open_date:c.open_date,p_skips:c.skips,p_exam_week:c.exam_week})).data;
    for(const key of c.completed_tasks)tasks.push({camp_id:saved.id,task_key:key,completed:true,version:1});inserted.push(c.term);
   }
   return {data:{inserted,skipped}};
  }
  throw new Error('Unexpected RPC '+name);
 }};
}
async function windowFor(backend,{loggedIn=true,legacy=false,legacyDone={}}={}){
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const dom=new JSDOM(html,{url:'https://internal.aurange.cn/test/#9:2030-02-03',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;w.alert=()=>{};w.confirm=()=>true;w.HTMLElement.prototype.scrollIntoView=function(){};
 w.eval(fs.readFileSync(path.join(root,'config.js'),'utf8'));
 const prefix=w.SCHEDULE_CONFIG.program==='ai'?'ai':'crawler';
 if(legacy){
  w.localStorage.setItem(prefix+'-camps-v1',JSON.stringify([{term:8,openDate:'2030-01-06',skips:[]}]));
  w.localStorage.setItem(prefix+'-camps-done-v1',JSON.stringify(legacyDone));
 }
 const session=loggedIn?{user:{id:'member',email:'member@example.test'}}:null;
 const client={rpc:(name,p)=>backend.rpc(name,p),auth:{getSession:async()=>({data:{session}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
  channel:()=>({on(){return this},subscribe(){return this}}),removeChannel(){}};
 w.supabase={createClient:()=>client};w.eval(fs.readFileSync(path.join(root,'cloud.js'),'utf8'));
 for(const source of ['task-scripts-data.js','task-scripts.js']) w.eval(fs.readFileSync(path.join(root,source),'utf8'));
 const sop=fs.readFileSync(path.join(root,'data.js'),'utf8');
 const inline=[...w.document.scripts].filter(s=>!s.src).map(s=>s.textContent).join('\n');
 w.eval(sop+'\n'+inline+'\nwindow.__test={get cloud(){return cloud}, get legacy(){return legacy}};');await tick();
 return {w,close(){w.__test.cloud.stop();w.close();}};
}

test('two independent pages share camps and completion without URL or local data overwrites',async()=>{
 const backend=server(),first=await windowFor(backend,{legacy:true}),second=await windowFor(backend);
 try{
  const a=first.w,b=second.w;
  assert.equal(a.__test.cloud.state.camps.length,0);
  assert.equal(backend.calls.filter(([name])=>name!=='schedule_snapshot').length,0,'old links never silently write to cloud');
  const key=a.SCHEDULE_CONFIG.program==='ai'?'ai-camps-v1':'crawler-camps-v1';const before=a.localStorage.getItem(key);
  a.openForm(null);a.document.getElementById('f-term').value='1';a.document.getElementById('f-date').value='2030-01-06';await a.saveForm(null);
  await b.__test.cloud.refresh();assert.match(b.document.getElementById('root').textContent,/第 1 期/);
  const firstCheckbox=a.document.querySelector('.ckb');assert.ok(firstCheckbox);await a.toggleDone(Number(firstCheckbox.getAttribute('onclick').match(/\d+/)[0]));await b.__test.cloud.refresh();
  assert.equal(b.document.querySelector('.ckb').getAttribute('aria-pressed'),'true');
  a.openForm(1);b.openForm(1);
  b.document.getElementById('f-date').value='2030-01-13';await b.saveForm(1);await a.__test.cloud.refresh();
  assert.equal(a.document.getElementById('f-date').value,'2030-01-06','background sync preserves the open draft');
  await a.saveForm(1);assert.match(a.document.getElementById('notice').textContent,/其他人/);
  assert.ok(a.document.getElementById('f-date'),'conflict keeps draft visible');
  a.closeForm();a.openImport('local');await a.importLegacy('local');await b.__test.cloud.refresh();
  assert.equal(b.__test.cloud.state.camps.length,2);assert.equal(a.localStorage.getItem(key),before);
  assert.equal(a.__test.cloud.state.camps.some(c=>c.term===9),false,'shared URL still requires explicit import');
  assert.equal(a.__test.cloud.state.camps.find(c=>c.term===1).openDate,'2030-01-13');
 }finally{first.close();second.close();}
});

test('logged out visitors do not fetch or render team data',async()=>{
 const backend=server(),page=await windowFor(backend,{loggedIn:false,legacy:true});
 try{
  assert.ok(page.w.document.getElementById('login-email'));
  assert.equal(backend.calls.length,0);assert.equal(page.w.document.querySelector('.camp'),null);
  assert.equal(page.w.document.querySelector('.sop-pending'),null);
 }finally{page.close();}
});

test('one weekly reminder, highlighted only on sharing days and no fetch',async()=>{
 const page=await windowFor(server());
 try{
  const w=page.w,rows=[{weeks:[{type:'regular',n:3}],pos:0}];
  w.fetch=()=>assert.fail('no remote material on dashboard');
  for(let d=14;d<=20;d++){
   const html=w.groupReminder(rows.concat(rows),new w.Date(2026,11,d));
   assert.equal(html.match(/群分享提醒/g).length,1);
   assert.equal(html.includes('aria-current'),d>=15&&d<=17);
   assert.equal(html.includes('老带新'),d===16);
   assert.equal((html.match(/openSharing\(/g)||[]).length,3);
   assert.equal((html.match(/id="setup-entry-/g)||[]).length,3);
  }
  assert.equal(w.groupReminder([],new w.Date()),'');
  w.localStorage.setItem(w.setupKey(3),'done');
  const after=w.groupReminder(rows,new w.Date());
  assert.doesNotMatch(after,/setup-entry-3/);
  assert.match(after,/setup-entry-2/);
  assert.match(after,/setup-entry-4/);
  for(const day of [2,3,4]){
   w.document.getElementById('agent-setup').dataset.day=day;
   const text=w.setupText();
   assert.match(text,new RegExp('每周'+'日一二三四五六'[day]+'北京时间 10:00'));
   assert.doesNotMatch(text,/undefined|Muse/);
   assert.ok(text.includes(['真实付费需求','减少重复劳动','SKILL.md'][day-2]));
  }
 }finally{page.close();}
});

test('both copy paths delegate one topic and QQ delivery to the personal agent without a second reminder',async()=>{
 const backend=server(),page=await windowFor(backend);
 try{
  const w=page.w, el=id=>w.document.getElementById(id), guide=el('sharing-guide');
  const doc=fs.readFileSync(path.join(root,'docs/group-curation.md'),'utf8').replaceAll('\r','');
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.fetch=()=>assert.fail('dashboard must not contact the agent or mailbox');
  let copied='';
  Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});
  assert.equal(guide.querySelector('a').href,'https://mail.qq.com/');
  const days=['周二','周三','周四'];
  for(const [i,label] of days.entries()){
   w.openSharing(i+2);
   assert.equal(guide.querySelector('details').open,false);
   await w.copySharing();
   assert.equal(copied,guide.querySelector('pre').textContent);
   assert.deepEqual(days.filter(d=>copied.includes(d)),[label]);
   for(const phrase of ['查找素材和相关资料','mp.weixin.qq.com','原帖截图','可保存的图片附件','小红书','B 站','排除抖音','微信待复核','QQ 邮箱','不立即发信']){
    assert.ok(copied.includes(phrase),phrase);
   }
   assert.doesNotMatch(copied,/试选|私人工作台|选稿工作台|对话里提醒|至少打开一个相关 GitHub|QQ 链接/);
   const rules=copied.slice(copied.indexOf('你是粒粒学院')).split('\n\n');
   for(const section of rules.slice(0,-1))if(!section.startsWith('使用我在'))assert.ok(doc.includes(section));
   assert.ok(doc.includes(copied.slice(copied.indexOf('## 投递')).split('\n\n')[0]));
   w.openSetup(i+2);
   assert.equal(w.setupText(),copied);
   assert.equal(el('agent-reminder-time').hidden,true);
   el('want-reminder').click();
   assert.equal(el('agent-reminder-time').hidden,false);
   assert.match(w.setupText(),/10:30/);
   el('want-email').click();
   assert.match(w.setupText(),/不发送邮件/);
   assert.doesNotMatch(w.setupText(),/## 投递|QQ 邮箱/);
   el('agent-setup').close();
   guide.close();
  }
  assert.ok(backend.calls.every(call=>call[0]==='schedule_snapshot'));
 }finally{page.close();}
});

test('Monday common work uses original per-camp keys, keeps existing checks and leaves class announcements separate',async()=>{
 const backend=server();
 for(const [index,open_date] of ['2026-09-27','2026-11-01','2026-11-29','2027-01-03'].entries()){
  await backend.rpc('save_schedule_camp',{p_program:'ai',p_term:index+3,p_open_date:open_date,p_skips:[],p_exam_week:6});
 }
 const page=await windowFor(backend);
 try{
  const w=page.w,cloud=w.__test.cloud;
  const monday=new w.Date(2026,11,14);
  function panel(date=monday){
   const rows=cloud.state.camps.map(camp=>{
    const weeks=w.campWeeks(camp);return {camp,weeks,pos:w.campPos(weeks,date)};
   });
   const el=w.document.createElement('div');
   el.innerHTML=w.todaySection(rows,date);
   return el;
  }
  function common(){return panel().querySelector('.td-shared');}
  const check=button=>w.toggleDone(Number(button.getAttribute('onclick').match(/\d+/)[0]));
  const existing='camp-1|week-12|1|直播答疑文档同步到群公告的答疑文档文件夹';
  await cloud.setTask(existing,true);
  assert.equal(common().querySelectorAll('.task').length,3);
  assert.equal(panel().querySelectorAll('.td-grid .task').length,8);
  assert.equal([...panel().querySelectorAll('.td-grid .task-title-action')].filter(el=>el.textContent==='核对考试意向并标记延期学员').length,1);
  assert.equal(panel().querySelectorAll('.td-grid .td-block').length,3);
  assert.match(panel().querySelector('.td-grid').textContent,/发送毕业作品/);
  assert.equal(panel().querySelectorAll('.td-scopes button').length,8);
  const batch=[...common().querySelectorAll('.task')].find(row=>row.textContent.includes('开始整理上周作业批改'));
  assert.deepEqual([...batch.querySelectorAll('.td-scopes button')].map(b=>b.textContent),['第3期','第5期']);
  assert.equal(common().querySelector('.ckb').getAttribute('aria-pressed'),'mixed');
  await check(common().querySelector('.ckb'));
  assert.equal(common().querySelector('.ckb').getAttribute('aria-pressed'),'true');
  assert.equal(cloud.state.tasks[existing].version,1);
  assert.deepEqual(Object.keys(cloud.state.tasks).map(key=>key.split('|')[1]),['week-12','week-7','week-3']);
  await check(common().querySelector('.td-scopes button'));
  assert.equal(cloud.state.tasks[existing].completed,false);
  assert.equal(common().querySelectorAll('.td-scopes button[aria-pressed=true]').length,2);
  const tue=panel(w.addD(monday,1));
  assert.equal(tue.querySelectorAll('.td-shared .task-late').length,3);
  for(const [i,topic] of ['变现灵感','工作提效','Skill 与新模型'].entries()){
   const el=panel(w.addD(monday,i+1));
   const sharing=[...el.querySelectorAll('.td-shared .task-title-action')].filter(b=>b.textContent==='群分享 · '+topic);
   assert.equal(sharing.length,1);
   assert.doesNotMatch(el.querySelector('.td-grid')?.textContent||'',/群分享 ·/);
  }
  assert.doesNotMatch(tue.querySelector('.td-grid').textContent,/朋友圈/);
  await check(common().querySelector('.ckb'));
  await check(common().querySelector('.ckb'));
  assert.equal(common().querySelector('.ckb').getAttribute('aria-pressed'),'false');
 }finally{page.close();}
});

test('shared checklist stops on conflict, refreshes partial results and never touches the next camp',async()=>{
 const backend=server();
 for(let i=1;i<=3;i++)await backend.rpc('save_schedule_camp',{p_program:'ai',p_term:i,p_open_date:'2030-01-06',p_skips:[]});
 const page=await windowFor(backend);
 try{
  const cloud=page.w.__test.cloud;
  const key='week-2|1|发布朋友圈 ①';
  await backend.rpc('set_schedule_task',{p_camp_id:'camp-2',p_task_key:key,p_version:0,p_completed:false});
  await assert.rejects(cloud.setTasks([1,2,3].map(i=>'camp-'+i+'|'+key),true),/其他人/);
  assert.equal(cloud.state.tasks['camp-1|'+key].completed,true);
  assert.equal(cloud.state.tasks['camp-2|'+key].completed,false);
  assert.equal(cloud.state.tasks['camp-3|'+key],undefined);
  assert.equal(cloud.state.busy,false);
 }finally{page.close();}
});


test('local prompt comparison is read-only, cloud library is gated and week numbers ignore padding',async()=>{
 const entry={id:'w4',title:'求职助手',label:'第04周',body:'# 练习'};
 for(const local of [true,false]){
  const dom=new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),{
   url:local?'http://127.0.0.1:8902/':'https://internal.aurange.cn/ai-camp-schedule/',runScripts:'outside-only'
  });
  const w=dom.window, el=id=>w.document.getElementById(id);
  try{
   w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
   w.HTMLDialogElement.prototype.close=function(){this.open=false;};
   let calls=0, reads=0, rows=[];
   w.fetch=async()=>{reads++;return {ok:true,json:async()=>[entry]};};
   const cloud={state:{phase:'login'},rpc:async name=>{
    calls++;assert.equal(name,'read_schedule_prompt_library');return rows;
   }};
   w.eval(fs.readFileSync(path.join(root,'prompt-library.js'),'utf8'));
   await w.PromptLibrary.open(cloud);
   assert.equal(calls,0);
   assert.equal(el('prompt-library').open,local);
   w.PromptLibrary.close();
   cloud.state.phase='ready';
   await w.PromptLibrary.open(cloud);await tick();
   assert.match(el('prompt-feedback').textContent,/为空/);
   w.PromptLibrary.close();
   rows=[entry];
   await w.PromptLibrary.open(cloud);await tick();
   assert.equal(calls,2);assert.equal(reads,local?3:0);
   assert.match(el('prompt-feedback').textContent,local?/与团队云端一致/:/团队云端 · 共 1 份/);
   assert.equal(el('prompt-results').children.length,1);
   assert.doesNotMatch(el('prompt-results').textContent,/群选稿|变现灵感/);
   el('prompt-search').value='第4周';
   el('prompt-search').dispatchEvent(new w.Event('input'));
   el('prompt-results').querySelector('button').click();
   assert.equal(el('prompt-body').textContent,entry.body);
  }finally{w.close();}
 }
});


async function createCamp(backend,skips=[]){
 const result=await backend.rpc('save_schedule_camp',{p_program:'ai',p_id:null,p_term:1,p_open_date:'2030-01-06',p_skips:skips});
 return result.data;
}
function showPhase(w,term,key){
 const camp=w.__test.cloud.state.camps.find(item=>item.term===term);
 const weeks=w.campWeeks(camp);
 const index=weeks.findIndex(week=>week.key===key);
 assert.ok(index>=0,`phase ${key} exists`);w.setView(term,index);
}

test('graduation extends to week thirteen with a flexible ceremony time and preserved completion',async()=>{
 const backend=server();const camp=await createCamp(backend,[3,8]);const page=await windowFor(backend);
 try{
  const w=page.w,weeks=w.campWeeks({term:1,openDate:'2030-01-06',skips:[3,8]});
  const course=weeks.find(week=>week.n===12),closing=weeks.find(week=>week.n===13);
  assert.equal(w.fmtS(course.mon),'4/8');assert.equal(w.fmtS(closing.mon),'4/15');
  const tasks=week=>w.weekTasks(week);
  assert.ok(tasks(course).some(t=>t.id==='发布课程及打卡等更新提醒'));
  assert.ok(tasks(closing).some(t=>t.t==='群内发布成果调研问卷，收集成果与反馈'));
  assert.ok(tasks(course).some(t=>t.t==='发送毕业作品提交与展示意愿问卷'));
  assert.ok(!tasks(closing).some(t=>t.id==='发布课程及打卡等更新提醒'));
  const deadline=tasks(closing).find(t=>t.t==='截止收集毕业作品与展示意愿');
  assert.equal(deadline.day,3);assert.equal(deadline.time,'23:59前');
  assert.equal(w.fmtS(w.addD(closing.mon,2)),'4/17');
  const selection=tasks(closing).find(t=>t.t==='整理作品，与队长确定展示成员');
  assert.equal(selection.day,4);
  assert.equal(w.taskKey(closing,selection),'week-12|5|每队评选并公布 1–2 位毕业展示代表');
  const ceremony=tasks(closing).find(t=>t.t==='结营典礼直播');
  assert.equal(ceremony.day,0);assert.equal(ceremony.time,undefined);
  assert.ok(tasks(closing).some(t=>t.t==='发送嘉宾邀请并确认展示安排'&&t.day===5&&t.d.includes('5分钟')));
  assert.ok(tasks(closing).some(t=>t.t==='测试直播并组织嘉宾彩排'&&t.time==='周五或周六'));
  const reminders=tasks(closing).filter(t=>t.t==='再次提醒学员提交毕业作品');
  assert.deepEqual(copy(reminders.map(t=>t.day)),[1,3]);
  assert.ok(!tasks(closing).some(t=>/文字分享|对话版/.test(t.t)));
  const keys=weeks.flatMap(week=>tasks(week).map(t=>w.taskKey(week,t)));
  assert.equal(new Set(keys).size,keys.length);
  const oldKey='week-12|0|结营典礼直播';
  await w.__test.cloud.setTask(camp.id+'|'+oldKey,true);
  showPhase(w,1,'week-13');
  const rendered=[...w.document.querySelectorAll('#camp-1 .task')].find(el=>el.querySelector('.task-title-action').textContent==='结营典礼直播');
  assert.equal(rendered.querySelector('.ckb').getAttribute('aria-pressed'),'true');
  assert.equal(rendered.querySelector('.task-time'),null);
  await w.__test.cloud.setTask(camp.id+'|'+oldKey,false);
  const today=w.document.createElement('div');
  today.innerHTML=w.todaySection([{camp:{term:1},weeks,pos:weeks.indexOf(closing)}],closing.sun);
  assert.ok(today.textContent.indexOf('结营典礼直播')<today.textContent.indexOf('各小队代表进行毕业作品展示'));
  assert.ok(today.textContent.indexOf('各小队代表进行毕业作品展示')<today.textContent.indexOf('群发优惠券与推广返现说明'));
 }finally{page.close();}
});

test('exam practice replaces routine homework but leaves previous grading and both graduation submissions intact',async()=>{
 const backend=server(),camp=await createCamp(backend),page=await windowFor(backend);
 try{
  const w=page.w;
  for(let examWeek=1;examWeek<=12;examWeek++){
   const weeks=w.campWeeks({term:1,openDate:'2026-09-27',skips:[],examWeek});
   const due=weeks.flatMap(week=>w.weekTasks(week).map(task=>({week,task,key:w.taskKey(week,task)})));
   const reviews=due.filter(({task})=>task.t.includes('打卡评论区'));
   const assigned=Array.from({length:12},(_,i)=>i+1).filter(n=>n!==examWeek||n===12);
   assert.deepEqual(copy(reviews.map(({week})=>week.n)),assigned.map(n=>n+1));
   assert.deepEqual(copy(due.filter(({task})=>task.t==='提醒本周作业提交截止').map(({week})=>week.n)),assigned);
   assert.deepEqual(copy(due.filter(({task})=>task.t==='开始整理上周作业批改'||task.id==='closing-homework-12-collect').map(({week})=>week.n)),assigned.map(n=>n+1));
   const exam=weeks.find(week=>week.n===examWeek);
   const examScripts=w.weekTasks(exam).flatMap(task=>w.scriptsForTask(exam,task).map(row=>row.id));
   assert.ok(examScripts.includes('exam-practice')&&examScripts.includes('course-exam'));
   assert.ok(!examScripts.includes('homework')&&!examScripts.includes('homework-sunday'));
   assert.equal(examScripts.includes('homework-graduation'),examWeek===12);
   assert.ok(reviews.every(({task})=>task.day===3&&task.time==='周三晚上前'));
   assert.equal(new Set(due.map(item=>item.key)).size,due.length);
   const last=reviews.at(-1);
   assert.equal(last.key,'week-12|3|closing-homework-12-review');
   assert.equal(w.fmtS(w.taskDueDate(last.week,last.task)),'12/23');
   assert.equal(due.find(t=>t.task.id==='closing-homework-12-collect').task.day,1);
   const homework=due.find(t=>t.key==='week-12|0|提醒本周作业提交截止');
   assert.equal(w.fmtS(w.taskDueDate(homework.week,homework.task)),'12/20');
   assert.equal(w.scriptsForTask(homework.week,homework.task)[0].id,'homework-graduation');
   assert.ok(!due.some(t=>t.week.n===12&&t.task.t.includes('Top 5')));
  }
  await w.__test.cloud.setTask(camp.id+'|week-12|3|批改完上周作业，发送到学员打卡评论区',true);
  showPhase(w,1,'week-13');
  const review=[...w.document.querySelectorAll('#camp-1 .task')].find(el=>el.textContent.includes('批改第12周作业'));
  assert.equal(review.querySelector('.ckb').getAttribute('aria-pressed'),'false');
 }finally{page.close();}
});

test('closing messages follow address verification for the same camp only',async()=>{
 const backend=server(),camp=await createCamp(backend);
 const another=(await backend.rpc('save_schedule_camp',{p_program:camp.program,p_term:2,p_open_date:camp.open_date,p_skips:[]})).data;
 const page=await windowFor(backend);
 try{
  const w=page.w,cloud=w.__test.cloud, list=cloud.state.camps;
  const weeks=w.campWeeks(list[0]),closing=weeks.find(p=>p.n===13),tuesday=w.addD(closing.mon,1);
  const panel=date=>{
   const el=w.document.createElement('div');
   el.innerHTML=w.todaySection(list.map(camp=>({camp,weeks,pos:w.campPos(weeks,date)})),date);
   return el;
  };
  const follow=date=>[...panel(date).querySelectorAll('.followsec .task')].filter(el=>el.textContent.includes('逐一私信 Top 5'));
  const verify=camp.id+'|week-12|2|closing-top5-addresses',dm=camp.id+'|week-12|2|closing-top5-confirm';
  const checkbox=()=>{
    showPhase(w,1,'week-13');
    return [...w.document.querySelectorAll('#camp-1 .task')].find(el=>el.textContent.includes('逐一私信 Top 5')).querySelector('.ckb');
  };
  await cloud.setTask(camp.id+'|week-12|5|逐一私信 Top 5 收集奖品寄送信息',true);
  await cloud.setTask(camp.id+'|week-12|3|统计冠军队伍和 Top 5 成员名单',true);
  const wed=w.addD(tuesday,1),thu=w.addD(wed,1);
  const realToday=w.beijingToday;
  let now=wed;
  w.beijingToday=instant=>instant?realToday(instant):now;
  const review=camp.id+'|week-12|3|closing-homework-12-review',growth=camp.id+'|week-12|2|closing-final-growth';
  const box=pattern=>[...panel(wed).querySelectorAll('.td-block:first-child .task')].find(row=>pattern.test(row.querySelector('.task-title-action').textContent)).querySelector('.ckb');
  assert.doesNotMatch(panel(tuesday).textContent,/统计最终成长值|收齐并核对 Top 5/);
  assert.match(panel(wed).querySelector('.td-block').textContent,/批改第12周作业.*作业和精选.*统计最终成长值.*收齐并核对 Top 5/s);
  assert.match(panel(wed).querySelector('.td-block').textContent,/今天.*批改第12周作业.*本周逾期未完成.*整理第12周作业/s);
  assert.ok(box(/统计最终成长值/).disabled&&box(/收齐并核对/).disabled);
  assert.ok(!box(/截止收集毕业作品/).disabled);
  assert.equal(follow(tuesday).length,0);
  assert.equal(checkbox().disabled,true);
  await cloud.setTask(review,true);
  assert.ok(!box(/统计最终成长值/).disabled&&box(/收齐并核对/).disabled);
  await cloud.setTask(growth,true);
  assert.ok(!box(/收齐并核对/).disabled);
  await cloud.setTask(verify,true);
  const early=checkbox();
  assert.equal(early.disabled,true);
  assert.match(early.title,/结营周周四/);
  await w.toggleDone(Number(early.getAttribute('onclick').match(/\d+/)[0]));
  assert.equal(cloud.state.tasks[dm],undefined);
  assert.equal(follow(closing.mon).length,0);
  assert.equal(follow(wed).length,0);
  now=thu;
  assert.equal(checkbox().disabled,false);
  assert.equal(follow(thu).length,1);
  assert.match(follow(thu)[0].querySelector('.follow-camp').textContent,/第1期/);
  assert.equal(follow(w.addD(closing.sun,1)).length,1);
  await cloud.setTask(review,false);
  assert.equal(follow(thu).length,0);
  assert.ok(!box(/统计最终成长值/).disabled,'completed rows can still be undone');
  await cloud.setTask(review,true);
  await cloud.setTask(verify,false);
  assert.equal(follow(thu).length,0);
  assert.equal(checkbox().disabled,true);
  await cloud.setTask(verify,true);
  await cloud.setTask(dm,true);
  assert.equal(follow(thu).length,0);
  now=wed;
  assert.equal(checkbox().disabled,false,'an earlier completion can be undone even before Thursday');
  now=thu;
  await cloud.setTask(another.id+'|week-12|2|closing-top5-addresses',true);
  assert.equal(follow(thu).length,0);
  await cloud.setTask(another.id+'|week-12|3|closing-homework-12-review',true);
  await cloud.setTask(another.id+'|week-12|2|closing-final-growth',true);
  assert.match(follow(thu)[0].querySelector('.follow-camp').textContent,/第2期/);
 }finally{page.close();}
});

test('renamed SOP tasks retain cloud completion and update the existing task key',async()=>{
 const backend=server(),camp=await createCamp(backend);
 const cases=[
  {week:2,day:5,old:'收集好评/成果案例 3 条至案例文档',title:'收集好评/成果案例 5 条至案例文档'},
  {week:12,viewKey:'week-13',day:'all',old:'邮寄实物奖励及发放虚拟奖励',title:'按本期方案发放结营奖励'},
  {week:2,day:6,old:'结束答疑问卷收集，整理后发给答疑老师',title:'截止答疑问卷收集，整理新增问题并同步老师'},
  {week:0,key:'open',day:6,old:'鹅圈子新建小队并把成员移入对应小队',title:'鹅圈子新建小队并把成员移入对应小队'},
  {key:'open',viewKey:'prep',day:'all',old:'创建本期课程',title:'建立本期小鹅通圈子与课程'},
  {key:'open',viewKey:'prep',day:'all',old:'更新本期云空间配套资料',title:'建立本期群资料与云空间'},
 ];
 for(const item of cases){
  await backend.rpc('set_schedule_task',{p_program:'ai',p_camp_id:camp.id,p_task_key:`${item.key || 'week-'+item.week}|${item.day}|${item.old}`,p_version:0,p_completed:true});
 }
 const page=await windowFor(backend);
 try{
  const w=page.w;
  for(const item of cases){
   showPhase(w,1,item.viewKey || item.key || 'week-'+item.week);
   const task=[...w.document.querySelectorAll('#camp-1 .task')].find(el=>el.querySelector('.task-t').textContent.includes(item.title));
   assert.ok(task,`renders updated task: ${item.title}`);
   const button=task.querySelector('.ckb');assert.equal(button.getAttribute('aria-pressed'),'true');
   if(item.day===6 && item.key==='open') assert.match(task.closest('.daygrp').querySelector('.day-hdr').textContent,/周日/,'circle setup moves to opening Sunday');
   await w.toggleDone(Number(button.getAttribute('onclick').match(/\d+/)[0]));
   const write=backend.calls.filter(([name])=>name==='set_schedule_task').at(-1)[1];
   assert.equal(write.p_task_key,`${item.key || 'week-'+item.week}|${item.day}|${item.old}`);
   assert.equal(write.p_version,1);assert.equal(write.p_completed,false);
  }
  const snapshot=await backend.rpc('schedule_snapshot',{p_program:'ai'});
  assert.equal(snapshot.data.tasks.length,cases.length,'content and day changes never create a second completion record');
 }finally{page.close();}
});

test('legacy import keeps renamed SOP task completions and the original browser backup',async()=>{
 const legacyDone={
  '8|第2周|5|收集好评/成果案例 3 条至案例文档':1,
  '8|第12周|all|邮寄实物奖励及发放虚拟奖励':1,
  '8|开营周|6|鹅圈子新建小队并把成员移入对应小队':1,
  '8|第2周|6|结束答疑问卷收集，整理后发给答疑老师':1,
  '8|开营周|all|创建本期课程':1,
  '8|开营周|all|更新本期云空间配套资料':1,
 };
 const page=await windowFor(server(),{legacy:true,legacyDone});
 try{
  const w=page.w,before=w.localStorage.getItem('ai-camps-done-v1');
  const entry=w.legacyEntries('local')[0];
  assert.deepEqual(copy(entry.completed_tasks).sort(),[
   'week-12|all|邮寄实物奖励及发放虚拟奖励',
   'week-2|5|收集好评/成果案例 3 条至案例文档',
   'open|6|鹅圈子新建小队并把成员移入对应小队',
   'week-2|6|结束答疑问卷收集，整理后发给答疑老师',
   'open|all|创建本期课程',
   'open|all|更新本期云空间配套资料',
  ].sort());
  await w.importLegacy('local');
  showPhase(w,8,'week-2');
  const task=[...w.document.querySelectorAll('#camp-8 .task')].find(el=>el.textContent.includes('收集好评/成果案例 5 条至案例文档'));
  assert.equal(task.querySelector('.ckb').getAttribute('aria-pressed'),'true');
  const cutoff=[...w.document.querySelectorAll('#camp-8 .task')].find(el=>el.textContent.includes('截止答疑问卷收集，整理新增问题并同步老师'));
  assert.equal(cutoff.querySelector('.ckb').getAttribute('aria-pressed'),'true');
  showPhase(w,8,'prep');
  for(const title of ['建立本期小鹅通圈子与课程','建立本期群资料与云空间']){
   const moved=[...w.document.querySelectorAll('#camp-8 .task')].find(el=>el.textContent.includes(title));
   assert.equal(moved.querySelector('.ckb').getAttribute('aria-pressed'),'true');
  }
  showPhase(w,8,'open');
  const circle=[...w.document.querySelectorAll('#camp-8 .task')].find(el=>el.textContent.includes('鹅圈子新建小队并把成员移入对应小队'));
  assert.equal(circle.querySelector('.ckb').getAttribute('aria-pressed'),'true');
  assert.match(circle.closest('.daygrp').querySelector('.day-hdr').textContent,/周日/);
  assert.equal(w.localStorage.getItem('ai-camps-done-v1'),before);
 }finally{page.close();}
});

test('per-camp enrollment preparation resolves the last global pending item',async()=>{
 const page=await windowFor(server());
 try{
  const w=page.w,pending=w.document.querySelector('.sop-pending');
  assert.equal(pending,null,'no empty or resolved pending notice is shown');
  const weeks=w.campWeeks({term:1,openDate:'2030-01-06',skips:[3]});
  assert.equal(weeks.filter(week=>week.type==='exam').length,1);
  assert.equal(weeks.find(week=>week.type==='exam').n,7);
  const tasks=weeks.flatMap(week=>w.weekTasks(week));
  assert.ok(tasks.some(task=>/考试|实名认证|报考信息/.test(task.t)));
  assert.equal(tasks.some(task=>/8月31日|10月15日/.test(JSON.stringify(task))),false,'old date examples never become recurring deadlines');
  const referral=tasks.find(task=>task.t==='群发优惠券与推广返现说明');
  assert.equal(referral.day,0);assert.equal(referral.time,'直播后');
  assert.match(referral.d,/300/);assert.match(referral.d,/200/);assert.match(referral.d,/退款/);
  assert.equal(tasks.filter(task=>/推广返现说明/.test(task.t)).length,1,'closing retains its one original post-live referral');
  const award=tasks.find(task=>task.id==='邮寄实物奖励及发放虚拟奖励');
  assert.equal(award.t,'按本期方案发放结营奖励');
  assert.doesNotMatch(award.d,/只发虚拟|是否恢复/);
 }finally{page.close();}
});

test('referral milestones use Wednesdays in weeks 3 and 11 while closing stays after the live ceremony',async()=>{
 const backend=server();await createCamp(backend,[3,8]);const page=await windowFor(backend);
 try{
  const w=page.w;
  for(const scenario of [
   {openDate:'2030-01-06',skips:[],dates:['1/23','3/20','4/7']},
   {openDate:'2030-01-06',skips:[3,8],dates:['1/30','4/3','4/21']},
   {openDate:'2030-01-13',skips:[],dates:['1/30','3/27','4/14']},
  ]){
   const weeks=w.campWeeks({term:1,...scenario});
   const referrals=weeks.flatMap(week=>w.weekTasks(week)
    .filter(task=>task.t==='发布老带新话术'||task.t==='群发优惠券与推广返现说明').map(task=>({week,task})));
   assert.deepEqual(copy(referrals.map(({week})=>week.n)),[3,11,13]);
   referrals.forEach(({week,task},index)=>{
    assert.equal(task.day,index===2?0:3);
    assert.equal(w.fmtS(w.addD(week.mon,(task.day+6)%7)),scenario.dates[index]);
    assert.equal(task.time,index===2?'直播后':undefined);
    assert.equal(w.weekTasks(week).filter(t=>t.t===task.t).length,1);
   });
   const closing=referrals[2];
   assert.equal(w.taskKey(closing.week,closing.task),'week-12|0|群发优惠券与推广返现说明');
  }
  for(const [week,date] of [[3,'1/30'],[11,'4/3']]){
   showPhase(w,1,'week-'+week);
   const task=[...w.document.querySelectorAll('#camp-1 .task')].find(el=>el.querySelector('.task-t').textContent==='发布老带新话术');
   assert.ok(task);
   assert.ok(task.closest('.daygrp').querySelector('.day-hdr').textContent.includes('周三 '+date));
   assert.equal(task.querySelector('.task-time'),null,'no specific posting time was requested');
  }
 }finally{page.close();}
});

test('confirmed weekly handoff and deadlines distinguish teacher access from final question collection',async()=>{
 const backend=server();await createCamp(backend);const page=await windowFor(backend);
 try{
  const w=page.w;showPhase(w,1,'week-2');
  const task=title=>[...w.document.querySelectorAll('#camp-1 .task')].find(el=>el.querySelector('.task-t').textContent.includes(title));
  const handoff=task('问卷创建后立即把入口发给答疑老师');
  assert.ok(handoff);assert.match(handoff.closest('.daygrp').textContent,/周五/);
  assert.equal(handoff.querySelector('.task-time').textContent,'创建后立即');
  const reminder=task('提醒答疑问卷即将截止');
  assert.match(reminder.closest('.daygrp').querySelector('.day-hdr').textContent,/周六/);
  assert.equal(reminder.querySelector('.task-time').textContent,'14:00前');
  const cutoff=task('截止答疑问卷收集，整理新增问题并同步老师');
  assert.equal(cutoff.querySelector('.task-time').textContent,'14:00');
  assert.match(cutoff.textContent,/创建后已交给老师/);
  const live=task('本周讲师直播答疑');
  assert.match(live.closest('.daygrp').querySelector('.day-hdr').textContent,/周六/);
  assert.equal(live.querySelector('.task-time').textContent,'20:00');
  const homework=task('提醒本周作业提交截止');
  assert.match(homework.closest('.daygrp').querySelector('.day-hdr').textContent,/周日/);
  assert.equal(homework.querySelector('.task-time').textContent,'24:00');
  assert.match(homework.textContent,/周一00:00/);
 }finally{page.close();}
});

test('preparation starts one calendar month before opening and preserves teaching dates',async()=>{
 const page=await windowFor(server());
 try{
  const w=page.w;
  for(const [open,start] of [['2030-01-06','2029-12-06'],['2028-03-31','2028-02-29'],['2027-03-31','2027-02-28'],['2030-06-03','2030-05-03']]){
   const weeks=w.campWeeks({term:1,openDate:open,skips:[]}),prep=weeks[0],opening=weeks[1];
   assert.equal(prep.key,'prep');assert.equal(+prep.mon,+w.parseD(start));
   assert.equal(opening.key,'open');assert.equal(opening.sun.getDay(),0);
   assert.equal(+opening.mon,Math.min(+w.addD(opening.sun,-6),+w.addD(w.parseD(open),-2)));
   assert.equal(+prep.sun,+w.addD(opening.mon,-1));
   assert.equal(w.campPos(weeks,w.addD(prep.mon,-1)),-1);
   assert.equal(w.campPos(weeks,prep.mon),0);
   assert.equal(w.campPos(weeks,prep.sun),0);
   assert.equal(w.campPos(weeks,opening.mon),1);
   const first=weeks.find(week=>week.n===1);
   assert.equal(+first.mon,+w.addD(opening.sun,1));
   assert.equal(w.dayDiff(w.parseD(open),first.mon),7-((w.parseD(open).getDay()+6)%7));
   assert.equal(w.campPos(weeks,first.mon),weeks.indexOf(first));
   assert.equal(w.campPos(weeks,w.addD(weeks.at(-1).sun,1)),weeks.length);
  }
  const weeks=w.campWeeks({term:1,openDate:'2030-01-06',skips:[3,8]});
  const el=w.document.createElement('div');el.innerHTML=w.timeline([{camp:{term:1},weeks,pos:0}],weeks[0].mon);
  const total=w.dayDiff(weeks[0].mon,w.addD(weeks.at(-1).sun,1));
  const expected=w.dayDiff(weeks[0].mon,w.addD(weeks[0].sun,1))/total*100;
  assert.ok(Math.abs(parseFloat(el.querySelector('.tl-seg.prep').style.width)-expected)<0.002,'long preparation segment uses its actual duration');
 }finally{page.close();}
});

test('today pointer stays on its calendar day across morning and evening',async()=>{
 const page=await windowFor(server());
 try{
  const w=page.w,camps=[{term:3,openDate:'2026-09-27',skips:[]},{term:4,openDate:'2026-11-01',skips:[]}];
  const data=camps.map(camp=>({camp,weeks:w.campWeeks(camp),pos:0}));
  const marker=date=>{
   const el=w.document.createElement('div');el.innerHTML=w.timeline(data,date);
   return el.querySelector('.tl-today');
  };
  const positions=[0,6,11,12,18,23].map(hour=>marker(new w.Date(2026,9,19,hour,30)).style.left);
  assert.equal(new Set(positions).size,1,'changing only the hour must not move today to tomorrow');
  assert.notEqual(marker(new w.Date(2026,9,20,0,30)).style.left,positions[0],'the pointer advances on the next calendar day');
  const start=data[0].weeks[0].mon,end=w.addD(data.at(-1).weeks.at(-1).sun,1);
  assert.equal(marker(w.addD(start,-1)),null);
  assert.equal(marker(end),null);
 }finally{page.close();}
});

test('preparation follow-ups use their due dates, opening cutoffs and stable keys',async()=>{
 const backend=server(),camp=await createCamp(backend),page=await windowFor(backend);
 try{
  const w=page.w,weeks=w.campWeeks({term:1,openDate:'2030-01-06',skips:[]}),prep=weeks.find(week=>week.key==='prep');
  assert.ok(prep);showPhase(w,1,'prep');
  const titles=['新建本期入学档案问卷','建立本期小鹅通圈子与课程','建立本期群资料与云空间'];
  assert.equal(w.document.querySelectorAll('#camp-1 .task').length,5);
  for(const title of titles)assert.match(w.document.querySelector('#camp-1').textContent,new RegExp(title));
  assert.equal(w.document.querySelectorAll('#camp-1 a[href*="/share/base/form/"]').length,0,'old enrollment forms are no longer presented as a shared entry');
  const today=date=>{
   const el=w.document.createElement('div');el.innerHTML=w.todaySection([{camp:{term:1},weeks,pos:w.campPos(weeks,date)}],date);return el;
  };
  assert.doesNotMatch(today(w.addD(prep.mon,-1)).textContent,/新建本期入学档案问卷/);
  assert.equal(today(prep.mon).querySelectorAll('.followsec .task').length,4);
  assert.match(today(prep.mon).textContent,/把开营前企微自动回复同步给同事/);
  const privateNotice=w.weekTasks(prep).find(task=>task.daysBeforeOpen===7);
  const due=w.taskDueDate(prep,privateNotice);
  assert.equal(w.fmtS(due),'12/30');
  assert.equal(w.taskKey(prep,privateNotice),'open|all|向已购学员发送开营安排与预习资料');
  assert.doesNotMatch(today(w.addD(due,-1)).textContent,/建群前逐一私信学员/);
  assert.match(today(due).textContent,/建群前逐一私信学员/);
  assert.match(today(w.addD(due,6)).textContent,/建群前逐一私信学员/);
  assert.doesNotMatch(today(prep.openDate).textContent,/建群前逐一私信学员|把开营前企微自动回复同步给同事/);
  const closing=weeks.find(week=>week.n===13);
  for(const id of ['closing-final-growth','closing-top5-addresses']){
   const task=w.weekTasks(closing).find(task=>task.id===id);
   assert.equal(task.day,3);
   assert.equal(task.idDay,2,'preserve the existing cloud key');
   assert.equal(task.time,id==='closing-final-growth'?'批改后':'周三截止');
  }
  showPhase(w,1,'open');
  assert.equal([...w.document.querySelectorAll('#camp-1 .task-t')].some(el=>titles.some(title=>el.textContent.includes(title))),false,'preparation tasks are not duplicated in opening week');
  showPhase(w,1,'week-1');
  assert.equal(w.document.querySelectorAll('#camp-1 a[href*="/share/base/form/"]').length,0);
  assert.match(w.document.querySelector('#camp-1').textContent,/本期.*入学档案/);
  for(const task of w.weekTasks(prep))await w.__test.cloud.setTask(camp.id+'|'+w.taskKey(prep,task),true);
  assert.doesNotMatch(today(weeks.find(week=>week.n===1).mon).textContent,/新建本期入学档案问卷|建立本期小鹅通圈子与课程|建立本期群资料与云空间/);
 }finally{page.close();}
});

test('exam workflow follows teaching weeks and certificates remain pending only after the exam window',async()=>{
 const backend=server(),camp=await createCamp(backend,[3,7]),page=await windowFor(backend);
 try{
  const w=page.w,weeks=w.campWeeks({term:1,openDate:'2030-01-06',skips:[3,7]});
  const week=n=>weeks.find(item=>item.n===n);
  const task=title=>[...w.document.querySelectorAll('#camp-1 .task')].find(el=>el.querySelector('.task-t').textContent.includes(title));
  assert.equal(w.fmtS(week(5).mon),'2/11');
  w.setView(1,weeks.indexOf(week(5)));assert.ok(task('联系考试老师预约本期考试'));
  w.setView(1,weeks.indexOf(week(6)));
  assert.match(task('发布本期工信部证书报考信息收集问卷').closest('.daygrp').textContent,/周五 2\/22/);
  const deadline=task('提醒报考学员交齐信息和证件资料');
  assert.match(deadline.closest('.daygrp').querySelector('.day-hdr').textContent,/周日 2\/24/);
  assert.equal(deadline.querySelector('.task-time'),null,'other batches never inherit December cutoff times');
  const exam=week(7);assert.equal(w.fmtS(exam.mon),'3/4');assert.equal(exam.type,'exam');
  w.setView(1,weeks.indexOf(exam));
  const transfer=task('核对参试名单，统一报送一个压缩包');
  assert.match(transfer.closest('.daygrp').querySelector('.day-hdr').textContent,/周一 3\/4/);
  assert.equal(transfer.querySelector('.task-time'),null);
  assert.equal(task('提醒报考学员完成实名认证'),undefined);
  assert.match(task('提醒已报名学员查询考试信息').closest('.daygrp').querySelector('.day-hdr').textContent,/周五 3\/8/);
  assert.match(task('核对本期考试日期与场次，发送考前提醒').textContent,/个人查询结果/);
  const cert=w.weekTasks(exam).find(item=>item.follow && /考试证书/.test(item.t));
  assert.ok(cert);assert.equal(cert.day,0);
  const today=(date,pos)=>{
   const el=w.document.createElement('div');el.innerHTML=w.todaySection([{camp:{term:1},weeks,pos}],date);return el;
  };
  assert.doesNotMatch(today(w.addD(exam.mon,5),weeks.indexOf(exam)).textContent,/跟进考试证书/,'certificate followup starts on Sunday, not at the beginning of the week');
  const sunday=today(exam.sun,weeks.indexOf(exam));
  assert.equal([...sunday.querySelectorAll('.task-t')].filter(el=>el.textContent.includes(cert.t)).length,1);
  assert.match(sunday.querySelector('.followsec').textContent,/收到证书后/);
  const later=today(w.addD(weeks.at(-1).sun,7),weeks.length);
  assert.match(later.querySelector('.followsec').textContent,/跟进考试证书/,'unfinished certificate work survives the end of camp');
  const past=w.document.createElement('div');
  past.innerHTML=w.weekPanel(1,weeks,weeks.indexOf(exam),weeks.indexOf(week(8)),week(8).mon);
  const pastCert=[...past.querySelectorAll('.task')].find(el=>el.textContent.includes(cert.t));
  assert.equal(pastCert.querySelector('.task-late'),null,'receipt-dependent followup is not labeled overdue');
  await w.__test.cloud.setTask(camp.id+'|'+w.taskKey(exam,cert),true);
  assert.doesNotMatch(today(w.addD(weeks.at(-1).sun,7),weeks.length).textContent,/跟进考试证书/,'completion removes the followup');
 }finally{page.close();}
});

function mockDialogs(w) {
 for(const dialog of w.document.querySelectorAll('dialog')){
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;dialog.dispatchEvent(new w.Event('close'));};
 }
}
test('Beijing business days, exam tasks and opening offsets agree on all seven weekdays',async t=>{
 const page=await windowFor(server()),w=page.w;
 t.after(page.close);
 assert.equal(w.fmtS(w.beijingToday(new w.Date('2026-12-15T15:59:59Z'))),'12/15');
 assert.equal(w.fmtS(w.beijingToday(new w.Date('2026-12-15T16:00:00Z'))),'12/16');
 const seenKeys=new Set();
 for(let day=14;day<=20;day++){
  const weeks=w.campWeeks({term:1,openDate:'2026-12-'+day,examWeek:1});
  const open=weeks[1],items=w.weekTasks(open);
  assert.equal(w.fmtS(weeks[2].mon),'12/21');
  for(const task of items.filter(it=>it.daysBeforeOpen!=null)){
   assert.equal(w.fmtS(w.taskDueDate(open,task)),`12/${day-task.daysBeforeOpen}`);
   assert.equal(w.campPos(weeks,w.taskDueDate(open,task)),1);
   seenKeys.add(w.taskKey(open,task));
  }
  const friday=items.find(task=>task.t.includes('报考信息收集问卷'));
  assert.equal(w.fmtS(w.taskDueDate(open,friday)),'12/18','exam Friday is independent of the opening day');
  const today=w.document.createElement('div');
  today.innerHTML=w.todaySection([{camp:{term:1},weeks,pos:1}],open.openDate);
  assert.match(today.querySelector('.td-grid').textContent,/开营典礼直播/);
  const detail=w.document.createElement('div');
  detail.innerHTML=w.weekPanel(1,weeks,1,1,open.openDate);
  assert.equal(detail.querySelector('.is-today .day-hdr').textContent,`周${'日一二三四五六'[open.openDate.getDay()]} 12/${day}今天`);
  assert.match(detail.querySelector('.is-today').textContent,/开营典礼直播/);
  assert.doesNotMatch(detail.textContent,/undefined/);
 }
 assert.equal(seenKeys.size,7,'rescheduling preserves the seven existing keys');
 const [prep]=w.campWeeks({term:1,openDate:'2027-01-03'});
 const source=w.taskNoteText({w:prep,task:w.weekTasks(prep).find(task=>task.daysBeforeOpen===7),term:1});
 assert.match(source,/2026年12月27日/);
 assert.doesNotMatch(source,/全周任务|12月3日/);
});
test('all-week actions surface separately, rehearsal stays current through Saturday',async t=>{
 const page=await windowFor(server()),w=page.w;
 t.after(page.close);
 const camp={term:1,openDate:'2026-09-27',examWeek:6,skips:[3]},weeks=w.campWeeks(camp);
 const today=date=>{
  const el=w.document.createElement('div');
  el.innerHTML=w.todaySection([{camp,weeks,pos:w.campPos(weeks,date)}],date);
  return el;
 };
 const first=today(weeks.find(phase=>phase.n===1).mon).querySelector('.td-grid');
 assert.match(first.textContent,/本周要办.*邀请答疑讲师.*核对本期成长值/s);
 assert.doesNotMatch(first.textContent,/日常：新购/);
 assert.match(today(weeks.find(phase=>phase.n===4).sun).textContent,/预约本期考试/);
 const closing=weeks.at(-1);
 for(const days of [2,1,0]){
  const date=w.addD(closing.sun,-days);
  const rows=today(date).querySelectorAll('.td-grid .task');
  const target=[...rows].filter(row=>row.querySelector('.task-title-action').textContent.includes('组织嘉宾彩排'));
  assert.equal(target.length,1);
  assert.equal(!!target[0].querySelector('.task-late'),days===0);
  if(days===0)assert.match(target[0].querySelector('.task-late').textContent,/周六/);
 }
});
test('missed closing checks and completed tracking remain recoverable on ended camp cards after reload',async t=>{
 const db=server();
 const saved=(await db.rpc('save_schedule_camp',{p_program:'ai',p_term:1,p_open_date:'2021-09-26',p_skips:[],p_exam_week:6})).data;
 const id=key=>saved.id+'|'+key;
 let page=await windowFor(db),w=page.w;
 t.after(()=>page.close());
 const camp=w.__test.cloud.state.camps[0];
 const matchingDM=()=>[...w.document.querySelectorAll('.followsec .task-title-action')].some(el=>el.textContent.includes('逐一私信 Top 5'));
 await w.__test.cloud.setTask(id('week-12|3|closing-homework-12-review'),true);
 await w.__test.cloud.setTask(id('week-12|2|closing-final-growth'),true);
 assert.equal(matchingDM(),false);
 const btn=w.document.querySelector('#camp-1 .review-closing');
 assert.equal(btn.textContent,'查看结营周');
 w.setView(1,w.campWeeks(camp).length-1);
 const address=[...w.document.querySelectorAll('#camp-1 .wkpanel .task')].find(el=>el.querySelector('.task-title-action').textContent.includes('收齐并核对 Top 5'));
 const click=button=>w.toggleDone(Number(button.getAttribute('onclick').match(/\d+/)[0]));
 assert.ok(!address.querySelector('.ckb').disabled);
 await click(address.querySelector('.ckb'));
 assert.equal(matchingDM(),true);
 const history=w.trackingTasks(camp).map(({w:week,task})=>({key:id(w.taskKey(week,task)),title:task.t}));
 for(const {key} of history)await w.__test.cloud.setTask(key,true);
 page.close();
 page=await windowFor(db);w=page.w;
 for(const {key,title} of history){
  const row=[...w.document.querySelectorAll('#camp-1 .follow-history .task')].find(el=>el.textContent.includes(title));
  assert.ok(row);
  await click(row.querySelector('.ckb'));
  assert.equal(w.__test.cloud.state.tasks[key].completed,false);
  assert.ok(w.document.querySelector('.followsec').textContent.includes(title));
 }
});
test('December IITC dates follow the batch while coursework and closing follow the teaching weeks',async t=>{
 const page=await windowFor(server()),w=page.w;t.after(page.close);
 const prefix='exam-2026-12-';
 const collect=camp=>w.campWeeks(camp).flatMap(week=>w.weekTasks(week).map(task=>({
  week,task,key:w.taskKey(week,task),date:w.fmtS(w.taskDueDate(week,task))
 })));
 const main={term:4,openDate:'2026-11-01',skips:[],examWeek:6};
 const previous={...main,term:3,openDate:'2026-09-27'};
 const batch=rows=>rows.filter(({task})=>task.id?.startsWith(prefix));
 for(const examWeek of [1,6,7,8,12])for(const skips of [[],[7],[8]]){
  const rows=collect({...main,examWeek,skips});
  assert.equal(new Set(rows.map(row=>row.key)).size,rows.length);
  assert.equal(rows.find(row=>row.task.id==='exam-practice').week.n,examWeek);
  assert.ok(!rows.some(row=>['exam-registration','exam-handoff','exam-query'].includes(row.task.id)));
  const dates=Object.fromEntries(batch(rows).map(row=>[row.task.id.slice(prefix.length),row.date]));
  assert.deepEqual(dates,{registration:'12/18',deadline:'12/20',handoff:'12/21',query:'12/25',prepare:'12/25'});
  const deadline=rows.find(row=>row.task.id===prefix+'deadline'),handoff=rows.find(row=>row.task.id===prefix+'handoff');
  assert.equal(deadline.task.time,'23:59');assert.equal(handoff.task.time,'12:00前');
  assert.equal(w.scriptsForTask(handoff.week,handoff.task).length,0);
  if(skips.includes(7))assert.equal(deadline.week.type,'rest');
  if(skips.includes(8))assert.equal(handoff.week.type,'rest');
 }
 const rows=collect(previous);
 assert.deepEqual(copy(batch(rows).map(row=>[row.task.id.slice(prefix.length),row.date,row.week.n])),
  [['supplement','12/18',12],['deadline','12/20',12],['query','12/25',13]]);
 assert.ok(rows.some(row=>row.task.id==='closing-homework-12-review'));
 assert.ok(rows.some(row=>row.week.n===12&&row.task.skipExam&&row.date==='12/20'));
 const earlier=rows.find(row=>row.task.id==='exam-registration'&&row.week.n<12);
 assert.ok(earlier);assert.equal(w.scriptsForTask(earlier.week,earlier.task).length,0);
 for(const overrides of [{term:5},{openDate:'2027-11-01'},{openDate:'2026-12-20'},{term:3,openDate:'2026-09-20'}])
  assert.equal(batch(collect({...main,...overrides})).length,0);
});
test('December IITC messages stay with the correct group in tasks, search and favorites until Shanghai cutoffs',async t=>{
 const db=server(),prefix='exam-2026-12-';
 for(const [p_term,p_open_date] of [[3,'2026-09-27'],[4,'2026-11-01'],[5,'2026-11-29']])
  await db.rpc('save_schedule_camp',{p_program:'ai',p_term,p_open_date,p_skips:[],p_exam_week:6});
 const page=await windowFor(db),w=page.w;t.after(page.close);mockDialogs(w);
 const lookup=()=>w.allScriptsForActiveTask().filter(row=>row.id.startsWith(prefix));
 const results=()=>w.document.querySelector('#script-results').textContent;
 for(const [term,key,role,other] of [[4,'week-7','registration','第三期群补报通知'],[3,'week-12','supplement','第四期群报名通知'],[5,'week-3']]){
  showPhase(w,term,key);
  const buttons=[...w.document.querySelectorAll('#camp-'+term+' .wkpanel .task-title-action')];
  const target=buttons.find(el=>role?el.textContent.includes('12 月 IITC'):el.textContent==='群发课程及打卡提醒，同步私信学员');
  assert.ok(target);w.openTaskDetail(Number(target.getAttribute('onclick').match(/\d+/)[0]));w.openTaskScripts();
  const rows=lookup();
  const generic=w.allScriptsForActiveTask().filter(row=>['exam-registration','exam-supplement','exam-deadline','exam-query'].includes(row.id));
  if(!role){assert.equal(rows.length,0);assert.equal(generic.length,4);w.closeTaskScripts();w.closeTaskDetail();continue;}
  assert.equal(generic.length,0);
  assert.deepEqual(copy(rows.map(row=>row.id)),[role,'deadline','query'].map(id=>prefix+id));
  assert.ok(results().includes(rows[0].title));
  w.toggleScriptFavorite(0);w.setScriptMode('favorites');
  assert.ok(results().includes(rows[0].title));assert.ok(!results().includes(other));
  w.setScriptMode('all');w.document.querySelector('#script-search').value='报名';w.filterScriptMenu();
  const titles=[...w.document.querySelectorAll('#script-results summary')].map(el=>el.firstChild.textContent);
  assert.ok(!titles.includes('本期群报名通知')&&!titles.includes('上一期群补报通知'));
  assert.ok(results().includes(rows[0].title));assert.ok(!results().includes(other));
  for(const row of rows){
   const notice=iso=>w.scriptNotice(row,new w.Date(iso));
   if(row.id===prefix+'query'){
    assert.match(notice('2026-12-24T15:59:59Z'),/预览/);
    assert.equal(notice('2026-12-24T16:00:00Z'),'');
    assert.equal(notice('2026-12-25T15:59:59Z'),'');
    assert.match(notice('2026-12-25T16:00:00Z'),/过期/);
   }else{
    assert.equal(notice('2026-12-20T15:58:59Z'),'');
    assert.match(notice('2026-12-20T15:59:00Z'),/过期/);
   }
  }
  w.closeTaskScripts();w.closeTaskDetail();
 }
});
test('questionnaire timing changes at Shanghai Saturday 14:00 and closing Wednesday 23:59',async t=>{
 const db=server();
 await db.rpc('save_schedule_camp',{p_program:'ai',p_term:1,p_open_date:'2026-09-27',p_skips:[],p_exam_week:6});
 const page=await windowFor(db),w=page.w;
 t.after(page.close);mockDialogs(w);
 const weeks=w.campWeeks(w.__test.cloud.state.camps[0]);
 const phase=weeks.find(it=>it.n===11),tasks=w.weekTasks(phase);
 for(const task of tasks.filter(it=>it.t==='提醒本周作业截止时间' || it.t.startsWith('日常：督学'))){
  for(const [iso,id] of [['2026-12-12T05:59:59Z','homework'],['2026-12-12T06:00:00Z','homework-only'],['2026-12-13T15:59:59Z','homework-only']]){
   const rows=w.scriptsForTask(phase,task,new w.Date(iso));
   assert.equal(rows[0].id,id);
   assert.equal(rows.filter(row=>row.id.startsWith('homework')).length,1);
   if(id==='homework-only')assert.doesNotMatch(rows[0].body,/问卷|答疑讲师/);
  }
 }
 const question={id:'question-collect',contextWeek:phase};
 assert.equal(w.scriptNotice(question,new w.Date('2026-12-12T05:59:59Z')),'');
 assert.match(w.scriptNotice(question,new w.Date('2026-12-12T06:00:00Z')),/过期/);
 const closing=weeks.at(-1);
 const portal={id:'graduation-wednesday',contextWeek:closing};
 showPhase(w,1,'week-13');
 const task=[...w.document.querySelectorAll('#camp-1 .wkpanel .task-title-action')].find(el=>el.textContent==='截止收集毕业作品与展示意愿');
 w.openTaskDetail(Number(task.getAttribute('onclick').match(/\d+/)[0]));
 assert.equal(w.scriptNotice(portal,new w.Date('2026-12-23T15:58:59Z')),'');
 assert.match(w.scriptNotice(portal,new w.Date('2026-12-23T15:59:00Z')),/过期/);
 assert.match(w.scriptNotice({id:'homework-graduation',contextWeek:weeks.at(-2)},new w.Date('2026-12-21T09:00:00Z')),/作业页已截止/);
 w.closeTaskDetail();
});
test('copy at the graduation deadline requires review and does not silently replace the clipboard',async t=>{
 const db=server();
 await db.rpc('save_schedule_camp',{p_program:'ai',p_term:1,p_open_date:'2026-09-27',p_skips:[],p_exam_week:6});
 const page=await windowFor(db),w=page.w;
 t.after(page.close);mockDialogs(w);
 const RealDate=w.Date, clipboard=[];
 let instant='2026-12-23T15:58:59Z';
 w.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[instant]));}};
 Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async body=>clipboard.push(body)}});
 showPhase(w,1,'week-13');
 const open=pattern=>{
  const task=[...w.document.querySelectorAll('#camp-1 .wkpanel .task-title-action')].find(el=>pattern.test(el.textContent));
  w.openTaskDetail(Number(task.getAttribute('onclick').match(/\d+/)[0]));
  w.openTaskScripts();
 };
 const select=selector=>w.document.querySelector('#script-results '+selector);
 open(/截止收集毕业作品/);
 assert.match(select('.script-copy').textContent,/1 项待填/);
 instant='2026-12-23T15:59:00Z';
 await w.copyTaskScript(0);
 assert.deepEqual(clipboard,[]);
 assert.match(select('.script-copy-feedback').textContent,/本次未复制/);
 assert.match(select('.script-timing').textContent,/已过期/);
 select('.script-fields input').value='https://example.test/form';
 w.updateScriptPreview(0);
 assert.equal(select('.script-copy').textContent,'仅复制供核对');
 await w.copyTaskScript(0);
 assert.equal(clipboard.length,1);
 assert.doesNotMatch(clipboard[0],/供核对|已过期/);
 assert.equal(select('.script-copy-feedback').textContent,'已复制，仅供核对。');
 w.closeTaskDetail();
 const cloud=w.__test.cloud,camp=cloud.state.camps[0];
 for(const key of ['3|closing-homework-12-review','2|closing-final-growth','2|closing-top5-addresses']){
  await cloud.setTask(camp.id+'|week-12|'+key,true);
 }
 open(/逐一私信 Top 5/);
 assert.match(select('.script-timing').textContent,/仅供预览.*周四/);
 assert.equal(select('.script-copy').textContent,'仅复制供核对');
 instant='2026-12-23T16:00:00Z';
 w.refreshScriptTime();
 assert.ok(select('.script-timing').hidden);
 assert.match(select('.script-copy').textContent,/复制话术/);
 w.closeTaskDetail();
});
test('a renamed camp cannot transfer an open script or private draft link to a different camp reusing its number',async t=>{
 const db=server(),saved=await createCamp(db),page=await windowFor(db),w=page.w;
 t.after(page.close);mockDialogs(w);
 const q=selector=>w.document.querySelector(selector);
 const open=()=>{
  showPhase(w,1,'week-12');
  const task=[...w.document.querySelectorAll('#camp-1 .wkpanel .task-title-action')].find(el=>el.textContent==='提醒本周作业提交截止');
  w.openTaskDetail(Number(task.getAttribute('onclick').match(/\d+/)[0]));
  assert.match(q('.task-detail-description').textContent,/作业页.*周日24:00.*小队毕业问卷.*周三23:59/);
  w.openTaskScripts();
 };
 open();
 const input=q('.script-fields input');
 input.value='https://example.invalid/previous';w.updateScriptPreview(0);
 await w.__test.cloud.setTask(saved.id+'|week-11|2|group-share-2',true);
 assert.equal(q('.script-fields input').value,input.value);
 await db.rpc('save_schedule_camp',{p_program:'ai',p_id:saved.id,p_version:1,p_term:8,p_open_date:saved.open_date,p_skips:[]});
 await createCamp(db);
 await w.__test.cloud.refresh();
 assert.ok(!q('#task-detail').open&&!q('#task-scripts-menu').open);
 assert.equal(q('#script-results').childElementCount,0);
 open();
 assert.equal(q('.script-fields input').value,'');
 assert.doesNotMatch(q('.script-body').textContent,/example\.invalid/);
 w.closeTaskDetail();
});

test('long term tracking uses ceremony anniversaries outside the timeline and persists completion',async()=>{
 const backend=server();const camp=await createCamp(backend);const page=await windowFor(backend);
 try{
  const w=page.w;
  for(const setup of [{openDate:'2030-01-06',skips:[]},{openDate:'2028-10-01',skips:[]},{openDate:'2030-01-06',skips:[3,8]}]){
   const current={term:1,...setup},weeks=w.campWeeks(current),closing=weeks.at(-1).sun;
   assert.equal(weeks.at(-1).n,13);
   const tracking=w.trackingTasks(current);
   assert.equal(tracking.length,3);
   assert.equal(w.dayDiff(closing,tracking[0].w.mon),14);
   assert.ok(tracking.every(entry=>!weeks.some(week=>week.key===entry.w.key)));
   if(setup.openDate==='2028-10-01'){
    assert.equal(w.fmtS(closing),'12/31');assert.equal(w.fmtS(tracking[1].w.mon),'2/28');assert.equal(w.fmtS(tracking[2].w.mon),'4/30');
   }
  }
  const current=w.__test.cloud.state.camps[0],weeks=w.campWeeks(current);
  const entry=w.trackingTasks(current)[0];
  const showToday=date=>{
   const el=w.document.createElement('div');
   el.innerHTML=w.todaySection([{camp:current,weeks,pos:w.campPos(weeks,date)}],date);
   return el;
  };
  assert.doesNotMatch(showToday(w.addD(entry.w.mon,-1)).textContent,new RegExp(entry.task.t));
  const onDate=showToday(entry.w.mon).querySelector('.followsec');
  assert.match(onDate.textContent,/持续跟进 · 完成后勾掉/);
  assert.match(onDate.textContent,new RegExp(entry.task.t));
  assert.match(onDate.textContent,/跟进考试证书/);
  const key=w.taskKey(entry.w,entry.task);
  await w.__test.cloud.setTask(camp.id+'|'+key,true);
  const later=showToday(w.addD(weeks.at(-1).sun,180)).querySelector('.followsec');
  assert.doesNotMatch(later.textContent,new RegExp(entry.task.t));
  assert.match(later.textContent,/初次回访高活跃学员/);
  assert.match(later.textContent,/追踪已回访学员的实践成果/);
  assert.equal(w.document.querySelector('#long-term-tracking'),null);
 }finally{page.close();}
});


test('each camp can edit its exam week and keeps course notices and saved exam tasks aligned',async()=>{
 const backend=server(),camp=await createCamp(backend,[6]),first=await windowFor(backend),second=await windowFor(backend);
 try{
  const w=first.w;
  const key='week-7|4|提醒报考学员完成实名认证';
  await w.__test.cloud.setTask(camp.id+'|'+key,true);
  w.openForm(1);
  assert.equal(w.document.querySelector('#f-exam-week').value,'7');
  w.document.querySelector('#f-exam-week').value='6';
  await w.saveForm(1);
  await second.w.__test.cloud.refresh();
  const saved=second.w.__test.cloud.state.camps[0];
  assert.equal(saved.examWeek,6);
  const weeks=w.campWeeks(saved);
  const course=week=>{
   const phase=weeks.find(p=>p.n===week);
   const task=w.weekTasks(phase).find(t=>t.id==='发布课程及打卡等更新提醒');
   assert.equal(w.taskKey(phase,task),`week-${week}|1|发布课程及打卡等更新提醒`);
   assert.match(task.t,/群发.*私信/);
   assert.match(task.d,/本期学员群.*本期全体学员群发私信/);
   return w.scriptsForTask(phase,task)[0].id;
  };
  assert.deepEqual([1,3,5,6,7,8].map(course),['course-w2','course-w4','course-w6','course-exam','course-w7','course-w8']);
  const exam=weeks.find(p=>p.type==='exam');
  assert.equal(weeks[weeks.indexOf(exam)-1].key,'rest-6');
  assert.ok(w.weekTasks(weeks.find(p=>p.n===4)).some(t=>/联系考试老师/.test(t.t)));
  assert.ok(w.weekTasks(weeks.find(p=>p.n===5)).some(t=>/发布本期工信部/.test(t.t)));
  const query=w.weekTasks(exam).find(t=>t.id==='exam-query');
  assert.equal(w.taskKey(exam,query),'week-7|5|exam-query');
  assert.ok(!weeks.some(week=>w.weekTasks(week).some(t=>w.taskKey(week,t)===key)));
  assert.equal(second.w.__test.cloud.state.tasks[camp.id+'|'+w.taskKey(exam,query)],undefined);
  assert.equal(second.w.__test.cloud.state.tasks[camp.id+'|'+key].completed,true);
  const later=w.campWeeks({...saved,examWeek:7});
  assert.equal(later.find(p=>p.n===6).courseScript,'course-w7');
  assert.equal(later.find(p=>p.n===7).courseScript,'course-exam');
  assert.equal(later.find(p=>p.n===8).courseScript,'course-w8');
 }finally{first.close();second.close();}
});
