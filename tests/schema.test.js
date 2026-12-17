const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const { PGlite }=require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

test('database permissions, program isolation, stale edits, imports and shared task progress',async()=>{
 const pg=new PGlite();
 const member='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
 try{
  await pg.exec(`create role anon; create role authenticated; create schema auth;
   create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create function public.is_camp_review_member() returns boolean language sql stable as $$select auth.uid()='${member}'::uuid$$;
   grant usage on schema auth,public to anon,authenticated;
   insert into auth.users values('${member}'),('${other}');`);
  const migration=fs.readFileSync(require.resolve('../setup.sql'),'utf8');await pg.exec(migration);await pg.exec(migration);
  const identity=async(id,role='authenticated')=>{await pg.exec('reset role');await pg.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await pg.exec('set role '+role);};
  const rpc=async(name,params,casts)=> (await pg.query(`select public.${name}(${params.map((_,i)=>'$'+(i+1)+(casts?.[i]?'::'+casts[i]:'')).join(',')}) as value`,params)).rows[0].value;
  const save=(program,term,id=null,version=null,date='2030-01-06')=>rpc('save_schedule_camp',[program,id,version,term,date,[]],['text','uuid','integer','integer','date','integer[]']);
  const saveExam=(program,term,id,version,exam)=>rpc('save_schedule_camp',[program,id,version,term,'2030-01-06',[],exam],['text','uuid','integer','integer','date','integer[]','integer']);
  const snapshot=p=>rpc('schedule_snapshot',[p]);
  const setTask=(p,id,key,v,done)=>rpc('set_schedule_task',[p,id,key,v,done],['text','uuid','text','integer','boolean']);
  const importCamps=(p,rows)=>rpc('import_schedule_camps',[p,JSON.stringify(rows)],['text','jsonb']);
  const promptFixture=[{id:'sample',title:'示例',label:'',body:'# 完整正文\n\n含 Markdown'}];
  await pg.query('insert into public.schedule_prompt_library (program, prompts) values ($1, $2::jsonb)', ['ai', JSON.stringify(promptFixture)]);
  const prompts=p=>rpc('read_schedule_prompt_library',[p]);
  await identity('','anon');await assert.rejects(snapshot('ai'),e=>e.code==='42501');
  await assert.rejects(prompts('ai'),e=>e.code==='42501');
  await assert.rejects(saveExam('ai',1,null,null,6),e=>e.code==='42501');
  await identity(other);await assert.rejects(snapshot('ai'),/schedule_members_only/);
  await assert.rejects(prompts('ai'),/schedule_members_only/);
  await identity(member);
  assert.deepEqual(await prompts('ai'),promptFixture);
  assert.deepEqual(await prompts('crawler'),[]);
  await assert.rejects(pg.query('select prompts from public.schedule_prompt_library'),e=>e.code==='42501');
  const ai=await save('ai',1),crawler=await save('crawler',1);
  assert.notEqual(ai.id,crawler.id);assert.equal((await snapshot('ai')).camps.length,1);
  await assert.rejects(save('ai',1),e=>e.code==='23505');
  await assert.rejects(pg.query('update public.schedule_camps set term=9'),e=>e.code==='42501');
  const task=await setTask('ai',ai.id,'open|all|测试任务',0,true);
  await setTask('ai',ai.id,'open|all|另一任务',0,true);
  await assert.rejects(setTask('crawler',ai.id,'open|all|测试任务',0,true),/schedule_conflict/);
  await assert.rejects(setTask('ai',ai.id,'open|all|测试任务',0,false),/schedule_conflict/);
  const unchecked=await setTask('ai',ai.id,task.task_key,task.version,false);assert.equal(unchecked.version,2);
  await assert.rejects(setTask('ai',ai.id,task.task_key,task.version,true),/schedule_conflict/);
  assert.equal((await snapshot('ai')).tasks.filter(t=>t.completed).length,1);
  assert.equal(ai.exam_week,7);
  await assert.rejects(saveExam('ai',1,ai.id,1,13),e=>e.code==='23514');
  const edited=await saveExam('ai',1,ai.id,1,6);assert.equal(edited.exam_week,6);
  const renamed=await save('ai',2,ai.id,edited.version);assert.equal(renamed.id,ai.id);assert.equal(renamed.exam_week,6);
  await assert.rejects(save('ai',3,ai.id,1),/schedule_conflict/);
  assert.equal((await snapshot('ai')).tasks.length,2);
  const imported=await importCamps('ai',[
   {term:2,open_date:'2040-01-01',skips:[],completed_tasks:['open|all|旧任务']},
   {term:3,open_date:'2030-02-03',skips:[2],exam_week:8,completed_tasks:['rest-2|all|测试导入任务']}
  ]);
  assert.deepEqual(imported.inserted,[3]);assert.deepEqual(imported.skipped,[2]);
  assert.equal((await snapshot('ai')).camps.find(c=>c.id===ai.id).open_date,'2030-01-06');
  const prep=vm.runInNewContext(fs.readFileSync(require.resolve('../data.js'),'utf8')+';SOP_PREP');
  const importedCamp=(await snapshot('ai')).camps.find(c=>c.term===3);
  assert.equal(importedCamp.exam_week,8);
  for(const item of prep){
   const key=`${item.idWeek || 'prep'}|${item.idDay ?? item.day}|${item.id || item.t}`;
   const saved=await setTask('ai',importedCamp.id,key,0,true);
   assert.equal(saved.completed,true,'preparation tasks save under the existing database constraint');
  }
  const closing=vm.runInNewContext(fs.readFileSync(require.resolve('../data.js'),'utf8')+';[...SOP_CLOSING,...SOP_TRACKING]');
  for(const item of closing){
   const key=`${item.idWeek || 'week-13'}|${item.idDay ?? item.day}|${item.id || item.t}`;
   const saved=await setTask('ai',importedCamp.id,key,0,true);
   assert.equal(saved.completed,true,'week thirteen saves through the deployed task-key constraint');
  }
  await assert.rejects(importCamps('ai',[
   {term:4,open_date:'2030-02-03',skips:[],completed_tasks:[]},
   {term:5,open_date:'2030-02-03',skips:[],completed_tasks:['invalid-key']}
  ]));
  assert.equal((await snapshot('ai')).camps.some(c=>c.term===4),false,'import rolls back entirely');
  await rpc('delete_schedule_camp',['ai',ai.id,renamed.version],['text','uuid','integer']);
  assert.equal((await snapshot('ai')).camps.some(c=>c.id===ai.id),false);
  assert.equal((await snapshot('ai')).tasks.some(t=>t.camp_id===ai.id),false);
  await assert.rejects(setTask('ai',ai.id,'open|all|另一任务',1,false),/schedule_conflict/);
  assert.equal((await snapshot('crawler')).camps[0].id,crawler.id);
  await identity(other);assert.equal((await pg.query('select * from public.schedule_camps')).rows.length,0);
  await assert.rejects(importCamps('ai',[]),/schedule_members_only/);
  await pg.exec('reset role');assert.equal((await pg.query('select count(*)::int as n from public.schedule_tasks where camp_id=$1',[ai.id])).rows[0].n,2,'soft deletion preserves recovery data');
 }finally{await pg.close();}
});

