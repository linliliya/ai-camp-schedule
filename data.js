// ═══════════════════════════════════════════════════════════════════
// AI 编程训练营 · 本文件只存 SOP 内容和常用链接。
//
// 营期（第几期、哪天开营、跳过哪几周）在页面上直接添加和管理：
//   - 排期和任务进度保存在云端，团队成员登录后共同维护
//   - 分享固定网址即可查看最新排期，旧浏览器数据可在页面中手动导入
//
// 页面根据开营日期自动推算：
//   开营筹备 = 开营日期前一个自然月开始，至开营周前一天
//   开营周   = 开营直播当周（月底/下月初开营，周一 ~ 周日开营直播）
//   第1~12周 = 开营后的12个自然周（周一起算）
//   第12周   = 毕业作品收集与结营筹备
//   第13周   = 结营周（周日典礼，具体时刻按本期通知）
//   休息周   = 添加营期时勾选的长假周，课程整体顺延一周
//   第1周课程提前开放。考试前按下一周课程提醒，考试周备考，考试后按同周课程提醒。
//   入学档案每期新建，本期各渠道使用本期入口，不固定跨期填写链接
// ═══════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════
// ① 常用链接
// ═══════════════════════════════════════════════════════════════════
const LINKS = {
  chengguo: { text: '学习成果调研问卷', url: 'https://n6fo0mbcz6.feishu.cn/share/base/form/shrcnhnPCnecliH1Qaj7XixIP4f' },
  chengguoguanli: { text: '学习成果调研管理', url: 'https://n6fo0mbcz6.feishu.cn/base/Q1B0bMjyWaOIMKsw4HQcnEoFnpg?from=from_copylink' },
  duxue:    { text: '督学 SOP',        url: 'https://n6fo0mbcz6.feishu.cn/wiki/OL6zw9FhsiUO56kVQtfcUfIfnjh' },
  dayi:     { text: '答疑 SOP',        url: 'https://n6fo0mbcz6.feishu.cn/wiki/WgnMwexTQiomETkx3z2cnNJ8nac' },
  jiangshi: { text: '辅助讲师 SOP',    url: 'https://n6fo0mbcz6.feishu.cn/wiki/ZlUnwQYtXiaxrPknpjCc4qZCntb' },
  pyq:      { text: '朋友圈公式',      url: 'https://n6fo0mbcz6.feishu.cn/wiki/WzSuwr9uxi6BpMkZBeGcdO7JnZc' },
  pigai:    { text: '批改文档模板',    url: 'https://n6fo0mbcz6.feishu.cn/wiki/Rw60wziDIiXSbRk0B49cmkh1nyd?fromScene=spaceOverview&create_from=create_doc_to_wiki' },
  anli:     { text: '好评案例收集',    url: 'https://n6fo0mbcz6.feishu.cn/docx/KizCdjpy0oiMSoxZALCcGvCUnVX' },
  zhibo:    { text: '直播重建说明',    url: 'https://n6fo0mbcz6.feishu.cn/minutes/obcnloc6sc5xg9789t77331u' },
  yunpan:   { text: '云空间案例',      url: 'https://n6fo0mbcz6.feishu.cn/drive/folder/Inb5fsXzrlNZqjdN7gTcPKedn1g' },
  tijiao:   { text: '作业提交指南示例', url: 'https://n6fo0mbcz6.feishu.cn/docx/O02LdlCDHorC5ExnjBgc39Nynug' },
  fenxiang: { text: '分享稿案例',      url: 'https://n6fo0mbcz6.feishu.cn/wiki/JMF5wm7s3ixxAukpCNgcjqJanrg' },
  top5:     { text: '名单表格示例',    url: 'https://n6fo0mbcz6.feishu.cn/wiki/Wj1fwyPjBiywgLkwalYc0iqtnMc' },
  biye:     { text: '毕业作品问卷示例', url: 'https://n6fo0mbcz6.feishu.cn/base/OixKbFK55aKFx8sZIO3c9mzVnOc' },
};

