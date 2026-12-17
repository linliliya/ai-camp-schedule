const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.JSDOM_MODULE || 'jsdom');
const source = name => fs.readFileSync(require.resolve('../'+name),'utf8');
const session = {user:{id:'staff',email:'staff@example.test'}};
const camp = (term=1) => ({id:'camp-'+term,term,open_date:'2026-11-29',exam_week:6,version:1,skips:[]});
const prompt = {id:'w1',title:'第一课',label:'第01周',body:'模拟课程正文'};
const conflict = {error:{code:'P0001',message:'schedule_conflict'}};

// JSDOM 仅执行仓内脚本。页面、提示词和登录请求均使用内存中的替身。
async function page(t,rows=[camp()]){
  const w = new JSDOM(source('index.html'),{
    url:'http://127.0.0.1:8902/',runScripts:'outside-only',pretendToBeVisual:true
  }).window;
  t.after(()=>{w.store?.stop();w.close();});
  const el = id=>w.document.getElementById(id);
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.fetch=async()=>({ok:false,status:404});
  w.confirm=()=>false;
  const db = {rows,writes:[],tasks:[],now:'2026-12-13T12:00:00+08:00'};
  w.Date = class extends Date{
    constructor(...args){super(...(args.length?args:[db.now]));}
    static now(){return Date.parse(db.now);}
  };
  const client = {
    auth:{
      getSession:async()=>({data:{session}}),signOut:async()=>({}),
      onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})
    },
    channel:()=>({on(){return this;},subscribe(){return this;}}),removeChannel(){},
    async rpc(name,p){
      if(name==='schedule_snapshot')return db.readError ? {error:db.readError}
        : {data:structuredClone({camps:db.rows,tasks:db.tasks})};
      if(name==='read_schedule_prompt_library')return db.readPrompts ? db.readPrompts() : {data:[prompt]};
      db.writes.push(p);
      if(db.writeError)return {error:db.writeError};
      if(name==='set_schedule_task'){
        if(p.p_camp_id==='camp-2')return conflict;
        db.tasks.push({camp_id:p.p_camp_id,task_key:p.p_task_key,version:1,completed:p.p_completed});
        return {data:db.tasks.at(-1)};
      }
      assert.equal(name,'save_schedule_camp');
      const target=db.rows.find(c=>c.id===p.p_id);
      if(!target || target.version!==p.p_version)return conflict;
      Object.assign(target,{term:p.p_term,open_date:p.p_open_date,skips:p.p_skips,
        exam_week:p.p_exam_week ?? target.exam_week,version:target.version+1});
      return {data:structuredClone(target)};
    }
  };
  w.supabase={createClient:()=>client};
  for(const script of ['config.js','cloud.js','task-scripts-data.js','task-scripts.js','prompt-library.js'])w.eval(source(script));
  const inline=[...w.document.scripts].filter(script=>!script.src).map(script=>script.textContent).join('\n');
  w.eval(source('data.js')+'\n'+inline+'\nwindow.store=cloud;');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(w.store.state.phase,'ready');
  return {w,db,el,store:w.store};
}

test('local fallback removes a late or already open team prompt on logout, account change or revocation',async t=>{
  const {w,db,el,store}=await page(t);
  let reply;
  db.readPrompts=()=>new Promise(resolve=>{reply=resolve;});
  const pending=w.PromptLibrary.open(store);
  await new Promise(resolve=>setImmediate(resolve));
  await store.signOut();
  reply({data:[prompt]});await pending;
  assert.equal(el('prompt-library').open,false);
  assert.equal(el('prompt-results').children.length,0);
  db.readPrompts=null;
  await store.setSession(session);
  const open=async()=>{
    await w.PromptLibrary.open(store);
    el('prompt-results').querySelector('button').click();
    assert.equal(el('prompt-body').textContent,prompt.body);
  };
  await open();
  await store.setSession({user:{id:'another',email:'another@example.test'}});
  assert.equal(el('prompt-body').textContent,'');
  await open();
  db.writeError={code:'42501'};db.readError={message:'offline'};
  await assert.rejects(store.setTask('camp-1|open|all|准备',true));
  assert.equal(el('prompt-library').open,false);
  assert.equal(el('prompt-body').textContent,'');
  assert.equal(el('camp-1'),null);
});