const setup=fs.readFileSync(require.resolve('../setup.sql'),'utf8');
const identities=`
 create role anon; create role authenticated;
 create schema auth;
 create table auth.users(id uuid primary key, role_name text, active boolean not null default true);
 create function auth.uid() returns uuid language sql stable as $$
   select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
 $$;
 grant usage on schema auth,public to anon,authenticated;
 insert into auth.users values
   ('00000000-0000-0000-0000-000000000001','staff',true),
   ('00000000-0000-0000-0000-000000000002','analyst',true),
   ('00000000-0000-0000-0000-000000000003','admin',true),
   ('00000000-0000-0000-0000-000000000004','admin',false),
   ('00000000-0000-0000-0000-000000000005','crawler-only',true);
`;
// The host owns the app list. Model a narrower, single-app account as well.
const apps=`
 create function public.has_app_access(p_app text)
 returns boolean language sql stable security definer set search_path='' as $$
   select exists(select 1 from auth.users u where u.id=auth.uid() and u.active and
      (u.role_name in ('admin','analyst') or
       u.role_name='staff' and p_app in ('ai','crawler') or
       u.role_name='crawler-only' and p_app='crawler'))
 $$;
 create or replace function public.is_camp_review_member()
 returns boolean language sql stable as $$select public.has_app_access('camp-review')$$;
`;
// Simulate the host taking ownership after the schedule tables exist.
const hostAccess=`
 create or replace function public.schedule_require_member(p_program text)
 returns void language plpgsql security definer set search_path='' as $$
 begin
   if p_program is null or p_program not in ('ai','crawler') then
     raise exception 'schedule_invalid_program' using errcode='22023';
   end if;
   if not public.has_app_access(p_program) then
     raise exception 'schedule_members_only' using errcode='42501';
   end if;
 end;
 $$;
 drop policy if exists schedule_camps_member_read on public.schedule_camps;
 create policy schedule_camps_member_read on public.schedule_camps for select to authenticated
   using (public.has_app_access(program));
 drop policy if exists schedule_tasks_member_read on public.schedule_tasks;
 create policy schedule_tasks_member_read on public.schedule_tasks for select to authenticated
   using (public.has_app_access(program) and exists(
      select 1 from public.schedule_camps c where c.id=camp_id and c.deleted_at is null));
`;

