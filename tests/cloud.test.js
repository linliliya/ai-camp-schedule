const test = require('node:test');
const assert = require('node:assert/strict');
const { Store, parseShare, readLegacy, normalizeCamp } = require('../cloud.js');
const copy = x => JSON.parse(JSON.stringify(x));
const session = { user: { id: 'member', email: 'member@example.test' } };
const row = { id:'camp', term:1, open_date:'2030-01-06', skips:[], version:1 };
function client(execute = () => ({ camps:[row], tasks:[] })) {
  return {
    rpc: async (name,params) => ({ data:await execute(name,params), error:null }),
    auth: { getSession:async()=>({data:{session}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({}) },
    channel:()=>({on(){return this},subscribe(){return this}}),removeChannel(){},
  };
}

test('legacy links validate actual dates and never write browser storage', () => {
  assert.equal(parseShare('#1:2026-02-30').length,0);
  assert.equal(parseShare('#%broken').length,0);
  assert.equal(parseShare('#1x:2026-01-01').length,0);
  assert.equal(parseShare('#1:2026-01-01,1:2026-02-01').length,0);
  assert.equal(parseShare('#1:2028-02-29:3.6').length,1);
  const store={getItem:key=>key==='camps'?JSON.stringify([{term:2,openDate:'2026-01-04',skips:[]}]):'{"old-task":1}',setItem(){assert.fail('must not overwrite legacy data')}};
  const old=readLegacy(store,'#1:2026-01-04','camps','done');
  assert.equal(old.local[0].term,2);assert.equal(old.shared[0].term,1);assert.equal(old.done['old-task'],1);
  assert.throws(()=>normalizeCamp({term:1.3,openDate:'2026-01-04',skips:[]}));
});

test('slow snapshots are applied and a burst of updates queues one follow-up read', async () => {
  const store=new Store(client(),'ai');await store.setSession(session);
  const pending=[];store.client.rpc=()=>new Promise(resolve=>pending.push(resolve));
  const first=store.refresh(),others=Array.from({length:6},()=>store.refresh());
  assert.equal(pending.length,1);
  pending[0]({data:{camps:[{...row,term:2}],tasks:[]}});assert.equal(await first,true);
  assert.equal(store.state.camps[0].term,2);
  await Promise.resolve();
  assert.equal(pending.length,2);
  pending[1]({data:{camps:[{...row,term:3}],tasks:[]}});
  assert.ok((await Promise.all(others)).every(Boolean));
  assert.equal(store.state.camps[0].term,3);store.stop();
});

test('late snapshots and queued updates from a previous login cannot affect the next user', async () => {
  const store=new Store(client(),'ai');await store.setSession(session);
  let release;
  store.client.rpc=()=>new Promise(resolve=>{release=resolve;});
  const first=store.refresh(),next=store.refresh();
  let reads=0;
  store.client.rpc=async()=>{reads++;return {data:{camps:[{...row,term:8}],tasks:[]}};};
  await store.setSession({user:{id:'other'}});
  release({data:{camps:[row],tasks:[]}});
  assert.deepEqual(await Promise.all([first,next]),[false,false]);
  assert.equal(reads,1);assert.equal(store.state.camps[0].term,8);store.stop();
});

test('a write invalidates an earlier read and waits for a fresh snapshot',async()=>{
  const store=new Store(client(),'ai');await store.setSession(session);
  const reads=[];store.client.rpc=name=>name==='schedule_snapshot'
    ? new Promise(resolve=>reads.push(resolve))
    : Promise.resolve({data:{...row,term:2}});
  const first=store.refresh(),queued=store.refresh();
  const write=store.save({term:2,openDate:row.open_date,skips:[]},row);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(store.state.busy,true);
  assert.equal(reads.length,1);
  reads[0]({data:{camps:[{...row,term:3}],tasks:[]}});
  assert.equal(await first,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(store.state.camps[0].term,1);
  assert.equal(reads.length,2);
  reads[1]({data:{camps:[{...row,term:2}],tasks:[]}});
  await Promise.all([write,queued]);
  assert.equal(store.state.camps[0].term,2);assert.equal(store.state.busy,false);store.stop();
});

test('write denial is authoritative even when no network is available for a subsequent read',async()=>{
  for(const [code,phase] of [['42501','blocked'],['PGRST301','login']]){
    const store=new Store(client(),'ai');await store.setSession(session);
    let reads=0;
    store.client.rpc=async name=>{
      if(name==='schedule_snapshot'){reads++;throw new Error('offline');}
      return {error:{code}};
    };
    await assert.rejects(store.setTask('camp|open|all|准备',true),e=>e.code===(code==='42501'?'member':'auth'));
    assert.equal(reads,0);assert.equal(store.state.phase,phase);
    assert.deepEqual(store.state.camps,[]);assert.deepEqual(store.state.tasks,{});
    assert.equal(store.state.busy,false);assert.equal(store.state.online,false);
    assert.ok(!store.timer && !store.channel);
    if(phase==='login'){
      assert.equal(store.state.user,null);assert.equal(await store.refresh(),false);
    }else{
      store.client.rpc=client().rpc;await store.refresh();
      assert.equal(store.state.phase,'ready');assert.ok(store.timer && store.channel);
    }
    store.stop();
  }
});

test('delayed errors from an earlier account cannot reject the current user',async()=>{
  const store=new Store(client(),'ai');await store.setSession(session);
  let release;
  store.client.rpc=()=>new Promise(resolve=>{release=resolve;});
  const pending=store.rpc('read_schedule_prompt_library');
  store.client.rpc=client().rpc;await store.setSession({user:{id:'other'}});
  release({error:{code:'42501'}});
  await assert.rejects(pending);
  assert.equal(store.state.user.id,'other');assert.equal(store.state.phase,'ready');store.stop();
});

test('slow polling coalesces realtime alerts, throttles hidden tabs and refreshes on return',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  const backend=client();
  let realtime;
  backend.channel=()=>({on(_type,_options,callback){realtime=callback;return this;},subscribe(){return this;}});
  const store=new Store(backend,'ai');await store.setSession(session);
  t.after(()=>store.stop());
  const pending=[];
  backend.rpc=()=>new Promise(resolve=>pending.push(resolve));
  t.mock.timers.tick(15000);
  assert.equal(pending.length,1);
  for(let i=0;i<6;i++){
    t.mock.timers.tick(15000);
    realtime();realtime();t.mock.timers.tick(150);
    assert.equal(pending.length,i+1);
    pending[i]({data:{camps:[{...row,term:i+2}],tasks:[]}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(store.state.camps[0].term,i+2);
    assert.equal(pending.length,i+2);
  }
  pending.at(-1)({data:{camps:[row],tasks:[]}});
  await new Promise(resolve=>setImmediate(resolve));
  let calls=0;
  backend.rpc=async()=>{calls++;return {data:{camps:[],tasks:[]}};};
  store.setHidden(true);realtime();t.mock.timers.tick(45000);
  assert.equal(calls,0);
  t.mock.timers.tick(15000);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,1);
  await store.setHidden(false);assert.equal(calls,2);
});

test('logout supersedes a delayed initial session and silent token renewal cannot reopen the gate',async t=>{
  const backend=client();
  let notify,finish;
  backend.auth.onAuthStateChange=callback=>{notify=callback;return {data:{subscription:{unsubscribe(){}}}};};
  backend.auth.getSession=()=>new Promise(resolve=>{finish=resolve;});
  const store=new Store(backend,'ai');
  t.after(()=>store.stop());
  const start=store.start();
  notify('SIGNED_OUT',null);
  finish({data:{session}});await start;
  await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(store.state.phase,'login');
  notify('TOKEN_REFRESHED',session);
  await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(store.state.phase,'login');assert.deepEqual(store.state.camps,[]);
  await store.setSession(session);
  backend.rpc=async()=>({status:401,error:{message:'unauthorized'}});
  await store.refresh();assert.equal(store.state.phase,'login');
  assert.ok(!store.timer && !store.channel);
});

test('logout discards in-flight snapshots and removes team data', async () => {
  const store=new Store(client(),'ai');await store.setSession(session);
  let resolve;store.client.rpc=()=>new Promise(r=>resolve=r);const pending=store.refresh();
  await store.setSession(null);resolve({data:{camps:[row],tasks:[]}});await pending;
  assert.equal(store.state.phase,'login');assert.deepEqual(store.state.camps,[]);store.stop();
});

test('an in-flight success from before disconnection does not unlock stale edits',async()=>{
  const store=new Store(client(),'ai');await store.setSession(session);
  let resolve;store.client.rpc=()=>new Promise(r=>resolve=r);
  const read=store.refresh();
  store.markOffline();
  resolve({data:{camps:[{...row,term:8}],tasks:[]}});
  assert.equal(await read,false);assert.equal(store.state.online,false);
  assert.equal(store.state.camps[0].term,1);
  await assert.rejects(store.save({term:2,openDate:row.open_date},row));
  store.client.rpc=client().rpc;
  assert.equal(await store.refresh(),true);assert.equal(store.state.online,true);
  store.stop();
});

test('server rejection never marks a task completed and preserves the server version', async () => {
  const calls=[];
  const store=new Store(client((name,params)=>{
    calls.push([name,params]);
    if(name==='set_schedule_task')throw {code:'P0001',message:'schedule_conflict'};
    return {camps:[row],tasks:[{camp_id:'camp',task_key:'open|all|准备',completed:false,version:3}]};
  }),'ai');await store.setSession(session);
  await assert.rejects(store.setTask('camp|open|all|准备',true),e=>e.code==='conflict');
  assert.equal(store.state.tasks['camp|open|all|准备'].completed,false);
  assert.equal(calls.find(([name])=>name==='set_schedule_task')[1].p_version,3);store.stop();
});

test('connection loss keeps the last snapshot read-only; membership removal clears it', async () => {
  const store=new Store(client(),'crawler');await store.setSession(session);
  store.client.rpc=async()=>{throw new Error('Failed to fetch')};await store.refresh();
  assert.equal(store.state.camps.length,1);assert.equal(store.state.online,false);
  await assert.rejects(store.save({term:2,openDate:'2030-01-06',skips:[]},null));
  store.client.rpc=async()=>({error:{code:'42501',message:'schedule_members_only'}});await store.refresh();
  assert.equal(store.state.phase,'blocked');assert.equal(store.state.camps.length,0);store.stop();
});

test('editing sends the captured version, not a refreshed version', async () => {
  let params;
  const store=new Store(client((name,p)=>{
    if(name==='save_schedule_camp'){params=p;return row;}
    return {camps:[{...row,version:7}],tasks:[]};
  }),'ai');await store.setSession(session);
  await store.save({term:2,openDate:'2030-01-06',skips:[]},{id:'camp',version:4});
  assert.equal(params.p_version,4);assert.equal(params.p_program,'ai');store.stop();
});
