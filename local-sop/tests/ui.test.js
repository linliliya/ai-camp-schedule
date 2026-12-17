import test, { before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';

const app = fileURLToPath(new URL('..', import.meta.url));
const stateRoot = resolve(tmpdir());
const original = '# 入库流程验证\n\n## 课程更新\n\n第3周和第11周周三发布话术，结营仍在直播后。\n\n> 请核对本期课程与问卷链接。\n\n| 周次 | 安排 |\n| --- | --- |\n| 3 | 周三 |\n\n![资料图片](图片和附件/test.png)\n';
let directory, root, server, browser, base, context, page, pageErrors;
const docURL = () => '/api/document?path=' + encodeURIComponent('入库流程验证.md');
async function waitRead() { await page.waitForFunction(() => document.querySelector('#document-title')?.textContent === '入库流程验证' && !document.querySelector('#reading-area').hidden); }
async function sourceEdit(value) { await page.locator('#edit-doc').click(); await page.locator('#source-toggle').click(); await page.locator('#markdown-source').fill(value); }
async function save() { const response = page.waitForResponse(r => r.url().endsWith('/api/save') && r.request().method() === 'POST'); await page.locator('#save-doc').click(); return response; }

before(async () => {
  directory = mkdtempSync(join(stateRoot, 'local-sop-ui-check-'));
  assert.ok(resolve(directory).startsWith(stateRoot + sep + 'local-sop-ui-check-'));
  root = join(directory, 'docs'); mkdirSync(join(root, '图片和附件'), { recursive: true });
  writeFileSync(join(root, '图片和附件', 'test.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  writeFileSync(join(root, '来源导航.md'), '# 来源导航\n\n[打开对应原文](入库流程验证.md#L5)\n');
  server = spawn('python', ['-B', '-X', 'utf8', join(app, 'server.py'), '--port', '0', '--root', root, '--state', join(directory, 'history')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  base = await new Promise((resolveReady, reject) => { const timer = setTimeout(() => reject(new Error('Fixture server did not start')), 10000); server.once('error', reject); server.stdout.on('data', data => { const match = data.toString().match(/http:\/\/127\.0\.0\.1:\d+/); if (match) { clearTimeout(timer); resolveReady(match[0]); } }); });
  const chrome = [process.env.LOCAL_SOP_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => p && existsSync(p));
  assert.ok(chrome, 'Install Chrome/Edge or set LOCAL_SOP_CHROME');
  browser = await chromium.launch({ executablePath: chrome, headless: true });
}, { timeout: 20000 });
after(async () => { await browser?.close(); server?.kill(); if (directory) { assert.ok(resolve(directory).startsWith(stateRoot + sep + 'local-sop-ui-check-')); await new Promise(r => setTimeout(r, 300)); rmSync(directory, { recursive: true, force: true }); } });
beforeEach(async () => {
  writeFileSync(join(root, '入库流程验证.md'), original);
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  pageErrors = [];
  context.on('page', tab => tab.on('pageerror', error => pageErrors.push(error.message)));
  page = await context.newPage();
  page.setDefaultTimeout(7000);
  await page.goto(base + '/#doc=' + encodeURIComponent('入库流程验证.md'));
  await waitRead();
});
afterEach(async () => { await context?.close(); assert.deepEqual(pageErrors, [], 'no uncaught browser errors'); });

test('reader renders headings, table and local attachment; Chinese search opens the document', async () => {
  assert.equal(await page.locator('#editor table').count(), 1);
  assert.equal(await page.locator('#editor blockquote').count(), 1);
  await page.waitForFunction(() => [...document.querySelectorAll('#editor img')].every(img => img.complete && img.naturalWidth > 0));
  await page.keyboard.press('Control+k'); await page.locator('#search-input').fill('直播后');
  await page.locator('.search-result').first().waitFor(); await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#search-dialog').open);
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), original);
});

test('Markdown editing saves to disk and survives page reload', async () => {
  const updated = original + '\n新的确认内容。\n'; await sourceEdit(updated);
  assert.equal((await save()).status(), 200); await page.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), updated);
  await page.reload(); await waitRead(); assert.ok((await page.locator('#editor').textContent()).includes('新的确认内容。'));
});

test('outline navigation waits for delayed local images so the requested heading stays in view', async () => {
  writeFileSync(join(root, '入库流程验证.md'), '# 入库流程验证\n\n![资料图片](图片和附件/test.png)\n\n## 目标章节\n\n' + '内容段落。\n\n'.repeat(100));
  await page.route('**/api/asset?*', async route => { await new Promise(resolve => setTimeout(resolve, 400)); await route.continue(); });
  await page.reload(); await waitRead(); await page.addStyleTag({ content: '.tiptap img { width: 500px; }' });
  await page.locator('#outline-links a').filter({ hasText: '目标章节' }).click();
  await page.waitForFunction(() => {
    const heading = [...document.querySelectorAll('#editor h2')].find(node => node.textContent === '目标章节');
    const top = heading?.getBoundingClientRect().top;
    return [...document.querySelectorAll('#editor img')].every(image => image.complete && image.naturalWidth > 0) && top >= 60 && top < 110;
  });
});

test('local source links navigate inside the knowledge base instead of downloading Markdown as an attachment', async () => {
  await page.locator('[data-path="来源导航.md"]').click();
  await page.waitForFunction(() => document.querySelector('#document-title')?.textContent === '来源导航');
  await page.getByRole('link', { name: '打开对应原文' }).click();
  await waitRead();
  assert.ok(page.url().includes(encodeURIComponent('入库流程验证.md')));
});

test('rich text editing retains table, quote and relative image link', async () => {
  await page.locator('#edit-doc').click();
  // The editor centre can land in a table cell. Tiptap already adds an editable paragraph after the image.
  const paragraph = page.locator('.tiptap > img + p:last-child');
  await paragraph.click();
  await page.keyboard.insertText('新增一段执行说明。');
  assert.equal(await paragraph.textContent(), '新增一段执行说明。');
  assert.equal((await save()).status(), 200); await page.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), original + '\n新增一段执行说明。\n');
});

