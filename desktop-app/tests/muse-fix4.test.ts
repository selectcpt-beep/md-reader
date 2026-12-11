// muse-fix4 修的几项里能离线单测的部分：
// - 放弃更改按内容比对，不拿 dirty 当门（live-editor.js 源码断言）
// - 静默自动保存不清 dirty（live-editor.js 源码断言）
// - 表上缝隙双击落点：离表近插段落、离上一块近落上一块末尾（pickGapLanding 纯函数）
// 其余（放弃更改端到端、双击落点端到端、刷新进度、三击）靠无头浏览器探针，见修改记录。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pickGapLanding } from '../src/renderer/js/editor/plugin-utils.js';

const readSrc = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const liveEditor = readSrc('../src/renderer/js/modules/live-editor.js');
const milkdownEntry = readSrc('../src/renderer/js/editor/milkdown-entry.js');

// ---------- 放弃更改：按内容比对 ----------

describe('放弃更改按内容比对', () => {
  it('canDiscardChanges 不拿 dirty 当门', () => {
    const start = liveEditor.indexOf('function canDiscardChanges()');
    expect(start).toBeGreaterThan(-1);
    const body = liveEditor.slice(start, liveEditor.indexOf('\n  }', start));
    expect(body).not.toContain('if (!dirty)');
    expect(body).toContain('session.file.content !== orig');
  });

  it('静默自动保存不清 dirty（草稿只进会话，没写回磁盘）', () => {
    const idx = liveEditor.indexOf('// quiet：浏览器写不了盘');
    expect(idx).toBeGreaterThan(-1);
    const end = liveEditor.indexOf('return true;', idx);
    expect(end).toBeGreaterThan(idx);
    const branch = liveEditor.slice(idx, end);
    expect(branch).not.toContain('dirty = false');
    expect(branch).not.toContain("classList.remove('is-dirty')");
  });

  it('手动保存仍清 dirty（已保存到磁盘/已下载）', () => {
    // save() 里 quiet 分支之外仍有 dirty = false（手动保存路径）
    expect(liveEditor).toContain('dirty = false;');
  });

  it('dblclick 处理把 allowInsert=true 传给 fixTableLeak', () => {
    expect(liveEditor).toContain('fixTableLeak(e.clientX, e.clientY, false, true)');
  });

  it('单击处理不传 allowInsert（点一下不插段落）', () => {
    expect(liveEditor).toContain('fixTableLeak(e.clientX, e.clientY, true)');
  });
});

// ---------- 表上缝隙双击落点 ----------

describe('表上缝隙双击落点 pickGapLanding', () => {
  it('离表近 → insert（表前插空段落）', () => {
    expect(pickGapLanding(20, 5)).toBe('insert');
    expect(pickGapLanding(30, 2)).toBe('insert');
  });

  it('平局算离表近 → insert（宁可插段落也不缀标题）', () => {
    expect(pickGapLanding(10, 10)).toBe('insert');
    expect(pickGapLanding(0, 0)).toBe('insert');
  });

  it('离上一块近 → prevEnd（落上一块末尾）', () => {
    expect(pickGapLanding(5, 20)).toBe('prevEnd');
    expect(pickGapLanding(2, 30)).toBe('prevEnd');
  });

  it('点在上一块上（dUp 为负）→ prevEnd', () => {
    expect(pickGapLanding(-3, 30)).toBe('prevEnd');
  });
});

describe('fixTableLeak 接 allowInsert', () => {
  it('双击先按坐标判断表上缝隙', () => {
    expect(milkdownEntry).toContain('fixTableLeak: (clientX, clientY, onlyCollapsed, allowInsert)');
    expect(milkdownEntry).toContain('correctTopGapClick(view, clientX, clientY)');
  });

  it('表前插段落用 TextSelection 落在新段落里', () => {
    expect(milkdownEntry).toContain('function insertParagraphBefore(view, tablePos)');
    expect(milkdownEntry).toContain('TextSelection.create(tr.doc, tablePos + 1)');
  });
});