// ═══════════════════════════════════════════════════════════════════
// ② SOP 内容 —— 班主任每周工作（改动频率低）
//    day:    1~6 = 周一~周六，0 = 周日，'all' = 全周/日常
//    afterKey: 同营期的前置任务键，完成前不进入持续跟进或提醒
//    daysBeforeOpen: 按实际开营日倒推，day 继续用于旧版勾选键
//    graceDays: 从提醒日起仍可正常办理的额外天数
//    skipExam / skipAfterExam: 考试周不另催作业，下一周不催批改空作业
//    time:   有硬时间点的任务填这里（如 '15:00前'、'直播前'），页面会标红并按时间排序
//    follow: true = 跨周跟进项（如寄奖品），完成勾掉前会一直出现在今日待办
//    id:     改名时填写原标题，保持云端勾选和旧浏览器导入的标识不变
//    idDay:  调整星期时填写原 day，与 id 一样保留原有完成记录
//    idWeek: 调整阶段时填写原阶段 key，保留云端与旧浏览器完成记录
//    links:  多个文档入口，单个入口仍可使用 link
// ═══════════════════════════════════════════════════════════════════

// ── 休息周（长假顺延，添加营期时勾选）──
const SOP_REST = [
  { day: 'all', t: '长假休息周：本周无课程更新，后续课程与作业顺延一周' },
  { day: 'all', t: '提前在群里通知学员假期安排与课程恢复时间', d: '确认小鹅通每周课程/作业的解锁时间已相应调整' },
  { day: 'all', t: '假期期间关注群消息，答疑可降低频率' },
];

// ── 开营筹备（开营前约一个月开始，未完成则持续跟进）──
const SOP_PREP = [
  { day: 'all', follow: true, idWeek: 'open', t: '新建本期入学档案问卷', d: '开营前约一个月新建并发布本期档案问卷，按期数命名、核对字段及填写权限；本期所有购买渠道使用本期入口，记录供接待时发送，勿复用其他期的填写链接' },
  { day: 'all', follow: true, idWeek: 'open', id: '创建本期课程', t: '建立本期小鹅通圈子与课程，核对成长值', d: '首课开放前核对本期随堂练习、作业、分享和精选的成长值设置，避免早交的同学漏分。复制圈子后核对名称及解锁时间，新建开营和结营直播，按日期关联或新建答疑直播，整理 B 站课程视频。', link: 'zhibo' },
  { day: 'all', follow: true, idWeek: 'open', id: '更新本期云空间配套资料', t: '建立本期群资料与云空间', d: '开营前约一个月新建本期配套资料文件夹，准备群公告、上课链接、直播答疑文档、代码、讲义及作业提交指南；逐项替换本期链接并核对权限，供后续建群发布', links: ['yunpan', 'tijiao'] },
  { day: 'all', follow: true, untilOpen: true, idWeek: 'open', t: '把开营前企微自动回复同步给同事', d: '筹备本期时更新自动回复中的开营时间、入学档案、看课指引和第一周讲义。把新版发给负责企微的同事，请对方替换旧回复并确认生效。' },
  { day: 'all', follow: true, untilOpen: true, daysBeforeOpen: 7, idWeek: 'open', id: '向已购学员发送开营安排与预习资料', t: '建群前逐一私信学员确认开营安排', time: '开营前7天', d: '核对本期名单，在建立小队群之前逐个私信学员。替换开营日期和时刻、小队群邀请安排，以及本期直播、学员档案、看课指引和第一周讲义入口。发送前确认第一周课程已开放。' },
];