test('failed save preserves editor input and recovers the local draft after reload', async () => {
  const draft = original + '\n不能丢失的草稿。\n';
  await page.route('**/api/save', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: '保存失败测试' }) }));
  await sourceEdit(draft); assert.equal((await save()).status(), 500);
  assert.equal(await page.locator('#markdown-source').inputValue(), draft);
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), original);
  await page.reload(); await waitRead(); await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  assert.ok((await page.locator('#editor').textContent()).includes('不能丢失的草稿。'));
});

test('external AI edit produces a conflict and never overwrites the changed file', async () => {
  const draft = original + '\n我正在编辑。\n'; await sourceEdit(draft);
  const external = '# AI 更新\n\n文件中的新规则。\n'; writeFileSync(join(root, '入库流程验证.md'), external);
  assert.equal((await save()).status(), 409); await page.locator('#conflict-dialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#my-draft').inputValue(), draft);
  assert.equal(await page.locator('#disk-content').inputValue(), external);
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), external);
});

test('connection failure leaves the editable draft available with a local restart instruction', async () => {
  const draft = original + '\n服务断开时保留的草稿。'; await sourceEdit(draft);
  await page.route('**/api/save', route => route.abort('connectionfailed'));
  await page.locator('#save-doc').click();
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('重新启动'));
  assert.equal(await page.locator('#markdown-source').inputValue(), draft);
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), original);
});

test('finishing a save never navigates away from another document the user has opened', async () => {
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; }); const started = new Promise(resolve => { entered = resolve; });
  await page.route('**/api/save', async route => { entered(); await gate; await route.continue(); });
  const updated = original + '\n切换文档时保存。'; await sourceEdit(updated);
  await page.locator('#save-doc').click(); await started;
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-path="来源导航.md"]').click();
  await page.waitForFunction(() => document.querySelector('#document-title')?.textContent === '来源导航');
  const saved = page.waitForResponse(r => r.url().endsWith('/api/save')); release(); assert.equal((await saved).status(), 200);
  await page.waitForFunction(() => !document.querySelector('#edit-doc').disabled);
  assert.equal(await page.locator('#document-title').textContent(), '来源导航');
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), updated);
});

