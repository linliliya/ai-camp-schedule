const test=require('node:test'),assert=require('node:assert/strict');
const {build}=require('../scripts/export-task-scripts.js'),api=require('../task-scripts.js');
test('all twelve course scripts remain available by course number',()=>{
  const data=build();
  for(let week=1;week<=12;week++){
    const [row]=api.forId('course-w'+week,data);
    assert.match(row.source.file,/课程提醒话术汇总/);
    assert.match(row.audience,/本期学员群.*本期学员私信/);
    assert.match(row.notes[0],/本期学员群.*群发私信/);
    assert.ok(!api.render(row,{week}).body.includes(row.notes[0]));
  }
  const preview=api.forKey('open|all|向已购学员发送开营安排与预习资料',data);
  assert.deepEqual(preview.map(row=>row.id),['opening-notice','opening-preview']);
  for(const row of preview)assert.doesNotMatch(row.body,/本周[六日]|作业截止|24:00|20:00/);
  for(const row of [api.forId('course-exam',data)[0],api.forKey('week-7|0|exam-practice',data)[0]]){
    assert.match(row.body,/随堂练习/);
    assert.doesNotMatch(row.body,/交作业|本周作业|24:00/);
  }
  assert.equal(api.forKey('week-11|1|提醒学员启动毕业设计',data)[0].id,'graduation');
});
test('referral weeks and Sunday closing remain distinct and do not promise stale rewards',()=>{
  const data=build();for(const w of[3,11])assert.equal(api.forKey(`week-${w}|3|发布老带新话术`,data)[0].id,w===3?'referral':'referral-w11');
  const closing=api.forKey('week-12|0|群发优惠券与推广返现说明',data)[0];assert.equal(closing.id,'referral-closing');assert.doesNotMatch(closing.body,/300|200|下午好/);assert.ok(api.pending(closing.body).length>0);
});
test('unknown variables are visible while copy text stays separate from notes',()=>{
  const entry=build().scripts.find(s=>s.id==='homework');assert.ok(api.pending(entry.body).includes('【作业截止日期】'));assert.doesNotMatch(entry.body,/shrcnzR8|小橘老师/);
  assert.deepEqual(api.forKey('missing',build()),[]);assert.equal(build().scripts.filter(s=>s.category==='课程发布').length,13);
});
test('IITC only asks confirmed candidates for documents and keeps internal handoff details out of group copy',()=>{
  const data=build(),exam=data.scripts.filter(s=>s.category==='考试通知');
  assert.equal(exam.length,10);
  for(const row of exam){
    assert.doesNotMatch(row.body,/8月31日|10月15日|shrcn|9:00|14:00|第7周周五|下午版：|收到证书后|初始密码|请.*完成实名认证|审核中|压缩包|身份证号\.jpg|12\s*月\s*21\s*日|V3\.xlsx/);
    if(!row.id.startsWith('exam-2026-12-'))assert.doesNotMatch(row.body,/12\s*月|23:59/);
  }
  for(const id of ['exam-registration','exam-supplement','exam-deadline']){
    const {body}=api.forId(id,data)[0];
    for(const rule of [/飞书/,/身份证正反面/,/一寸或二寸电子证件照/,/红.*白.*蓝/,/实名/,/占用一次考试机会/,/群里|群内/])assert.match(body,rule);
    assert.ok(api.pending(body).includes('【学员交件截止时间】'));
  }
  assert.deepEqual(api.forKey('week-6|5|exam-registration',data).map(row=>row.id),['exam-registration','exam-supplement']);
  assert.deepEqual(api.forKey('week-7|4|提醒报考学员完成实名认证',data),[]);
  assert.deepEqual(api.forId('exam-identity',data),[]);
  assert.equal(api.forKey('week-7|5|exam-query',data)[0].id,'exam-query');
  assert.equal(api.forKey('week-6|0|exam-deadline',data)[0].id,'exam-deadline');
  assert.match(api.forId('exam-deferral',data)[0].body,/不用.*交证件/);
});
test('December signup, supplemental and query copy have the official dates and separate links',()=>{
  const data=build(),prefix='exam-2026-12-';
  for(const id of ['registration','supplement','deadline','query']){
    const [source]=api.forId(prefix+id,data),row=api.render(source);
    const field=id==='query'?'【考试信息查询入口】':'【本期飞书报名问卷链接】';
    assert.deepEqual(row.blankFields,[field]);
    const {body}=api.preview(row,{[field]:'https://example.test/current'});
    assert.ok(body.includes('https://example.test/current'));
    assert.doesNotMatch(body,/【|@所有人|单位报送|12:00|https?:\/\/(?!example\.test)/);
    if(id==='query'){
      assert.match(body.replace(/\s/g,''),/12月25日（周五）/);
      assert.match(body,/考试日期和开考时间/);
      assert.doesNotMatch(body,/报名问卷|开考啦|今天有考试/);
    } else {
      assert.match(body.replace(/\s/g,''),/12月20日（周日）23:59/);
      if(id!=='deadline')assert.match(body.replace(/\s/g,''),/12月25日（周五）可查询/);
    }
  }
});
test('ten growth variants rotate from week two, while collection reminders cover each week',()=>{
  const data=build();assert.equal(data.scripts.length,62);assert.equal(data.scripts.filter(s=>s.category==='成长值公布').length,10);
  assert.deepEqual(api.forKey('week-1|1|公布上周成长值榜单',data),[]);
  for(let w=2;w<=12;w++){const rows=api.forKey(`week-${w}|1|公布上周成长值榜单`,data);assert.equal(rows.length,10);assert.equal(rows[0].id,'growth-'+((w-2)%10+1));for(const row of rows){assert.doesNotMatch(row.body,/本周|^第[1-6]组/m);assert.deepEqual(api.pending(row.body),[]);}}
  for(let w=1;w<=12;w++)assert.equal(api.forKey(`week-${w}|5|开启本周答疑问卷收集`,data)[0].id,'question-collect');
});