// ── 开营周（按实际开营日安排直播和前两天的准备）──
const SOP_OPEN = [
  { day: 'all', t: '接待已购学员（开营前持续进行）',
    d: '核对订单后发送本期新建的入学档案问卷，核对期数与填写入口；B站学员需额外打标签，并发送鹅圈子兑换码' },
  { day: 'all', t: '建立学员小队群',
    d: '按群模板建群 → 改群名「xx队 AI编程训练营x期交流群」→ 发布筹备阶段整理的本期群公告（资料云空间、提交作业方式、答疑时间），使用本期资料入口', link: 'tijiao' },
  { day: 'all', t: '更新开营直播 keynote 与逐字稿', d: '更新小队分组、上课链接与小程序码、新的成功案例' },
  { day: 'all', t: '发起学员自我介绍接龙', d: '开营前或开营第一天发群，引导学员交流昵称、行业背景、学习动机和想做的项目，不强制填写格式' },
  { day: 5, daysBeforeOpen: 2, t: '新建本期鹅圈子兑换码，发给 B 站渠道学员', d: 'B站学员需通过兑换码进入学员专属圈子' },
  { day: 6, daysBeforeOpen: 1, t: '学员随机分组，开营前拉进对应小队群', d: '以企微成员截图核对完整名单，入学档案用于筛选队长；队长计入人数，各队人数差不超过1人，统一用微信昵称且不重不漏。未分队学员来问时告知分队并拉群' },
  { day: 0, daysBeforeOpen: 0, time: '上午', t: '私聊全员发送开营直播提醒', d: '开营当天上午1v1发送，使用本期开营直播链接' },
  { day: 0, daysBeforeOpen: 0, time: '直播前', t: '把学员拉进小队群 + 发送开营直播提醒', d: '按本期开营时间完成拉群，直播前在小队群 @所有人发送提醒。' },
  { day: 0, daysBeforeOpen: 0, time: '晚上', t: '开营典礼直播', d: '直播中维护讨论区秩序' },
  { day: 0, daysBeforeOpen: 0, t: '开营直播后收尾', d: '群发回看提醒' },
  { day: 0, daysBeforeOpen: 0, idDay: 6, time: '直播后', t: '鹅圈子新建小队并把成员移入对应小队', d: '开营直播后按已确认分组建立小队、移入成员，并核对企微群与圈子分队是否一致' },
];
// 群分享仅在常规周出现。两端共用标题、说明、星期和任务标识。
const curation = [
  ["周二","变现灵感","先看谁愿意付钱，再想自己的项目能帮他省掉哪一步。","找一个真实付费需求。优先看独立开发者第一单、小商家工具、自由职业者交付或学员授权案例。抓住一个用户反馈或付费转折，说清谁为哪一步付钱、如何先手工交付一次，给一句可以问潜在客户的话。核对定价或作者原文，分清标价、成交和作者自述收入，不拿下载量、榜单或点赞推算收入。"],
  ["周三","工作提效","让学员拿一份示例当场试一次，看看结果哪里还得自己检查。","找一个能减少重复劳动的做法，例如合并表格、整理客户反馈、提炼会议待办。给可复制的中文指令、一小段虚构输入、预期输出和一个容易出错的检查点。用同一份样例对比手工与 AI 操作，提示如何计时，不虚构节省时长。优先无需安装就能试的做法。"],
  ["周四","Skill 与新模型","只看一个功能，拿作业里的一页界面或一段流程做前后对比。","优先找一个有实际效果演示的 Skill 或新模型用法，让学员能改进当前作品。给一条试用指令、可观察的前后差别和验收方法。涉及 Skill 时读对应的 SKILL.md、README 与示例，涉及新模型时查官方公告日期、开放范围和费用。列出环境、权限和限制，未实测标清。找不到适合的更新可用仍有效的经典示例，注明日期。"]
].map(([label,title,focus,goal])=>({label,title,focus,goal}));
const sharingTasks=curation.map(({title,focus},i)=>({
  id:'group-share-'+(i+2),day:i+2,sharing:true,t:'群分享 · '+title,
  d:'查收 QQ 邮箱里的「训练营选稿」。'+focus+' 处理后勾选。'
}));


