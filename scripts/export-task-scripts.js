const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const root = path.resolve(__dirname,'..');
const coursePath='content-sources/AI编程班课程提醒话术汇总.md';
const opsPath='content-sources/营期运营话术.md';
const studyPath='AI编程SOP/AI编程班主任督学SOP/AI编程班主任督学SOP.md';
const workPath='AI编程SOP/AI编程班主任工作SOP/AI编程班主任工作SOP.md';
const rulesPath='AI编程SOP/维护与入库/本地SOP维护规范.md';
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');
// Git may check out the tracked Markdown with CRLF. Hash the same text that is parsed.
const source=p=>({file:p,sha256:crypto.createHash('sha256').update(read(p)).digest('hex')});
const plain=text=>text.replace(/\*\*(.*?)\*\*/gs,'$1').replace(/\\([.+_*[\]{}()\-!>])/g,'$1').trim();
function readCourseScripts() {
  const course=read(coursePath), parts=[...course.matchAll(/^## (.+)$/gm)], scripts=[];
  parts.forEach((match,index)=>{
    const section=match[1], raw=course.slice(match.index+match[0].length,parts[index+1]?.index??course.length).replace(/\n---\s*$/,'').trim();
    const week=section.match(/第\s*(\d+)\s*周课程更新/), exam=section.includes('考试周'), graduation=section.includes('毕业设计单独提醒');
    if(!week&&!exam&&!graduation)throw Error('未识别的课程话术章节：'+section);
    const id=week?'course-w'+week[1]:exam?'course-exam':'graduation';
    const notes=graduation?[]:['发到本期学员群后，同步给本期全体学员群发私信。'];
    if(id==='course-exam')notes.push('用于课程备考周。考试方统一办理实名，个人开考时间与场次以查询结果为准。');
    if(id==='course-w12')notes.push('营期第12周周日24:00截止作业页，第13周周三23:59截止毕业问卷，第13周周日举行典礼。');
    const body=plain(raw);
    scripts.push({id,title:section.replace(/^T04-\d+\s*/,''),category:graduation?'毕业设计':'课程发布',audience:graduation?'学员群':'本期学员群 / 本期学员私信',body,notes,source:{...source(coursePath),section}});
  });
  if(scripts.length!==14)throw Error('课程话术应包含 14 条，实际 '+scripts.length);
  return scripts;
}

function liveReminderBody(course) {
  const liveLine=course.body.split('\n').find(line=>line.includes('本周六晚 20:00'));
  if(!liveLine)throw Error('未找到已确认的直播提醒原句');
  return liveLine+'\n\n本周直播入口：【本周直播链接】';
}

function appendSopScripts(scripts) {
  const study=read(studyPath), marker='- 每周作业及打卡提醒', start=study.indexOf(marker), end=study.indexOf('- 问卷截止提醒',start);
  if(start<0||end<0)throw Error('未找到作业提醒原文');
  const homework=plain(study.slice(start+marker.length,end).split('\n').map(x=>x.replace(/^ {4}/,'')).join('\n').replace(/https:\/\/n6fo0mbcz6[^\s]+/g,'【本周答疑问卷链接】').replace(/第X周/g,'第【周次】周').replace(/X月X日/g,'【作业截止日期】').replace(/小橘老师/g,'【答疑讲师姓名】').replace(/\n[ \t]*\n(?:[ \t]*\n)+/g,'\n\n'));
  scripts.push({id:'homework',title:'本周作业与答疑问卷提醒',category:'作业 / 督学',audience:'学员群',body:homework,
    notes:['原文的周次、日期、讲师和往期问卷入口已改成待填项；未带入学员个人信息。'],source:{...source(studyPath),section:'每周作业及打卡提醒'}});
  scripts.push({id:'live',title:'周六答疑直播提醒',category:'直播答疑',audience:'学员群',body:liveReminderBody(scripts.find(s=>s.id==='course-w1')),notes:['直播提醒原句来自第 1 周课程话术，入口留待填写；不沿用旧 SOP 的“十点 / 八点”错字。'],source:{...source(coursePath),section:'T04-001 第 1 周课程更新'}});
  scripts.push({id:'question-deadline',title:'答疑问卷截止提醒',category:'直播答疑',audience:'学员群',body:'同学们好，本周答疑问卷将于周六 14:00 截止。\n\n有希望在答疑直播中讨论的问题，请及时填写：【本周答疑问卷链接】\n\n周六晚 20:00 的答疑直播见！',notes:['根据已确认的时间规则整理；旧 SOP 这段问卷提醒时间有冲突，未照搬。'],source:{...source(rulesPath),section:'当前已确认的时间规则'}});
  const work=read(workPath);
  const examRows = [
    ['exam-registration', '本期群报名通知', '本期学员群', '本期群 @所有人。发本期飞书报名问卷填写入口，先确认能上传证件，勿分享结果页。'],
    ['exam-supplement', '上一期群补报通知', '上一期学员群', '发普通群消息，不 @所有人。使用与本期相同的飞书问卷，不转发往期链接。'],
    ['exam-deadline', '交件截止提醒', '已确认参加但未交齐者', '学员截止和单位报送是两个时间。只提醒本批缺件的同学，不在群内收证件。'],
    ['exam-query', '查询考试信息', '已报名学员', '核对查询入口。查询日和实际开考日分开，以个人查询结果为准。'],
    ['exam-morning', '上午场考试提醒', '已确认当日上午场的学员', '只在实际开考日使用，先核对本场时间、岗位与指引。'],
    ['exam-afternoon', '下午场考试提醒', '已确认当日下午场的学员', '只在实际开考日使用，先核对本场时间、岗位与指引。'],
    ['exam-deferral', '本期无法参加考试的回复', '延期学员私聊', '先核对是否已经报送。尚未报送的标记“等待下一期考试”，不自动转报。已报送的请向考试方核实。'],
  ];
  // Only fenced student messages are distributable. Never scan on into the packing example or another heading.
  const exam = work.split('\n# 工信部考试安排\n')[1]?.split('\n# ')[0] || '';
  for (const [id, title, audience, note] of examRows) {
    const sections = exam.split(/^#{2,6} /m).filter(block => block.startsWith(title + '\n'));
    const messages = sections.length === 1 ? [...sections[0].matchAll(/^```text\n([\s\S]*?)\n```$/gm)] : [];
    if (messages.length !== 1 || !messages[0][1].trim()) throw Error('请检查考试话术章节 ' + title);
    scripts.push({id, title, category: id === 'exam-deferral' ? '考试延期' : '考试通知', audience,
      body: messages[0][1].trim(), notes: [note], source: {...source(workPath), section: '工信部考试安排 / ' + title}});
  }
  const growthStart=study.indexOf('## 成长值榜单话术模版'),growthEnd=study.indexOf('## 结果呈现与学习闭环',growthStart),growth=study.slice(growthStart,growthEnd);
  const growthParts=[...growth.matchAll(/^(?:([1-4])\.[ \t]*|第([1-6])组([^\n]*))$/gm)];
  if(growthParts.length!==10)throw Error('成长值应有 10 套原文，实际 '+growthParts.length);
  growthParts.forEach((match,i)=>{
    const id='growth-'+(i+1);
    const raw=growth.slice(match.index+match[0].length,growthParts[i+1]?.index??growth.length).replace(/\n---\s*$/,'').trim();
    scripts.push({id,title:match[1]?'榜单公布 · 版本 '+match[1]:'榜单公布 · '+(match[3]?.replace(/[（）]/g,'').trim()||'积极鼓励型'),category:'成长值公布',audience:'学员群',body:plain(raw).replace(/本周/g,'上周'),notes:['周一公布上周榜单，发送时配上本期实际海报；不自动生成学员名单或分数。原有版本的“本周”统一为“上周”，SOP 原文件未改。'],source:{...source(studyPath),section:'成长值榜单话术模版 / '+match[0].trim()}});
  });
  // Extract copyable bodies from the confirmed operational SOP.
  function addFromSection(id, title, category, audience, section, notes = []) {
    const heading = work.indexOf(section);
    if (heading < 0) throw Error('未找到话术章节：' + section);
    const bodyStart = work.indexOf('```text\n', heading);
    const bodyEnd = work.indexOf('\n```', bodyStart + 8);
    if (bodyStart < 0 || bodyEnd < 0) throw Error('未找到话术正文：' + section);
    scripts.push({id, title, category, audience, body: work.slice(bodyStart + 8, bodyEnd).trim(), notes,
      source: {...source(workPath), section}});
  }
  addFromSection('referral', '第3周老带新推荐', '老带新', '学员群', '### 第3周周三');
  addFromSection('referral-w11', '第11周老带新推荐', '老带新', '学员群', '### 第11周周三');
  addFromSection('referral-closing', '结营后福利与推荐说明', '老带新', '学员群', '### 结营直播后',
    ['第13周结营直播后使用。500元券、好友减200元、推荐返300元为当前参考，金额、有效期与条件按本期填写。退款后返现需退回。']);
  addFromSection('graduation-collect', '毕业作品收集与展示意愿征集', '毕业设计', '学员群', '发布各小队毕业作品与展示意愿问卷，询问作品收集进度。',
    ['第12周周一按小队发布。作业页与毕业问卷分别核对，先替换本队问卷入口。']);
  addFromSection('outcome-survey', '学习成果调研群通知', '成果调研', '学员群', '### 第13周成果调研');
  addFromSection('graduation-monday', '周一毕业作品提交提醒', '毕业设计', '学员群', '### 周一\n\n再次提醒学员提交毕业作品');
  addFromSection('graduation-wednesday', '周三毕业作品截止提醒', '毕业设计', '学员群', '### 周三\n\n再次提醒学员提交毕业作品');
  addFromSection('closing-preview', '结营典礼群预告', '结营典礼', '学员群', '### 周日\n\n上午发送本期典礼预告');
  addFromSection('outcome-followup', '结营两周后的成果调研', '长期追踪', '学员群', '### 结营后两周群问卷');
  addFromSection('followup-two-months', '两个月初次回访', '长期追踪', '高活跃学员私聊', '### 结营后2个月初次回访');
  addFromSection('followup-four-months', '四个月成果追踪', '长期追踪', '之前回访过的学员私聊', '### 结营后4个月成果追踪');
}

// The cohort-specific versions share the reviewed SOP wording. Read their dates
// from the calendar so a browser, a clean checkout and Android get the same text.
function appendDecemberExamScripts(scripts, batches) {
  const dated = new Map();
  for (const batch of batches) {
    for (const [monday, tasks] of Object.entries(batch.weeks)) {
      for (const task of tasks) {
        if (!task.id?.startsWith('exam-2026-12-')) continue;
        const day = new Date(monday + 'T00:00:00Z');
        day.setUTCDate(day.getUTCDate() + (task.day + 6) % 7);
        const date = `${day.getUTCMonth()+1} 月 ${day.getUTCDate()} 日（周${'日一二三四五六'[day.getUTCDay()]}）`;
        const stamp = date + (task.time || '');
        if (dated.has(task.id) && dated.get(task.id) !== stamp) throw Error('两期考试通知时间不一致 ' + task.id);
        dated.set(task.id, stamp);
      }
    }
  }
  const deadline = dated.get('exam-2026-12-deadline');
  const query = dated.get('exam-2026-12-query');
  if (!deadline || !query) throw Error('缺少 12 月考试交件或查询安排');
  for (const [name, title, audience] of [
    ['registration', '第四期群报名通知', '第四期学员群'],
    ['supplement', '第三期群补报通知', '第三期学员群'],
    ['deadline', '交件截止提醒', '两期确认参试但未交齐者'],
    ['query', '查询考试信息', '两期已报名学员'],
  ]) {
    const template = scripts.find(row => row.id === 'exam-' + name);
    const body = template.body.replace('IITC', name === 'query' ? query + ' · IITC' : '12 月 IITC')
      .replaceAll('【学员交件截止时间】', deadline)
      .replaceAll('【考试信息查询日期】', query);
    scripts.push({...template, id: 'exam-2026-12-' + name, title: '12 月 IITC · ' + title, audience, body});
  }
}

function readOperationScripts() {
  const bodies = new Map([...read(opsPath).matchAll(/^## (.+)\n\n```text\n([\s\S]*?)\n```/gm)]
    .map(([, title, body]) => [title, body]));
  const templates = [
    ['opening-notice', '开营前逐人私信', '开营通知', '本期已购学员逐人私聊', '开营前7天、建群前发送。核对实际开营时间、建群安排及四个入口，确认第一周课程已开放。'],
    ['opening-preview', '开营前预习提醒', '开营通知', '本期已购学员逐人私聊', '确认第一周课程已开放，已发完整开营安排可不重复发送。'],
    ['opening-auto-reply', '开营前企微自动回复', '开营通知', '负责企微的同事', '把已补齐的整段话术发给负责企微的同事，请对方替换旧的自动回复并核对是否生效。确认第一周课程已开放。'],
    ['guest-backup-request', '入选展示后收取备用 MP4', '结营典礼', '入选展示学员私聊', '和本人确认展示意愿。优先核对已交视频，能用就删去补交说明。检查画面、声音和播放。'],
    ['guest-backup-playback', '临时无法连麦时告知播放视频', '结营典礼', '临时无法连麦的学员私聊', '确认备选视频可播放后，先通知学员，再在典礼中播放。'],
    ['guest-invite', '结营展示嘉宾邀请', '结营典礼', '展示学员逐人私聊', '周五逐人发送。到本期正式直播获取嘉宾专用链接，首位嘉宾填写候场安排。'],
    ['rehearsal', '测试直播与设备彩排', '结营典礼', '需连麦的展示嘉宾', '周五或周六逐人约时间，使用本期测试直播的嘉宾入口。'],
    ['top5-prize-info', 'Top 5 收齐地址后确认寄送安排', '结营奖品', '本期成长值前五名逐人私聊', '第13周周三批改完成，确认第12周作业和精选已计分，再统计排名并收齐地址。周四逐一私信。'],
    ['exam-practice', '考试周随堂练习提醒', '作业 / 督学', '本期学员群', '按小鹅通实际开放的随堂练习提醒，不自动匹配作业。毕业双提交单独核对。'],
    ['homework-sunday', '周日作业截止提醒', '作业 / 督学', '本期学员群', '第1～11周有作业的常规周周日使用。'],
    ['homework-only', '答疑问卷截止后的作业提醒', '作业 / 督学', '本期学员群', '周六14:00后只提醒作业，已截止的答疑问卷不再催填。'],
    ['homework-graduation', '第12周作业和毕业问卷双提交提醒', '作业 / 督学', '本期小队群', '第12周周五和周日使用，填写本期本队入口。'],
    ['question-collect', '周五群发答疑问卷', '直播答疑', '本期学员群', '替换本周答疑老师和本期本周问卷链接。问卷创建后及时将入口及查看方式同步给老师。'],
  ];
  const provenance = source(opsPath);
  return templates.map(([id, title, category, audience, note]) => {
    const body = bodies.get(title);
    if (!body) throw Error('未找到营期运营话术：' + title);
    return { id, title, category, audience, body, notes: [note], source: { ...provenance, section: title } };
  });
}

function build() {
  const scripts = readCourseScripts();
  const operations = readOperationScripts();
  const localSopFiles = [studyPath, workPath, rulesPath];
  const missing = localSopFiles.filter(file => !fs.existsSync(path.join(root, file)));
  const courseCount = scripts.length;
  if (!missing.length) {
    appendSopScripts(scripts);
  } else {
    // Public checkouts use the published runtime copy for scripts sourced from the local SOP.
    const sourceIds = new Set([...scripts, ...operations].map(row => row.id));
    const { scripts: published } = JSON.parse(read('task-scripts.json'));
    for (const row of published) {
      if (sourceIds.has(row.id) || row.id.startsWith('exam-2026-12-')) continue;
      scripts.push(row.id === 'live' ? {
        ...row, body: liveReminderBody(scripts.find(course => course.id === 'course-w1')),
        source: { ...row.source, ...source(coursePath) },
      } : row);
    }
  }
  const context=vm.createContext({});
  vm.runInContext(read('data.js')+';globalThis.source={prep:SOP_PREP,regular:SOP_REGULAR,extras:SOP_EXTRAS,exam:SOP_EXAM,examBatches:SOP_EXAM_BATCHES,closing:SOP_CLOSING,tracking:SOP_TRACKING};',context);
  const reused = missing.length ? scripts.slice(courseCount).filter(row => row.id !== 'live').length : 0;
  appendDecemberExamScripts(scripts, context.source.examBatches);
  if (require.main === module) {
    console.log(`话术来源　按原稿生成 ${scripts.length + operations.length - reused} 条，复用发布副本 ${reused} 条。`);
    if (missing.length) console.warn(`未读取完整本地 SOP（缺 ${missing.length} 份），复用部分未与原稿比对。`);
  }
  scripts.push(...operations);
  const growthIds = scripts.filter(row => row.category === '成长值公布').map(row => row.id);
  const mapping={};
  const put=(week,t,ids)=>{const key=`${t.idWeek||'week-'+week}|${t.idDay??t.day}|${t.id||t.t}`;mapping[key]=[...(mapping[key]||[]),...ids];};
  for(let w=1;w<=12;w++){
    for(const t of context.source.regular){
      const key=t.id||t.t;
      if(['提醒本周作业截止时间','提醒本周作业提交截止'].includes(key)){
        const reminder=w===12?'homework-graduation':t.day===0?'homework-sunday':'homework';
        put(w,t,[reminder]);
      }
      if(key==='本周讲师直播答疑')put(w,t,['live']);
      if(key==='提醒答疑问卷即将截止')put(w,t,['question-deadline']);
      if(key==='开启本周答疑问卷收集')put(w,t,['question-collect']);
      if(key==='公布上周成长值榜单'&&w>1){const offset=(w-2)%growthIds.length;put(w,t,[...growthIds.slice(offset),...growthIds.slice(0,offset)]);}
      if(key==='日常：督学 / 答疑 / 辅助讲师直播答疑')put(w,t,w===12?['homework-graduation','live']:['homework','homework-only','live']);
    }
    for(const t of context.source.extras[w]||[]){
      if(t.t==='发布老带新话术')put(w,t,[w===11?'referral-w11':'referral']);if(t.t==='提醒学员启动毕业设计')put(w,t,['graduation']);
      if(t.t==='群内发布成果调研问卷，收集成果与反馈')put(w,t,['outcome-survey']);
      if(t.t==='发送毕业作品提交与展示意愿问卷')put(w,t,['graduation-collect']);
    }
  }
  const examTasks = Object.values(context.source.exam).flat().concat(
    context.source.examBatches.flatMap(batch => Object.values(batch.weeks).flat()));
  for (const task of examTasks) {
    if (!task.scriptIds) continue;
    const key = `${task.idWeek}|${task.idDay ?? task.day}|${task.id || task.t}`;
    if (mapping[key] && mapping[key].join() !== task.scriptIds.join()) throw Error('考试话术映射冲突 ' + key);
    mapping[key] = [...task.scriptIds];
  }
  for (const task of context.source.prep) {
    if (task.id === '向已购学员发送开营安排与预习资料') put(0, task, ['opening-notice', 'opening-preview']);
    if (task.t === '把开营前企微自动回复同步给同事') put(0, task, ['opening-auto-reply']);
  }
  const closingMapping = {
    'closing-top5-confirm': 'top5-prize-info',
    '群内发布成果调研问卷，收集成果与反馈': 'outcome-survey',
    '再次提醒学员提交毕业作品': {1: 'graduation-monday', 3: 'graduation-wednesday'},
    '截止收集毕业作品与展示意愿': 'graduation-wednesday',
    '整理作品，与队长确定展示成员': 'guest-backup-request',
    '发送嘉宾邀请并确认展示安排': 'guest-invite',
    '测试直播并组织嘉宾彩排': 'rehearsal',
    '发送结营典礼预告': 'closing-preview',
    '结营典礼直播': 'guest-backup-playback',
    '群发优惠券与推广返现说明': 'referral-closing'
  };
  for (const task of context.source.closing) {
    const entry = closingMapping[task.id] || closingMapping[task.t];
    const id = typeof entry === 'object' ? entry[task.day] : entry;
    if (id) put(13, task, [id]);
  }
  const trackingIds = ['outcome-followup', 'followup-two-months', 'followup-four-months'];
  context.source.tracking.forEach((task, index) => put(13, task, [trackingIds[index]]));
  for(const ids of Object.values(mapping))for(const id of ids)if(!scripts.some(s=>s.id===id))throw Error('未找到话术 '+id);
  return {schema:1,version:'2026-12-17.1',scripts,mapping};
}
const targets=['task-scripts.json','android/app/src/main/assets/task-scripts.json','task-scripts-data.js'];
if(require.main===module){
  const value=build(),json=JSON.stringify(value,null,2)+'\n';
  targets.forEach(target=>{const expected=target.endsWith('.js')?'window.TASK_SCRIPTS_DATA='+JSON.stringify(value)+';\n':json;const full=path.join(root,target);if(process.argv.includes('--check')){if(!fs.existsSync(full)||fs.readFileSync(full,'utf8').replace(/\r\n/g,'\n')!==expected)throw Error('话术资源需要更新：'+target);}else fs.writeFileSync(full,expected);});
  console.log(`Task scripts: ${value.scripts.length} entries, ${Object.keys(value.mapping).length} stable task keys; ${process.argv.includes('--check')?'verified':'exported'}.`);
}
module.exports={build,targets};
