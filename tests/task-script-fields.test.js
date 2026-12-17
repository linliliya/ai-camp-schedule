const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require(process.env.JSDOM_MODULE || 'jsdom');
const scripts = require('../task-scripts.js');
const catalog = require('../task-scripts.json');

test('a temporary value covers every occurrence, stays literal, and does not modify the prepared body', () => {
  const row = scripts.render({body:'【第3周】第【周次】周 【时间】/【时间】 {{链接}}'}, {week:3});
  assert.deepEqual(row.blankFields, ['【时间】','{{链接}}']);
  assert.equal(row.body, '【第3周】第3周 / ');
  const partial = scripts.preview(row, {'【时间】':' 10:00 ', '{{链接}}':' '});
  assert.deepEqual(partial, {body:'【第3周】第3周 10:00/10:00 ',blankFields:['{{链接}}']});
  const complete = scripts.preview(row, {'【时间】':'{{链接}}', '{{链接}}':'https://example.test/form?a=1&b=2'});
  assert.deepEqual(complete, {body:'【第3周】第3周 {{链接}}/{{链接}} https://example.test/form?a=1&b=2',blankFields:[]});
  assert.deepEqual(scripts.preview(row), {body:row.body,blankFields:row.blankFields});
});

test('old guide links stay out of the editor and approved survey links are never blanked', () => {
  const row = scripts.render({body:'表单【本期报考信息表单】\nhttps://old.test/a\nhttps://old.test/b\nhttps://old.test/a'});
  assert.deepEqual(row.blankFields,['【本期报考信息表单】','相关资料链接','相关资料链接 2']);
  assert.doesNotMatch(row.template,/old\.test/);
  const preview = scripts.preview(row, {
    '【本期报考信息表单】':'https://example.test/current',
    '相关资料链接':'https://example.test/instructions',
    '相关资料链接 2':'https://example.test/faq'
  });
  assert.deepEqual(preview, {body:'表单https://example.test/current\nhttps://example.test/instructions\nhttps://example.test/faq\nhttps://example.test/instructions',blankFields:[]});
  for(const id of ['outcome-survey','outcome-followup']) {
    const survey = scripts.render(scripts.forId(id,catalog)[0]);
    assert.deepEqual(survey.blankFields,[]);
    assert.match(scripts.preview(survey).body,/https:\/\//);
  }
});

test('all catalog entries have identical preview and copy defaults, including uneditable titles', () => {
  for(const source of catalog.scripts) {
    const row = scripts.render(source, {week:3});
    assert.equal(scripts.preview(row, {'【电科云】':'无关'}).body,row.body,row.id);
    const values = Object.fromEntries(row.blankFields.map((field,i)=>[field,`测试填写-${i}`]));
    const preview = scripts.preview(row,values);
    assert.deepEqual(preview.blankFields,[],row.id);
    for(const value of Object.values(values))assert.ok(preview.body.includes(value),row.id);
    if(!['outcome-survey','outcome-followup'].includes(row.id))assert.doesNotMatch(preview.body,/https?:\/\//i,row.id);
  }
});

// Exercise the actual two dialogs with one synthetic task in each of two camps.
function scriptDialogs() {
  const read = file=>fs.readFileSync(path.resolve(__dirname,'..',file),'utf8');
  const html = read('index.html');
  const {window:w}=new JSDOM(html,{url:'https://example.test/',runScripts:'outside-only'});
  let clipboard='';
  w.navigator.clipboard={writeText:async text=>{clipboard=text;}};
  for(const dialog of w.document.querySelectorAll('dialog')) {
    dialog.showModal=()=>{dialog.open=true;};
    dialog.close=()=>{dialog.open=false;dialog.dispatchEvent(new w.Event('close'));};
  }
  const week = {key:'week-12',n:12,label:'第12周',type:'regular'};
  const task = {t:'发送毕业作品提交与展示意愿问卷',day:1};
  w.TASK_SCRIPTS_DATA=catalog;
  w.camps=[{term:3},{term:4}];
  w.TASK_DETAILS=w.camps.map(({term})=>({term,w:week,task}));
  w.taskKey=()=>`${week.key}|${task.day}|${task.t}`;
  w.campWeeks=()=>[week];
  w.weekTasks=()=>[task];
  w.trackingTasks=()=>[];
  w.eval(read('task-scripts.js'));
  const menu = html.slice(html.indexOf('let SCRIPT_FAVORITES'),html.indexOf('function noteFromTask('));
  w.eval(`let ACTIVE_SCRIPT_ROWS=[], ACTIVE_TASK=null;\n${html.match(/function esc\(value\)\{[^\n]+/)[0]}\n${menu}`);
  return {w,body:()=>clipboard,q:selector=>w.document.querySelector('#script-results '+selector)};
}

test('menu copies only the preview, retains edits across favorites and clears on dismiss or camp change',async t=>{
  const {w,q,body}=scriptDialogs();
  t.after(()=>w.close());
  w.openTaskDetail(0);
  w.openTaskScripts();
  const setValue = value=>{q('.script-fields input').value=value;w.updateScriptPreview(0);};
  assert.match(q('.script-progress').textContent,/1 项待填/);
  assert.match(q('.script-missing').textContent,/本期本小队问卷链接/);
  const original=q('.script-body').textContent;
  await w.copyTaskScript(0);
  assert.equal(body(),original);
  assert.match(q('.script-copy-feedback').textContent,/本期本小队问卷链接/);
  const value='https://example.test/form?a=1&b=2"><b>填写</b>';
  setValue(value);
  assert.equal(q('.script-body b'),null);
  assert.match(q('.script-progress').textContent,/已填齐/);
  assert.equal(q('.script-missing').textContent,'');
  w.toggleScriptFavorite(0);
  w.setScriptMode('favorites');
  assert.equal(q('.script-fields input').value,value);
  assert.equal(q('.script-body b'),null);
  assert.doesNotMatch(JSON.stringify(w.localStorage),/example\.test|填写/);
  await w.copyTaskScript(0);
  assert.equal(body(),q('.script-body').textContent);
  assert.ok(body().includes(value));
  assert.equal(body().replace(value,''),original);
  w.updateScriptPreview(0,true);
  assert.equal(q('.script-body').textContent,original);
  setValue(value);
  w.closeTaskScripts();
  w.openTaskScripts();
  assert.equal(q('.script-fields input').value,'');
  setValue(value);
  w.document.getElementById('task-scripts-menu').close();
  assert.equal(q('.script-fields input'),null);
  w.closeTaskDetail();
  w.openTaskDetail(1);
  w.openTaskScripts();
  assert.match(q('.script-card summary').textContent,/第 4 期/);
  assert.equal(q('.script-fields input').value,'');
  await w.copyTaskScript(0);
  assert.equal(body(),original);
});