const denied=error=>error.code==='42501';
const authAs=async(pg,n)=>{
 await pg.exec('reset role');
 await pg.query("select set_config('request.jwt.claim.sub',$1,false)",[n?'00000000-0000-0000-0000-00000000000'+n:'']);
 await pg.exec('set role authenticated');
};
const seed=`
 insert into public.schedule_camps (id,program,term,open_date) values
   ('00000000-0000-0000-0000-000000000101','ai',1,'2030-01-06'),
   ('00000000-0000-0000-0000-000000000102','crawler',1,'2030-01-06');
 insert into public.schedule_tasks(camp_id,program,task_key,completed)
   select id,program,'open|all|准备',false from public.schedule_camps;
 insert into public.schedule_prompt_library values ('ai','[{"id":"sample"}]');
`;

async function checkAccess(pg){
 for(const [id,canUse] of [[1,['ai','crawler']],[2,['ai','crawler']],[3,['ai','crawler']],[4,[]],[5,['crawler']],[0,[]]]){
  await authAs(pg,id);
  for(const relation of ['schedule_camps','schedule_tasks']){
   const visible=(await pg.query('select distinct program from public.'+relation+' order by program')).rows;
   assert.deepEqual(visible.map(row=>row.program),canUse,'row access for '+id+' in '+relation);
  }
  await assert.rejects(pg.query('select * from public.schedule_prompt_library'),denied);
  await assert.rejects(pg.query('update public.schedule_camps set exam_week=4'),denied);
  await assert.rejects(pg.query('update public.schedule_tasks set completed=true'),denied);
  for(const program of ['ai','crawler']){
   const campId='00000000-0000-0000-0000-00000000010'+(program==='ai'?1:2);
   const run=async(sql,...args)=>(await pg.query(sql,[program,...args])).rows[0].value;
   const snapshot=()=>run('select schedule_snapshot($1) as value');
   const prompts=()=>run('select read_schedule_prompt_library($1) as value');
   const edit=()=>run("select save_schedule_camp($1,$2,1,1,'2030-01-06','{}',8) as value",campId);
   const toggle=()=>run("select set_schedule_task($1,$2,'open|all|准备',1,true) as value",campId);
   const create=()=>run("select save_schedule_camp($1,null,null,2,'2030-01-13','{}',4) as value");
   if(!canUse.includes(program)){
    for(const op of [snapshot,prompts,edit,toggle,create])await assert.rejects(op(),denied);
    continue;
   }
   await pg.exec('begin');
   try{
    assert.equal((await snapshot()).camps.length,1);
    assert.deepEqual(await prompts(),program==='ai'?[{id:'sample'}]:[]);
    assert.equal((await edit()).exam_week,8);
    assert.equal((await toggle()).completed,true);
    assert.equal((await create()).exam_week,4);
    const after=await snapshot();
    assert.deepEqual(after.camps.map(c=>c.exam_week),[8,4]);
    assert.equal(after.tasks[0].completed,true);
   }finally{await pg.exec('rollback');}
  }
 }
 await pg.exec('reset role');
}