// ── 常规周（第1~12周每周固定动作）──
const SOP_REGULAR = [
  { day: 1, id: '发布课程及打卡等更新提醒', t: '群发课程及打卡提醒，同步私信学员', d: '按营期核对对应课程或备考话术，发到本期学员群，并同步给本期全体学员群发私信。两边都发完再勾选完成。', link: 'duxue' },
  { day: 1, t: '公布上周成长值榜单', link: 'duxue', notW1: true },
  { day: 1, t: '直播答疑文档同步到群公告的答疑文档文件夹' },
  { day: 1, t: '发布朋友圈 ①', d: '成果案例/好评/人设/价值观/日常/资讯，每周3条', link: 'pyq' },
  { day: 1, t: '开始整理上周作业批改', link: 'pigai', notW1: true, skipAfterExam: true },
  { day: 2, t: '私聊搜刮一波好评和反馈' },
  { day: 2, t: '查看鹅圈子成果分享打卡内容，跟进学员' },
  { day: 3, time: '周三晚上前', t: '批改完上周作业，发送到学员打卡评论区', link: 'duxue', notW1: true, skipAfterExam: true },
  { day: 3, t: '发布朋友圈 ②', link: 'pyq' },
  { day: 4, t: '督促前两周未完成作业/随堂练习的同学，询问有无困难', link: 'duxue', notW1: true },
  { day: 4, t: '选出优秀分享给出精选/点赞', d: '部分可留作朋友圈素材' },
  { day: 5, skipExam: true, t: '提醒本周作业截止时间', d: '本周日24:00截止，即下周一00:00；提醒学员提前安排提交', link: 'duxue' },
  { day: 5, t: '开启本周答疑问卷收集', d: '周五在本期学员群发布答疑问卷，填入本周答疑老师姓名和本期本周问卷链接。周六14:00截止，周六20:00直播答疑。问卷创建后立即将入口及查看方式交给对应老师。' },
  { day: 5, time: '创建后立即', t: '问卷创建后立即把入口发给答疑老师', d: '各期分别交接，确认老师能查看后续新增问题；如提前创建，则在实际创建当天发送，不等周五或周六截止' },
  { day: 5, t: '发布朋友圈 ③', d: '每周3条一般在周五前发完', link: 'pyq' },
  { day: 5, id: '收集好评/成果案例 3 条至案例文档', t: '收集好评/成果案例 5 条至案例文档', d: '每周5条 / 每月20条，选择部分作为朋友圈素材', link: 'anli' },
  { day: 6, time: '14:00前', t: '提醒答疑问卷即将截止', d: '在周六14:00截止前提醒学员填写，并提醒今晚20:00参加直播答疑' },
  { day: 6, time: '14:00', id: '结束答疑问卷收集，整理后发给答疑老师', t: '截止答疑问卷收集，整理新增问题并同步老师', d: '问卷入口在创建后已交给老师；此时核对截止前新增的问题并补充整理，同步给对应营期的答疑老师' },
  { day: 6, time: '20:00', t: '本周讲师直播答疑', d: '按营期分别准备问题与资料，提醒学员参加每周六20:00的直播', links: ['dayi', 'jiangshi'] },
  { day: 0, skipExam: true, time: '24:00', t: '提醒本周作业提交截止', d: '本周日24:00，即下周一00:00截止；提醒学员在截止前完成提交', link: 'duxue' },
  { day: 'all', t: '日常：新购付费学员接待入群', d: '订单核验 → 发本期新建的入学档案问卷并核对期数（B站学员另发圈子兑换码）→ 填完按小队人数均衡分队 → 拉小队群 + 鹅圈子分队' },
  { day: 'all', t: '日常：督学 / 答疑 / 辅助讲师直播答疑', d: '班主任答疑：工作日 10:00–20:00；VIP讲师答疑：24小时内', links: ['duxue', 'dayi', 'jiangshi'] },
];

