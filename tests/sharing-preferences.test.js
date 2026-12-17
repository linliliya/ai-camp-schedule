const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require(process.env.JSDOM_MODULE || 'jsdom');

const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
function page(t,storage={}){
  const w=new JSDOM(read('index.html'),{url:'https://schedule.test/',runScripts:'outside-only'}).window;
  t.after(()=>w.close());
  w.fetch=()=>assert.fail('preferences must stay in this browser');
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async value=>{w.copied=value;}}});
  for(const [key,value] of Object.entries(storage))w.localStorage.setItem(key,value);
  w.InternalAccess={ready:Promise.resolve(false)};
  w.state={phase:'ready',online:true,user:{id:'teacher-a',email:'personal-address@example.test'}};
  const inline=[...w.document.scripts].filter(s=>!s.src).map(s=>s.textContent).join('\n');
  w.eval(read('data.js')+'\n'+inline+'\ncloud={state:window.state};window.topics=sharingTasks;');
  const get=id=>w.document.getElementById(id);
  const panel=day=>w.groupReminder([{weeks:[{type:'regular',n:3}],pos:0}],new w.Date(2026,11,13+day));
  return {w,get,panel,guide:get('sharing-guide'),setup:get('agent-setup')};
}

test('confirmed delivery, clipboard and optional reminder match after reload, independently by topic',async t=>{
  const {w,get,panel}=page(t);
  w.openSetup(3);
  get('want-email').click();
  get('want-board').click();
  get('want-reminder').click();
  get('daily-at').value='17:05';
  get('daily-at').dispatchEvent(new w.Event('input',{bubbles:true}));
  await w.copySetup();
  const confirmed=w.copied;
  assert.match(confirmed,/每周三北京时间 17:05/);
  assert.match(confirmed,/私人工作台/);
  assert.doesNotMatch(confirmed,/QQ 邮箱|## 投递/);
  assert.equal(w.setupDone(3),false);
  w.finishSetup();
  assert.equal(w.setupDone(3),true);
  assert.equal(w.localStorage.length,1);
  assert.deepEqual(JSON.parse(w.localStorage.getItem(w.setupKey(3))),{
    email:false,board:true,reminder:{daily:false,at:'17:05'}
  });
  assert.doesNotMatch(panel(3),/QQ 邮箱|setup-entry-3/);
  assert.match(panel(3),/私人工作台/);
  assert.match(panel(2),/QQ 邮箱/);
  const week={n:3,key:'week-3',type:'regular'};
  const task=w.taskHtml(w.topics[1],3,week);
  assert.match(task,/私人工作台/);
  assert.doesNotMatch(task,/QQ 邮箱/);
  assert.match(w.taskHtml(w.topics[0],3,week),/QQ 邮箱/);
  const next=page(t,{...w.localStorage});
  next.w.openSharing(3);
  await next.w.copySharing();
  assert.equal(next.w.copied,confirmed);
  assert.equal(next.guide.querySelector('a'),null);
  assert.match(next.guide.querySelector('.primary').textContent,/私人工作台/);
  next.w.openSetup(3);
  assert.equal(next.get('want-email').checked,false);
  assert.equal(next.get('want-board').checked,true);
  assert.equal(next.get('daily-at').value,'17:05');
  assert.equal(next.w.setupText(),confirmed);
  next.setup.close();
  next.w.openSharing(4);
  await next.w.copySharing();
  assert.match(next.w.copied,/QQ 邮箱/);
  assert.doesNotMatch(next.w.copied,/私人工作台|17:05/);
});

test('dialog-only delivery, daily reminders, legacy done flags and explicit reset coexist',async t=>{
  const {w,get,setup,panel}=page(t);
  w.localStorage.setItem(w.setupKey(2),'done');
  assert.equal(w.setupDone(2),true);
  assert.doesNotMatch(panel(2),/setup-entry-2/);
  w.openSharing(2);
  assert.match(get('sharing-guide').querySelector('[role=status]').textContent,/旧版只记录了配置完成/);
  get('sharing-guide').close();
  for(const day of [2,3,4]){
    w.openSetup(day);
    assert.equal(get('want-email').checked,true);
    get('want-email').click();
    if(day===4){
      get('want-reminder').click();
      get('remind-cycle').value='daily';
    }
    w.finishSetup();
    w.openSharing(day);
    await w.copySharing();
    assert.match(w.copied,/仅在当前对话交付/);
    assert.doesNotMatch(w.copied,/QQ 邮箱|私人工作台/);
  }
  assert.match(w.copied,/每天北京时间 10:30/);
  assert.doesNotMatch(panel(1),/QQ 邮箱|setup-entry-/);
  w.openSetup(4,true);
  assert.match(w.setupText(),/QQ 邮箱/);
  setup.close();
  w.openSetup(4);
  assert.equal(w.setupText(),w.copied,'canceling a reset preserves confirmed options');
  w.openSetup(4,true);
  w.finishSetup();
  assert.match(panel(4),/QQ 邮箱/);
  assert.doesNotMatch(panel(2),/QQ 邮箱/);
  assert.doesNotMatch(w.sharingTaskDescription(w.topics[0]),/QQ 邮箱/);
});

test('switching accounts cannot save a stale dialog or copy another account’s prompt',async t=>{
  const {w,get,setup,guide}=page(t);
  w.openSetup(2);
  get('want-email').click();
  w.finishSetup();
  w.openSharing(2);
  w.openSetup(3);
  w.state.user={id:'teacher-b'};
  w.finishSetup();
  assert.equal(w.setupDone(3),false);
  assert.match(setup.querySelector('[role=status]').textContent,/账号已变更/);
  setup.close();
  await w.copySharing();
  assert.equal(w.copied,undefined);
  assert.match(guide.querySelector('[role=status]').textContent,/重新复制/);
  await w.copySharing();
  assert.match(w.copied,/QQ 邮箱/);
  assert.equal(w.setupDone(2),false);
  w.state.user={id:'teacher-a'};
  w.openSharing(2);
  await w.copySharing();
  assert.doesNotMatch(w.copied,/QQ 邮箱/);
});

test('broken preferences, an empty reminder time and a blocked save never confirm settings',async t=>{
  const {w,get,setup}=page(t);
  for(const value of ['not JSON','null','{"email":"false","board":false,"reminder":null}',
    '{"email":false,"board":false,"reminder":{"daily":true,"at":"99:99"}}']){
    w.localStorage.setItem(w.setupKey(2),value);
    assert.equal(w.setupDone(2),false);
  }
  w.openSetup(2);
  get('want-reminder').click();
  get('daily-at').value='';
  await w.copySetup();
  assert.equal(w.copied,undefined);
  w.finishSetup();
  assert.equal(w.setupDone(2),false);
  assert.match(setup.querySelector('[role=status]').textContent,/提醒时间/);
  get('daily-at').value='16:20';
  w.Storage.prototype.setItem=()=>{throw new Error('quota');};
  w.finishSetup();
  assert.match(setup.querySelector('[role=status]').textContent,/无法保存/);
  assert.equal(setup.open,true);
  assert.equal(w.setupDone(2),false);
});