test('operational templates attach to each task and leave term-specific values unfilled',()=>{
  const data=build();
  const expected=[
    ['open|all|向已购学员发送开营安排与预习资料','opening-notice','本期开营直播链接'],
    ['open|all|把开营前企微自动回复同步给同事','opening-auto-reply','本期学员档案问卷链接'],
    ['week-12|5|每队评选并公布 1–2 位毕业展示代表','guest-backup-request','备用视频提交时间及方式'],
    ['week-12|0|结营典礼直播','guest-backup-playback','作品名称'],
    ['week-12|5|发送嘉宾邀请并确认展示安排','guest-invite','本期正式直播嘉宾专用链接'],
    ['week-12|5|测试直播并组织嘉宾彩排','rehearsal','本期彩排嘉宾链接'],
    ['week-1|5|开启本周答疑问卷收集','question-collect','本期本周答疑问卷链接'],
  ];
  for(const [key,id,field] of expected){
    const [row]=api.forKey(key,data);
    assert.equal(row.id,id);
    assert.doesNotMatch(row.body,/https?:|11月29日|14:30|提米/);
    assert.ok(api.render(row).blankFields.includes('【'+field+'】'));
  }
  assert.match(api.forId('guest-backup-request',data)[0].body,/MP4/);
  assert.match(api.forId('question-collect',data)[0].body,/周六晚 8 点/);
  assert.match(api.forId('question-collect',data)[0].body,/周六 14:00/);
});
test('two submissions, voluntary showcase and address confirmation use the right copy',()=>{
  const data=build(),get=id=>api.forId(id,data)[0],body=id=>get(id).body.replace(/\s+/g,'');
  for(const id of ['course-w11','course-w12','graduation','graduation-collect','homework-graduation']){
    assert.match(body(id),/作业页/);
    assert.match(body(id),/第12周周日24:00/);
    assert.match(body(id),/问卷/);
    assert.match(body(id),/第13周周三(晚上)?23:59/);
    assert.doesNotMatch(body(id),/文件、截图、视频或链接均可|每个小队会选出/);
  }
  for(const id of ['graduation-collect','graduation-monday','graduation-wednesday']){
    assert.match(body(id),/自愿/);
    assert.match(body(id),/一次/);
    assert.match(body(id),/23:59/);
    assert.deepEqual(api.render(get(id)).blankFields,['【本期本小队问卷链接】']);
  }
  for(const id of ['graduation-collect','graduation-monday','graduation-wednesday','homework-graduation']){
    assert.match(body(id),/按问卷说明/);
    assert.doesNotMatch(body(id),/百度网盘|提取码|产品截图|访问方式|3分钟|产品名称|微信昵称|项目阶段|选填/);
  }
  const [dm]=api.forKey('week-12|2|closing-top5-confirm',data);
  assert.equal(dm.id,'top5-prize-info');
  assert.match(dm.notes[0],/周三批改.*作业和精选.*统计排名.*收齐地址.*周四逐一私信/);
  assert.match(dm.body,/已收到|已经收到/);
  assert.doesNotMatch(dm.body,/填写|收集表|已寄出/);
  assert.deepEqual(api.forKey('week-12|5|逐一私信 Top 5 收集奖品寄送信息',data),[]);
  for(let week=1;week<=12;week++){
    const [sunday]=api.forKey('week-'+week+'|0|提醒本周作业提交截止',data);
    assert.equal(sunday.id,week===12?'homework-graduation':'homework-sunday');
    assert.doesNotMatch(sunday.body,/答疑问卷|答疑讲师/);
    assert.match(sunday.body,/24:00/);
    assert.equal(api.forKey('week-'+week+'|5|提醒本周作业截止时间',data)[0].id,week===12?'homework-graduation':'homework');
  }
});
test('render uses relative deadlines across camps and leaves links blank',()=>{
  const data=build(),get=id=>data.scripts.find(s=>s.id===id),context={week:6,start:'2026-12-28',examStart:'2027-01-11'};
  const body=api.render(get('homework'),context);assert.match(body.body,/第6周/);assert.match(body.body,/本周日晚24:00/);assert.doesNotMatch(body.body,/https?:|【本周答疑问卷链接】/);assert.ok(body.blankFields.includes('【本周答疑问卷链接】'));
  assert.deepEqual(api.render(get('exam-registration'),context).blankFields,['【学员交件截止时间】','【本期飞书报名问卷链接】','【考试信息查询日期】']);
  assert.match(api.render(get('course-w6'),context).body,/本周六晚 20:00/);
  assert.deepEqual(api.render(get('exam-query'),context).blankFields,['【考试信息查询入口】']);
  const morning=api.render(get('exam-morning'),context);assert.ok(morning.blankFields.includes('【上午场开考时间】'));assert.doesNotMatch(morning.body,/9:00|14:00|【上午场/);
});