// ── 特殊周叠加任务 ──
const SOP_EXTRAS = {
  1: [
    { day: 'all', t: '邀请答疑讲师进新小队群并作介绍', d: '先私聊讲师确认，入群后按话术模板介绍', tag: 'open' },
  { day: 'all', t: '核对本期成长值设置', d: '复核首课开放前的设置。课程视频和直播不设成长值，随堂练习、作业、分享、精选按本期配置核对。特别检查早交学员，漏分按本期规则补记并复核。', link: 'duxue' },
  ],
  3: [
    { day: 3, t: '发布老带新话术', d: '第3周周三在本期学员群发布老带新话术，发送前核对本期推荐链接和已确认的活动规则。' },
  ],
  11: [
    { day: 1, t: '提醒学员启动毕业设计', d: '随课程提醒说明毕业设计要求。网站或 App 均可。两处都要交，作业页第12周周日24:00截止，小队毕业问卷第13周周三23:59截止。', tag: 'close' },
    { day: 3, t: '发布老带新话术', d: '第11周周三在本期学员群发布老带新话术，发送前核对本期推荐链接和已确认的活动规则。' },
  ],
  12: [
    { day: 1, t: '发送毕业作品提交与展示意愿问卷', d: '核对本期本小队入口后发群。两处都要交，作业页第12周周日24:00截止，毕业问卷第13周周三23:59截止。每人填一次，可交当前版本，展示自愿。', link: 'biye', tag: 'close' },
    { day: 3, t: '鹅圈子添加结营证书', d: '复制往期证书，选择对应期数的随堂练习/作业/打卡', tag: 'close' },
    { day: 3, t: '更新结营直播 keynote 与逐字稿', d: '先准备奖品图和小队名单，更新本期优惠券、推荐链接，和老师确认直播时间。第13周最终成长值统计后再填获奖信息。', tag: 'close' },
  ],
};