test('failed history restore can be retried, then restored again without reloading', async () => {
  await sourceEdit(original + '\n历史恢复测试。\n'); assert.equal((await save()).status(), 200);
  const preview = async () => {
    await page.locator('#edit-doc').waitFor({ state: 'visible' }); await page.locator('#more-open').click(); await page.locator('#history-open').click();
    await page.locator('#history-items [data-revision]').first().click(); await page.locator('#revision-panel').waitFor({ state: 'visible' });
  };
  const restore = async expected => {
    page.once('dialog', dialog => dialog.accept());
    const restored = page.waitForResponse(r => r.url().endsWith('/api/restore'));
    await page.locator('#restore-version').click();
    assert.equal((await restored).status(), expected);
    await page.waitForFunction(() => !document.querySelector('#restore-version').disabled);
    assert.equal(await page.locator('#history-dialog').isVisible(), expected !== 200);
  };
  await page.route('**/api/revision?*', route => route.fulfill({ status: 500, json: { error: '模拟预览失败' } }), { times: 1 });
  await preview();
  await page.locator('#revision-title').filter({ hasText: '模拟预览失败' }).waitFor();
  assert.equal(await page.locator('#restore-version').isVisible(), false);
  await page.locator('#history-items [data-revision]').first().click();
  await page.route('**/api/restore', route => route.fulfill({ status: 500, json: { error: '模拟失败' } }), { times: 1 });
  await restore(500);
  await restore(200);
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), original);
  await preview();
  await restore(200);
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), original + '\n历史恢复测试。\n');
});

test('cancelling creation and a failed creation both keep the unsaved editor open', async () => {
  const draft = original + '\n新建之前的重要内容';
  await sourceEdit(draft);
  const create = async (title, allow) => {
    await page.locator('#new-doc').click();
    await page.locator('#new-title').fill(title);
    page.once('dialog', dialog => allow ? dialog.accept() : dialog.dismiss());
    await page.locator('#new-form button[type=submit]').click();
    await page.waitForFunction(() => !document.querySelector('#new-form button[type=submit]').disabled);
  };
  await create('取消新建', false);
  assert.equal(existsSync(join(root, '取消新建.md')), false);
  assert.equal(await page.locator('#new-dialog').isVisible(), false);
  assert.equal(await page.locator('#markdown-source').inputValue(), draft);
  assert.equal(await page.locator('#save-doc').isEnabled(), true);
  await create('来源导航', true);
  assert.match(await page.locator('#new-error').textContent(), /同名/);
  await page.locator('#new-dialog .dialog-close').first().click();
  assert.equal(await page.locator('#markdown-source').inputValue(), draft);
  assert.match(await page.locator('#save-status').textContent(), /未保存/);
  await page.locator('#cancel-edit').click();
  await page.getByRole('button', { name: '恢复草稿', exact: true }).waitFor();
  const drafts = () => page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('local-sop.draft:')).map(key => {
      const { source, content } = JSON.parse(localStorage.getItem(key));
      return { source, content };
    }));
  assert.deepEqual(await drafts(), [{ source: true, content: draft }]);
  await page.locator('#edit-doc').click(); await page.locator('#cancel-edit').click();
  await page.getByRole('button', { name: '恢复草稿', exact: true }).waitFor();
  assert.deepEqual(await drafts(), [{ source: true, content: draft }]);
  await page.reload(); await waitRead();
  await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  assert.equal(await page.locator('#markdown-source').inputValue(), draft);
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), original);
});

test('a failed read after creating a new file never reinitializes the previous editor', async () => {
  const draft = original + '\n新文档打开失败后应当保留';
  await sourceEdit(draft);
  await page.route('**/api/document?*', route => route.fulfill({ status: 500, json: { error: '模拟读取失败' } }), { times: 1 });
  await page.locator('#new-doc').click();
  await page.locator('#new-title').fill('新建后读取失败');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#new-form button[type=submit]').click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('读取失败'));
  assert.equal(await page.locator('#markdown-source').isVisible(), true);
  assert.equal(await page.locator('#markdown-source').inputValue(), draft);
  assert.match(await page.locator('#save-status').textContent(), /未保存/);
});

test('storage quota failure keeps the only copy open and still allows saving to disk', async () => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  });
  const draft = original + '\n浏览器空间不足';
  await sourceEdit(draft);
  await page.locator('#cancel-edit').click();
  await page.locator('[data-path="来源导航.md"]').click();
  assert.equal(await page.locator('#markdown-source').isVisible(), true);
  assert.equal(await page.locator('#markdown-source').inputValue(), draft);
  assert.match(await page.locator('#toast').textContent(), /无法.*保存草稿/);
  assert.equal((await save()).status(), 200);
  await page.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), draft);
});