test('new scripts map to opening, survey, deferral and the ceremony with current-period variables',()=>{
 const data=build(),get=id=>data.scripts.find(row=>row.id===id);
 assert.match(get('graduation').body,/第 13 周周三 23:59/);
 assert.match(get('course-w11').body,/第 13 周周三 23:59/);
 assert.match(get('course-w12').body,/第 13 周周三 23:59/);
 assert.match(get('course-w12').body,/毕业项目以第 12 周周日为准/);
 assert.doesNotMatch(get('course-w12').body,/本周日 24:00：本周作业截止/);
 assert.equal(api.forKey('week-12|1|群发私聊学员成果调研问卷，收集成果与反馈',data)[0].id,'outcome-survey');
 assert.equal(get('outcome-survey').audience,'学员群');
 assert.match(api.render(get('outcome-survey')).body,/shrcnhnPCnecliH1Qaj7XixIP4f/);
 assert.match(api.render(get('outcome-followup')).body,/shrcnhnPCnecliH1Qaj7XixIP4f/);
 assert.match(get('graduation-collect').body,/第13周周三晚上23:59/);
 assert.match(get('guest-invite').body,/5分钟/);
 assert.equal(api.forKey('week-12|5|发送嘉宾邀请并确认展示安排',data)[0].id,'guest-invite');
 assert.equal(api.forKey('week-6|all|核对考试意向并标记延期学员',data)[0].id,'exam-deferral');
 assert.match(get('referral-closing').body,/退款.*返现需退回/);
 for(const row of data.scripts){
  const rendered=api.render(row,{week:12,start:'2026-12-28',examStart:'2027-01-11'});
  assert.doesNotMatch(rendered.body,/\d{4}年\d+月\d+日|11 ?月 ?29 ?日|11月1日|19:30|16:00|7 位|第5位/);
 }
});
