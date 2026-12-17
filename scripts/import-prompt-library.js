const fs = require('node:fs');
const path = require('node:path');

const source = process.argv[2];
if (!source) throw new Error('用法：node scripts/import-prompt-library.js <新版课程周提示词目录>');

const prompts = fs.readdirSync(source, { withFileTypes: true })
  .filter(file => file.isFile() && file.name.endsWith('.md'))
  .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  .map(file => {
    const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(fs.readFileSync(path.join(source, file.name)));
    const heading = body.match(/^\uFEFF?# (.+)/m)?.[1].trim();
    if (!heading) throw new Error(`缺少一级标题：${file.name}`);
    const parts = heading.match(/^(第\d+周)\s+(.+?)\s*·\s*班主任独立提示词$/);
    return { id: file.name.slice(0, -3), title: parts?.[2] ?? heading, label: parts?.[1] ?? '', body };
  });
if (!prompts.length) throw new Error('目录中没有 Markdown 提示词。');

const output = path.join(__dirname, '..', '.prompt-library');
const assets = path.join(output, 'assets');
fs.mkdirSync(assets, { recursive: true });
const data = JSON.stringify(prompts);
const literal = "'" + data.replace(/'/g, "''") + "'";
fs.writeFileSync(path.join(assets, 'prompt-library.json'), data + '\n');
fs.writeFileSync(path.join(output, 'seed.sql'), `insert into public.schedule_prompt_library (program, prompts)
values ('ai', ${literal})
on conflict (program) do update set prompts = excluded.prompts;\n`);
// 可交给团队数据库管理员的一次性补录文件。已有非空数据时仅核对，避免覆盖线上更新。
fs.writeFileSync(path.join(output, 'install-if-empty.sql'), `-- 团队内部资料，仅在排期网站的 Supabase SQL Editor 运行。请勿公开上传。
begin;
create temporary table prompt_import on commit drop as select ${literal}::jsonb as prompts;
insert into public.schedule_prompt_library (program, prompts)
select 'ai', prompts from prompt_import
on conflict (program) do update set prompts = excluded.prompts
where public.schedule_prompt_library.prompts = '[]'::jsonb;
select jsonb_array_length(p.prompts) as installed_count,
       p.prompts = i.prompts as matches_local
from public.schedule_prompt_library p cross join prompt_import i where p.program = 'ai';
commit;
`);
console.log(`已导入 ${prompts.length} 份提示词。`);