test('schedule setup checks identity and membership before DDL, and refuses partial authorization',async()=>{
 const pg=new PGlite();
 try{
  await assert.rejects(pg.exec(setup),/schedule_auth_dependencies_missing/);
  await pg.exec(identities);
  await assert.rejects(pg.exec(setup),/schedule_membership_missing/);
  assert.equal((await pg.query("select to_regclass('public.schedule_camps') as c")).rows[0].c,null);
  await pg.exec("create function public.has_app_access(text) returns text language sql as $$select 'yes'::text$$;");
  await assert.rejects(pg.exec(setup),/schedule_membership_missing/);
  await pg.exec('drop function public.has_app_access(text);');
  await pg.exec(apps);
  await pg.exec(setup);
  await pg.exec('revoke select on public.schedule_tasks from authenticated;');
  await assert.rejects(pg.exec(setup),/schedule_grants_restricted/);
  await pg.exec('grant select on public.schedule_tasks to authenticated; revoke execute on function public.set_schedule_task(text,uuid,text,integer,boolean) from authenticated;');
  await assert.rejects(pg.exec(setup),/schedule_grants_restricted/);
  await pg.exec('grant execute on function public.set_schedule_task(text,uuid,text,integer,boolean) to authenticated;');
  await pg.exec('drop policy schedule_tasks_member_read on public.schedule_tasks;');
  await assert.rejects(pg.exec(setup),/schedule_access_incomplete/);
  assert.equal((await pg.query("select count(*)::int as n from pg_policies where tablename='schedule_tasks'")).rows[0].n,0);
 }finally{await pg.close();}
});

test('new schedule installs use the app scope when available and preserve it on repeat',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec(identities+apps);
  await pg.exec(setup);
  await pg.exec(seed);
  await checkAccess(pg);
  await pg.exec('drop function public.is_camp_review_member();');
  await pg.exec(setup);
  await checkAccess(pg);
 }finally{await pg.close();}
});

test('legacy membership fails closed on null and host-managed upgrades keep both RPC and RLS',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec(identities+`
   create function public.is_camp_review_member() returns boolean language sql stable as $$select null::boolean$$;
  `);
  await pg.exec(setup);
  await pg.exec(seed);
  await authAs(pg,1);
  await assert.rejects(pg.query("select schedule_snapshot('ai')"),denied);
  await pg.exec('reset role');
  await pg.exec(apps+hostAccess);
  await checkAccess(pg);
  const readAuth=async()=> (await pg.query(`
    select pg_get_functiondef('public.schedule_require_member(text)'::regprocedure) as guard,
      (select array_agg(oid order by oid) from pg_policy where polrelid in
        ('public.schedule_tasks'::regclass,'public.schedule_camps'::regclass)) as policies`)).rows[0];
  const before=await readAuth();
  // Re-create a pre-exam deployment, keeping its rows and the host policy.
  await pg.exec(`
    drop function public.read_schedule_prompt_library(text);
    drop function public.save_schedule_camp(text,uuid,integer,integer,date,integer[],integer);
    alter table public.schedule_camps drop column exam_week;
  `);
  await pg.exec(setup);
  await pg.exec(setup);
  assert.deepEqual(await readAuth(),before,'upgrade did not replace host access definitions');
  assert.deepEqual((await pg.query('select exam_week from public.schedule_camps')).rows.map(c=>c.exam_week),[7,7]);
  await checkAccess(pg);
 }finally{await pg.close();}
});