test('independent tabs keep separate recovery drafts even while one save is in flight', async () => {
  const second = await context.newPage(); second.setDefaultTimeout(7000);
  await second.goto(page.url()); await second.locator('#edit-doc').waitFor({ state: 'visible' });
  await sourceEdit(original + '\n甲先写');
  await second.locator('#edit-doc').click(); await second.locator('#source-toggle').click();
  await second.locator('#markdown-source').fill(original + '\n乙提交');
  let release, entered;
  const waitForSave = new Promise(resolve => { entered = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  await second.route('**/api/save', async route => { entered(); await hold; await route.continue(); });
  await second.locator('#save-doc').click(); await waitForSave;
  const newer = original + '\n甲未保存的后续修改';
  try { await page.locator('#markdown-source').fill(newer); } finally { release(); }
  await second.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)
    .filter(k => k.startsWith('local-sop.draft:')).map(k => JSON.parse(localStorage.getItem(k)).content)), [newer]);
  await page.close();
  await second.reload();
  await second.getByRole('button', { name: '恢复草稿', exact: true }).click();
  assert.equal(await second.locator('#my-draft').inputValue(), newer);
  assert.equal(await second.locator('#disk-content').inputValue(), original + '\n乙提交');
});

test('legacy drafts survive a different editing session and remain selectable and recoverable', async () => {
  const old = original + '\n旧版草稿';
  await page.evaluate(async ({ old, route }) => {
    const { root } = await (await fetch('/api/documents')).json();
    const { path, version } = await (await fetch(route)).json();
    localStorage.setItem('local-sop.draft:' + root + ':' + path, JSON.stringify({ content: old, version }));
  }, { old, route: docURL() });
  await page.reload(); await waitRead();
  await sourceEdit(original + '\n这次的草稿');
  await page.locator('#cancel-edit').click();
  await page.locator('#draft-options').waitFor();
  const options = await page.locator('#draft-options option').allTextContents();
  assert.equal(options.length, 2);
  await page.locator('#draft-options').selectOption({ index: options.findIndex(item => item.includes('旧版草稿')) });
  await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  assert.equal(await page.locator('#editor').textContent().then(text => text.includes('旧版草稿')), true);
  assert.equal((await save()).status(), 200);
  await page.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.equal(readFileSync(join(root, '入库流程验证.md'), 'utf8'), old);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('local-sop.draft:')).length), 1);
});

const special = '# 入库流程验证\n\n- [x] 已确认\n- [ ] 待核对\n  - 嵌套清单\n\n<!-- 内部批注 -->\n\n<video src="图片和附件/test.mp4" controls></video>\n\n![图片](图片和附件/test.png)\n\n| 说明 | 示例 |\n| --- | --- |\n| 示例 | \\*转义\\* |\n\n最后一段\n';
test('Markdown editing, preview and draft recovery preserve source text, BOM and CRLF', async () => {
  const file = join(root, '入库流程验证.md');
  const bytes = value => '\uFEFF' + value.replaceAll('\n', '\r\n');
  writeFileSync(file, bytes(special)); await page.reload(); await waitRead();
  await page.locator('#edit-doc').click(); await page.locator('#source-toggle').click();
  assert.equal(await page.locator('#markdown-source').inputValue(), special);
  const edited = special.replace('最后一段', '只改最后一段');
  await page.locator('#markdown-source').fill(edited);
  await page.locator('#source-toggle').click(); await page.locator('#source-toggle').click();
  assert.equal(await page.locator('#markdown-source').inputValue(), edited);
  await page.locator('#cancel-edit').click();
  await page.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.equal(readFileSync(file, 'utf8'), bytes(special));
  await page.reload(); await waitRead();
  await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  assert.equal(await page.locator('#markdown-source').inputValue(), edited);
  assert.equal((await save()).status(), 200);
  assert.equal(readFileSync(file, 'utf8'), bytes(edited));
});

test('rich text edits preserve unrelated Markdown blocks including checkboxes and video', async () => {
  const file = join(root, '入库流程验证.md');
  writeFileSync(file, special); await page.reload(); await waitRead();
  await page.locator('#edit-doc').click(); await page.locator('.tiptap').click();
  await page.keyboard.press('Control+End'); await page.keyboard.type('改动');
  assert.equal((await save()).status(), 200);
  assert.equal(readFileSync(file, 'utf8'), special.replace('最后一段', '最后一段改动'));
});

