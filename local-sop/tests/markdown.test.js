import test from 'node:test';
import assert from 'node:assert/strict';
import { keepLineEndings, richEdit } from '../src/markdown.js';

const matchesProjection = (source, expected) => source.replaceAll('\r\n', '\n')
  .replace('- [ ] ', '- ').replace(/\n$/, '') === expected;

test('an unchanged rich projection always returns the exact input', () => {
  const raw = '# 标题\r\n\r\n- [x] 任务\r\n<!-- 备注 -->\r\n';
  assert.deepEqual(richEdit(raw, '# 标题\n\n- 任务', '# 标题\n\n- 任务'), { content: raw });
});

test('mixed line endings survive inserts, deletion and a final paragraph edit', () => {
  const raw = '甲\r\n乙\n丙\r\n末段\r\n';
  assert.equal(keepLineEndings(raw, '甲\n乙\n丙\n修改\n'), '甲\r\n乙\n丙\r\n修改\r\n');
  assert.equal(keepLineEndings(raw, '乙\n丙\n末段\n'), '乙\n丙\r\n末段\r\n');
  assert.equal(keepLineEndings(raw, '新增\n甲\n乙\n丙\n末段\n'), '新增\r\n' + raw);
});

test('an exact unique block can change without touching unrelated normalized content', () => {
  const raw = '## 第一章\r\n\r\n旧段\r\n\r\n- [ ] 未完成\r\n\r\n最后\r\n';
  const before = '## 第一章\n\n旧段\n\n- 未完成\n\n最后';
  for (const [from, to] of [['第一章', '标题'], ['旧段', '新段'], ['最后', '结尾']]) {
    assert.deepEqual(richEdit(raw, before, before.replace(from, to), matchesProjection), { content: raw.replace(from, to) });
  }
  assert.deepEqual(richEdit(raw, before, before + '\n\n新增', matchesProjection), { content: raw + '\r\n新增\r\n' });
});

test('unmatched or ambiguous source blocks require review before writing', () => {
  const raw = '- [ ] 事项\n\n重复\n\n重复\n', before = '- 事项\n\n重复\n\n重复';
  assert.equal(richEdit(raw, before, before.replace('事项', '其他'), matchesProjection).review, raw);
  assert.equal(richEdit(raw, before, before.replace('重复', '新文字'), matchesProjection).review, raw);
  assert.deepEqual(richEdit(raw, before, before + '结尾', matchesProjection), { content: raw.slice(0, -1) + '结尾\n' });
});

test('a text match cannot authorize a merge when the edited paragraph is still unchanged', () => {
  const raw = '<!--\n目标\n-->\n\n<p>目标</p>\n\n结尾';
  const before = '目标\n\n结尾', after = '新内容\n\n结尾';
  const sameVisible = (source, expected) => source.replace(/<!--[\s\S]*?-->/, '')
    .replaceAll(/<\/?p>/g, '').trim() === expected;
  for (const check of [sameVisible, undefined, () => { throw new Error('cannot parse'); }]) {
    assert.deepEqual(richEdit(raw, before, after, check), { content: after, review: raw });
  }
});

test('simple edits and appends also require a successful round trip', () => {
  for (const proposed of ['修改', '正文\n\n新增']) {
    assert.deepEqual(richEdit('正文', '正文', proposed, () => false), { content: proposed, review: '正文' });
  }
});

test('typing after an editor-only paragraph keeps the inserted blank line', () => {
  const image = '![图](图片.png)';
  const proposed = image + '\n\n\n\n追加';
  assert.deepEqual(richEdit(image + '\n', image + '\n\n', proposed, matchesProjection),
    { content: proposed + '\n' });
});