test('local prompts stay available offline and exact week matches precede body references',async t=>{
  const {w,el,store}=await page(t);
  w.fetch=async()=>({ok:true,json:async()=>[
    {id:'w2',title:'第二课',label:'第02周',body:'复习第 1 周'},prompt
  ]});
  await w.PromptLibrary.open(store);
  await store.signOut();
  assert.equal(el('prompt-library').open,true);
  for(const query of ['第1周','第01周','第 1 周']){
    el('prompt-search').value=query;
    el('prompt-search').dispatchEvent(new w.Event('input'));
    assert.equal(el('prompt-results').children.length,2);
    assert.match(el('prompt-results').firstChild.textContent,/第一课/);
  }
  el('prompt-results').querySelector('button').click();
  assert.equal(el('prompt-body').textContent,prompt.body);
});

test('unchanged snapshots preserve focus and stale auth events do not erase login input',async t=>{
  const {w,db,el,store}=await page(t);
  const button=el('sync-refresh');button.focus();
  await store.refresh();
  assert.equal(w.document.activeElement,button);
  db.readError={code:'PGRST301'};await store.refresh();
  const email=el('login-email');email.value='entry@example.test';
  el('login-password').value='test input';
  await store.refresh();await store.setSession(null);
  w.dispatchEvent(new w.Event('offline'));
  assert.equal(el('login-email'),email);assert.equal(email.value,'entry@example.test');
  assert.equal(el('login-password').value,'test input');
});

test('a finished camp can be renamed and rescheduled, and a selected teaching week survives a new break',async t=>{
  const {w,el,db,store}=await page(t,[{...camp(),open_date:'2026-01-04'}]);
  assert.ok(el('camp-1').classList.contains('ended'));
  w.openForm(1);el('f-term').value='11';el('f-date').value='2030-01-06';await w.saveForm(1);
  const selected=()=>el('camp-11').querySelector('.wkdot.viewing').textContent;
  assert.equal(selected(),'筹');
  assert.equal(db.writes.length,1);assert.match(el('notice').textContent,/已保存/);
  w.setView(11,w.campWeeks(store.state.camps[0]).findIndex(week=>week.key==='week-4'));
  w.openForm(11);el('f-skips').querySelector('[data-n="3"]').classList.add('on');await w.saveForm(11);
  assert.equal(selected(),'4');
  w.openForm(11);el('f-date').value='2030-01-13';await w.saveForm(11);
  assert.equal(selected(),'4');
  w.setView(11,w.campWeeks(store.state.camps[0]).findIndex(week=>week.key==='rest-3'));
  db.rows[0].skips=[];db.rows[0].version++;await store.refresh();
  assert.equal(selected(),'筹');
});

test('automatic week follows the day over a break, explicit selection is pinned until reset',async t=>{
  const {w,el,db,store}=await page(t,[{...camp(),skips:[3]}]);
  const selected=()=>el('camp-1').querySelector('.wkdot.viewing').textContent;
  assert.equal(selected(),'2');
  db.now='2026-12-13T23:59:59+08:00';await store.refresh();assert.equal(selected(),'2');
  db.now='2026-12-14T00:00:00+08:00';await store.refresh();assert.equal(selected(),'休');
  db.now='2026-12-21T12:00:00+08:00';await store.refresh();assert.equal(selected(),'3');
  w.setView(1,w.campWeeks(store.state.camps[0]).findIndex(week=>week.key==='week-2'));
  db.now='2026-12-28T12:00:00+08:00';await store.refresh();assert.equal(selected(),'2');
  assert.match(el('camp-1').querySelector('.follow-week').textContent,/回到本周/);
  w.setView(1,null);assert.equal(selected(),'4');
});

test('conflict keeps the draft, shows the current team version and requires explicit confirmation',async t=>{
  const {w,el,db}=await page(t);
  w.openForm(1);el('f-date').value='2026-12-20';
  Object.assign(db.rows[0],{version:2,open_date:'2026-12-06'});
  await w.saveForm(1);
  assert.equal(el('f-date').value,'2026-12-20');
  assert.match(el('camp-conflict').textContent,/2026-12-06/);
  await w.saveForm(1);
  await el('camp-reapply').onclick();
  assert.equal(db.writes.length,1,'no overwrite when confirmation is declined');
  w.confirm=message=>{assert.match(message,/2026-12-06.*2026-12-20/s);return true;};
  await el('camp-reapply').onclick();
  assert.deepEqual(db.writes.map(p=>p.p_version),[1,2]);
  assert.equal(db.rows[0].open_date,'2026-12-20');
  assert.equal(el('f-date'),null);
});