// 常规报考按教学考试周提示核对，具体时间以当批通知为准。
// 不沿用旧报名表、单交名单或个人实名的完成记录。日期变动时沿用同一批次自己的键。
const examBooking = { idWeek: 'week-5', day: 'all', t: '联系考试老师预约本期考试', d: '提前两周核对本批报名要求、单位报送时间和渠道、查询安排与可用场次。班内交件截止要给核对和打包留出时间。', tag: 'exam' };
const examIntent = { idWeek: 'week-6', day: 'all', t: '核对考试意向并标记延期学员', d: '只收确定参加者的资料。正式报送即开通权限，缺考也占用一次考试机会。不参加者不报送，标记“等待下一期考试”，不自动转报。', tag: 'exam', scriptIds: ['exam-deferral'] };
const examRegistration = { idWeek: 'week-6', day: 5, id: 'exam-registration', t: '发布本期工信部证书报考信息收集问卷', d: '当前期群 @所有人，上一期群发普通补报消息。核对本期飞书问卷填写入口及附件权限。曾经实名也须重新交齐，考试方统一办理。', tag: 'exam', scriptIds: ['exam-registration', 'exam-supplement'] };
const examMaterials = '核对本期飞书问卷中的报名信息、本人身份证正反面清晰影像及一张一寸或二寸电子证件照，红白蓝底均可。证件不发群里。';
const examPackage = '只报确认参加者，缺考也占次数。按 V3 模板整理开课信息登记表，已交过本期名单的只免交表格。每人建“姓名+身份证号”文件夹，直接连写，放本人身份证正反面清晰影像及一寸或二寸电子证件照，红白蓝底均可。已实名也要重交。核对后打包，确认对方收到。';
const examDeadline = { idWeek: 'week-6', day: 0, id: 'exam-deadline', t: '提醒报考学员交齐信息和证件资料', d: '按班内截止提前提醒。' + examMaterials, tag: 'exam', scriptIds: ['exam-deadline'] };
const examHandoff = { idWeek: 'week-7', day: 1, id: 'exam-handoff', t: '核对参试名单，统一报送一个压缩包', d: '按考试方通知的截止时间报送。' + examPackage, tag: 'exam' };
const examQuery = { idWeek: 'week-7', day: 5, id: 'exam-query', t: '提醒已报名学员查询考试信息', d: '按本批查询日核对查询入口，提醒已报名学员核对个人编号、岗位和实际考试时间。无需自行实名认证。', tag: 'exam', scriptIds: ['exam-query'] };
const examSession = { idWeek: 'week-7', day: 5, time: '考前', t: '核对本期考试日期与场次，发送考前提醒', d: '先看个人查询结果。只有确认当天开考才发相应场次的话术。核对岗位、操作指引、证件、电脑、网络和摄像头。', tag: 'exam', scriptIds: ['exam-morning', 'exam-afternoon'] };
const examCertificate = { idWeek: 'week-7', day: 0, follow: true, t: '跟进考试证书，收到后核对并寄送', d: '考试结束后持续跟进证书进度；收到证书后按姓名核对并寄送，通知学员查收。未收到时继续跟进，不提前标记已寄送', tag: 'exam' };
const SOP_EXAM = {
  [-2]: [examBooking],
  [-1]: [examRegistration, examIntent, examDeadline],
  [0]: [
    { idWeek: 'week-7', day: 0, id: 'exam-practice', t: '提醒完成考试周随堂练习', d: '按本期实际开放的练习提醒，不按课程周次另行催交作业。毕业作品仍按原定时间提交。', link: 'duxue', tag: 'exam', scriptIds: ['exam-practice'] },
    examHandoff, examQuery, examSession,
    { idWeek: 'week-7', day: 0, t: '提醒尚未参加本期考试的学员', d: '核对本期预约与完成情况，仅向当日仍有考试安排且尚未参加的学员发送提醒，已完成考试的学员无需重复提醒', tag: 'exam', scriptIds: ['exam-morning', 'exam-afternoon'] },
    examCertificate,
  ],
};

// 只在覆盖报名至查询周的指定营期启用。主报替换当期考务，补报保留此前的考试记录。
// 每个键是实际周一。外部截止日不随课程休息周移动，也不改变随堂练习或批改安排。
const SOP_EXAM_BATCHES = (() => {
  const anchor = '2026-12-14';
  const deadline = { ...examDeadline, id: 'exam-2026-12-deadline', time: '23:59', t: '12 月考试交件截止，提前提醒缺件同学',
    d: '12 月 20 日 23:59 截止。只提醒确定参加且未交齐者。' + examMaterials, scriptIds: ['exam-2026-12-deadline'] };
  const query = { ...examQuery, id: 'exam-2026-12-query', t: '12 月 25 日提醒已报考学员查询考试信息',
    d: '12 月 25 日开放查询。请核对查询入口，提醒学员按自己的考试日期和时间参加。无需自行实名认证。', scriptIds: ['exam-2026-12-query'] };
  return [
    { term: 4, anchor, replace: true, weeks: {
      '2026-12-07': [examBooking],
      [anchor]: [
        { ...examRegistration, id: 'exam-2026-12-registration', t: '第四期群发布 12 月 IITC 报名问卷',
          d: '第四期群 @所有人，第三期另发普通补报消息。两期共用本期飞书问卷，12 月 20 日 23:59 收齐。只收确定参加者，曾经实名也要重新交齐。', scriptIds: ['exam-2026-12-registration'] },
        examIntent, deadline,
      ],
      '2026-12-21': [
        { ...examHandoff, id: 'exam-2026-12-handoff', time: '12:00前', t: '合并第四期与第三期补报资料，统一报送一个压缩包',
          d: '12 月 21 日中午 12:00 前由合作单位交齐。合并两期、按人去重。' + examPackage },
        query,
        { ...examSession, id: 'exam-2026-12-prepare', time: '查询后', t: '根据查询结果准备各场次提醒', d: '12 月 25 日是查询日，开考时间另按查询结果核实。先备稿，到对应场次当天再发。' },
        examCertificate,
      ],
    } },
    { term: 3, anchor, replace: false, weeks: {
      [anchor]: [
        { ...examRegistration, id: 'exam-2026-12-supplement', t: '第三期群发 12 月 IITC 补报普通消息',
          d: '不 @所有人。只提醒这次确定参加的补报同学，用与第四期相同的飞书问卷，12 月 20 日 23:59 截止。已交齐勿重复填。', scriptIds: ['exam-2026-12-supplement'] },
        deadline,
      ],
      '2026-12-21': [query],
    } },
  ];
})();