test('task list checkboxes retain their state and toggling one preserves unrelated source', async () => {
  const file = join(root, '入库流程验证.md');
  writeFileSync(file, special); await page.reload(); await waitRead();
  const checks = page.locator('.tiptap input[type="checkbox"]');
  assert.equal(await checks.count(), 2);
  assert.equal(await checks.first().isChecked(), true);
  assert.equal(await checks.last().isChecked(), false);
  await page.locator('#edit-doc').click();
  await checks.first().click();
  assert.equal((await save()).status(), 200);
  assert.equal(readFileSync(file, 'utf8'), special.replace('[x]', '[ ]'));
});

test('a hidden exact match cannot receive an edit intended for an HTML paragraph', async () => {
  const file = join(root, '入库流程验证.md');
  const raw = '# 入库流程验证\n\n<!--\n目标\n-->\n\n<p>目标</p>\n\n结尾';
  writeFileSync(file, raw); await page.reload(); await waitRead();
  await page.locator('#edit-doc').click();
  const target = page.locator('.tiptap p').filter({ hasText: /^目标$/ });
  assert.equal(await target.count(), 1);
  await target.click();
  await page.keyboard.press('Home'); await page.keyboard.press('Shift+End');
  await page.keyboard.insertText('新内容');
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem(
    Object.keys(localStorage).find(key => key.startsWith('local-sop.draft:')))));
  assert.equal(draft.review, raw);
  assert.match(draft.content, /新内容/);
  assert.doesNotMatch(draft.content, /<!--\n新内容/);
  await page.locator('#save-doc').click(); await page.locator('#source-review').waitFor();
  assert.equal(await page.locator('#review-original').inputValue(), raw);
  assert.equal(await page.locator('#review-result').inputValue(), draft.content);
  await page.locator('#source-review .dialog-close').click();
  assert.equal(readFileSync(file, 'utf8'), raw);
});

test('ambiguous rich edits show both versions before writing, including after recovery', async () => {
  const file = join(root, '入库流程验证.md');
  const duplicate = special + '\n最后一段\n\n最后一段\n';
  writeFileSync(file, duplicate); await page.reload(); await waitRead();
  await page.locator('#edit-doc').click();
  await page.locator('.tiptap p').filter({ hasText: /^最后一段$/ }).nth(1).click();
  await page.keyboard.press('End'); await page.keyboard.type('复查');
  const changed = await page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('local-sop.draft:')).map(key => JSON.parse(localStorage.getItem(key))));
  assert.match(changed[0].content, /最后一段复查/);
  assert.equal(changed[0].review, duplicate);
  await page.locator('#save-doc').click(); await page.locator('#source-review').waitFor();
  assert.equal(await page.locator('#review-original').inputValue(), duplicate);
  const proposed = await page.locator('#review-result').inputValue();
  assert.match(proposed, /复查/);
  assert.equal(readFileSync(file, 'utf8'), duplicate);
  await page.locator('#source-review .dialog-close').click();
  await page.locator('#cancel-edit').click();
  await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  await page.locator('#save-doc').click(); await page.locator('#source-review').waitFor();
  assert.equal(await page.locator('#review-original').inputValue(), duplicate);
  assert.equal(await page.locator('#review-result').inputValue(), proposed);
  assert.equal(readFileSync(file, 'utf8'), duplicate);
  await page.locator('#review-save').click(); await page.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.equal(readFileSync(file, 'utf8'), proposed);
});

test('mobile navigation creates a real inbox document without horizontal overflow', async () => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.locator('.mobile-menu').click();
  await page.locator('[data-scope="收件箱/"]').click(); await page.locator('#collection-new').click();
  await page.locator('#new-title').fill('手机收件箱记录'); await page.locator('#new-form button[type=submit]').click();
  await page.locator('#source-toggle').waitFor({ state: 'visible' }); await page.locator('#source-toggle').click();
  const body = '# 手机收件箱记录\n\n请 AI 帮我整理的内容。'; await page.locator('#markdown-source').fill(body);
  assert.equal((await save()).status(), 200); await page.locator('#edit-doc').waitFor({ state: 'visible' });
  assert.equal(readFileSync(join(root, '收件箱', '手机收件箱记录.md'), 'utf8'), body);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