test('failed conflict refresh offers retry and allows discarding a draft without another write',async t=>{
  const {w,el,db,store}=await page(t);
  w.openForm(1);el('f-date').value='2026-12-20';
  Object.assign(db.rows[0],{version:2,open_date:'2026-12-06'});
  db.readError={message:'offline'};await w.saveForm(1);
  assert.match(el('notice').textContent,/无法读取最新/);
  assert.equal(el('camp-reapply'),null);assert.equal(el('f-date').value,'2026-12-20');
  db.readError=null;await store.refresh();
  el('camp-reload').click();
  assert.equal(el('f-date').value,'2026-12-06');assert.equal(db.writes.length,1);
});

test('confirmed save and failed read are reported separately without prompting another submission',async t=>{
  const {w,el,db,store}=await page(t);
  w.openForm(1);el('f-date').value='2026-12-20';
  db.readError={message:'offline'};await w.saveForm(1);
  assert.equal(db.writes.length,1);assert.equal(db.rows[0].open_date,'2026-12-20');
  assert.match(el('notice').textContent,/已保存.*本页还未更新.*无需重复提交/);
  assert.equal(el('f-date'),null);assert.ok(w.document.querySelector('.syncbar.offline'));
  db.readError=null;await store.refresh();
  assert.equal(store.state.camps[0].openDate,'2026-12-20');
  assert.match(el('notice').textContent,/本页已更新/);
});

test('a deleted camp cannot be recreated or overwrite another camp with the same number',async t=>{
  const {w,el,db,store}=await page(t);
  w.openForm(1);el('f-date').value='2026-12-20';
  db.rows=[{...camp(),id:'replacement'}];await store.refresh();
  await w.saveForm(1);
  assert.equal(db.writes.length,0);
  assert.equal(el('f-date').value,'2026-12-20');
  assert.match(el('camp-conflict').textContent,/已被删除/);
  assert.equal(el('camp-reapply'),null);
});

test('a rendering error after a successful write is not reported as a failed save',async t=>{
  const {w,el,db,store}=await page(t);
  const render=w.render;
  w.openForm(1);el('f-date').value='2026-12-20';
  const errors=[];
  w.console.error=message=>errors.push(message);
  w.render=()=>{throw new Error('simulated render error');};
  await w.saveForm(1);
  assert.ok(errors.length);assert.equal(db.writes.length,1);
  assert.equal(db.rows[0].open_date,'2026-12-20');
  assert.equal(store.state.online,true);
  assert.match(el('notice').textContent,/已保存.*无需重复提交/);
  w.render=render;await store.refresh();
  assert.match(el('notice').textContent,/本页已更新/);
});

test('failed logout clears data immediately and lets the user retry without restoring the old session',async t=>{
  const {w,el,store}=await page(t);
  let finish;
  store.client.auth.signOut=()=>new Promise(resolve=>{finish=resolve;});
  const pending=w.logout();
  assert.equal(el('camp-1'),null);assert.equal(store.state.user,null);
  await new Promise(resolve=>setImmediate(resolve));
  finish({error:{message:'offline'}});await pending;
  assert.ok(el('retry-logout'));assert.match(el('login-error').textContent,/尚未确认/);
  store.client.auth.signOut=async()=>({});
  await el('retry-logout').onclick();
  assert.equal(el('retry-logout'),null);assert.equal(el('login-error').textContent,'');
});

test('partial batch reports saved, unconfirmed, and untouched camps separately',async t=>{
  const {w,el,db}=await page(t,[camp(1),camp(2),camp(3)]);
  await w.toggleDone(w.ckId(db.rows.map(c=>c.id+'|week-2|3|分享')));
  assert.deepEqual(db.writes.map(p=>p.p_camp_id),['camp-1','camp-2']);
  assert.match(el('notice').textContent,/第 1 期已保存.*第 2 期未确认保存.*第 3 期尚未提交/);
});