// 第13周沿用 week-12 存储空间。末次批改、最终统计、收齐地址和确认私信是独立结果，
// 不复用第12周的上周作业、提前统计或发收件表的勾选记录。
const SOP_CLOSING = [
  { day: 1, idWeek: 'week-12', id: 'closing-homework-12-collect', t: '整理第12周作业', d: '按作业页记录整理周日截止的第12周作业，周三晚上前完成批改。小队毕业问卷单独核对。', link: 'pigai', tag: 'close' },
  { day: 1, idWeek: 'week-12', id: '群发私聊学员成果调研问卷，收集成果与反馈', t: '群内发布成果调研问卷，收集成果与反馈', d: '在本期学员群@所有人发布学习成果调研问卷，收集学习情况、项目成果、困难与建议；使用本期问卷，被选中分享案例的奖励按本期安排', links: ['chengguo', 'chengguoguanli'], tag: 'close' },
  { day: 1, idWeek: 'week-12', t: '再次提醒学员提交毕业作品', d: '核对小队毕业问卷，周三23:59截止。交过作业页的同学也要填，已填问卷的无需重复提交。', tag: 'close' },
  { day: 3, idWeek: 'week-12', time: '下班前', t: '再次提醒学员提交毕业作品', d: '只提醒尚未填写小队毕业问卷的同学，今晚23:59截止，展示自愿。', tag: 'close' },
  { day: 3, idWeek: 'week-12', id: 'closing-homework-12-review', time: '周三晚上前', t: '批改第12周作业，发送到学员打卡评论区', d: '按作业页逐份完成批改并回传反馈，确认第12周作业和精选均已计入成长值，再勾选完成。不等毕业问卷截止。', link: 'duxue', tag: 'close' },
  { day: 3, idWeek: 'week-12', idDay: 2, id: 'closing-final-growth', time: '批改后', afterKey: 'week-12|3|closing-homework-12-review', t: '统计最终成长值，确认冠军队伍和 Top 5', d: '第13周周三批改完成后，核对第12周作业和精选均已计分，再统计最终排名。冠军队伍按小队获得第一名的次数确定，Top 5 按个人总成长值确定。更新典礼名单、头像和逐字稿。', link: 'top5', tag: 'close' },
  { day: 3, idWeek: 'week-12', idDay: 2, id: 'closing-top5-addresses', time: '周三截止', afterKey: 'week-12|2|closing-final-growth', t: '收齐并核对 Top 5 奖品寄送地址', d: '按周三确认的最终名单，当天收齐并核对地址。仅在本期收件表处理，群内和排期里不记录地址或电话。周四再逐一私信。', tag: 'close' },
  { day: 3, idWeek: 'week-12', time: '23:59前', t: '截止收集毕业作品与展示意愿', d: '第13周周三23:59截止。按小队核对提交情况与展示意愿。每人填一次，允许交当前版本，展示自愿。', tag: 'close' },
  { day: 4, idWeek: 'week-12', idDay: 2, id: 'closing-top5-confirm', time: '周四', follow: true, afterKey: 'week-12|2|closing-top5-addresses', t: '逐一私信 Top 5 确认奖品寄送安排', d: '第13周周四按已核对的名单逐一私信，确认已收到寄送信息。全部通知完再勾选，无需重复填表。', tag: 'close' },
  { day: 4, idWeek: 'week-12', idDay: 5, id: '每队评选并公布 1–2 位毕业展示代表', t: '整理作品，与队长确定展示成员', d: '和队长从愿意展示的学员中商定人选，与本人确认作品和出场顺序。先检查已交的演示视频能否作为备用 MP4，必要时再补收。嘉宾临时无法连麦时，先告知本人，再在典礼上播放。', tag: 'close' },
  { day: 5, idWeek: 'week-12', t: '发送嘉宾邀请并确认展示安排', d: '从本期正式结营直播获取嘉宾专用链接，周五逐人发送。填入本期典礼时间、作品、展示人数和出场顺序，每人展示5分钟。确认对方收到，并提醒专用链接请勿转发。', tag: 'close' },
  { day: 5, graceDays: 1, idWeek: 'week-12', time: '周五或周六', t: '测试直播并组织嘉宾彩排', d: '用独立的测试直播，周五或周六和每位需要连麦的学员测试电脑、网络、麦克风、屏幕共享、手机 App 演示及出场衔接。核对备用 MP4 能否播放，可在任务详情设置本期提醒。', tag: 'close' },
  { day: 0, idWeek: 'week-12', id: '发送结营直播预告 + 文字分享预告', time: '上午', t: '发送结营典礼预告', d: '群内发布本期典礼安排、嘉宾展示信息和直播入口，时刻根据老师时间确认后填写', tag: 'close' },
  { day: 0, idWeek: 'week-12', t: '结营典礼直播', d: '第13周周日举行，时刻根据本期老师安排确认，可在任务详情设置本机提醒。如果有嘉宾无法连麦，先告知学员，再播放其备用 MP4。获奖者寄送信息如有变化，单独核实。', tag: 'close' },
  { day: 0, idWeek: 'week-12', time: '结营直播中', t: '各小队代表进行毕业作品展示', d: '按已确认的代表名单和出场安排展示，每人约5分钟，讲师点评约2分钟。', tag: 'close' },
  { day: 0, idWeek: 'week-12', time: '直播后', t: '群发优惠券与推广返现说明', d: '第13周老带新由此通知承担。每期单独安排500元优惠券及推荐福利，好友减200、推荐返300为当前参考，发送前核对本期金额、有效期、领取入口与条件；保留退款后返现需退回的说明', tag: 'close' },
  { day: 0, idWeek: 'week-12', idDay: 'all', id: '邮寄实物奖励及发放虚拟奖励', follow: true, t: '按本期方案发放结营奖励', d: '典礼后按本期已公布的方案、获奖名单及发放方式执行；实物按本期已核对的收件信息寄送。考试证书另行跟进', tag: 'close' },
];

// 结营后的独立长期追踪任务，日期以第13周周日为基准。
const SOP_TRACKING = [
  { day: 'all', idWeek: 'week-12', follow: true, afterDays: 14, time: '结营后两周', t: '群发结营后学习成果调研问卷', d: '第15周周日，在学员群发布同一份成果调研问卷，了解后续项目与实践情况', links: ['chengguo', 'chengguoguanli'] },
  { day: 'all', idWeek: 'week-12', follow: true, afterMonths: 2, time: '结营后2个月', t: '初次回访高活跃学员', d: '私聊高活跃学员，了解AI编程使用、新作品和实际问题解决情况' },
  { day: 'all', idWeek: 'week-12', follow: true, afterMonths: 4, time: '结营后4个月', t: '追踪已回访学员的实践成果', d: '私聊之前回访过的学员，了解项目上线、真实用户、接单和变现等后续进展' },
];

// ── 资料冲突与待定安排（只展示说明，不生成可勾选任务）──
const SOP_PENDING = [];
