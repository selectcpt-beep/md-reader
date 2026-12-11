// muse-fix5 修的几项里能离线单测的部分：
// - Bug 1：guard 改判“矩形验算过的真单元格”（pointOnRealCell），不再只凭
//   elementFromPoint + closest('table')；表上缝隙一律插段落，不再按上下
//   位置分流（pickGapLanding 不再用于这里）；双击后 0/30/100ms 三次复查
//   走 recheckTableLeak（只在选区还落在表里时才纠正，防多插段落）。
// - Bug 2：revertToOriginal() 和 open() 成功后都刷新字数。
// 其余（多点位网格双击、放弃后字数立即刷新）靠无头浏览器探针，见修改记录。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const readSrc = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const liveEditor = readSrc('../src/renderer/js/modules/live-editor.js');
const milkdownEntry = readSrc('../src/renderer/js/editor/milkdown-entry.js');

// ---------- Bug 1：真单元格判定 ----------

describe('Bug 1：点在真实单元格上才算表内', () => {
  it('新加 pointOnRealCell：命中测试 + 单元格矩形双重验算', () => {
    expect(milkdownEntry).toContain('function pointOnRealCell(clientX, clientY)');
    expect(milkdownEntry).toContain("el.closest('th,td')");
    expect(milkdownEntry).toContain('cell.getBoundingClientRect()');
    expect(milkdownEntry).toContain('clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom');
  });

  it('correctTopGapClick 开头用 pointOnRealCell 判表内，不再只凭 table 矩形', () => {
    const start = milkdownEntry.indexOf('function correctTopGapClick');
    expect(start).toBeGreaterThan(-1);
    const body = milkdownEntry.slice(start, milkdownEntry.indexOf('\n}\n', start));
    expect(body).toContain('if (pointOnRealCell(clientX, clientY)) return false;');
    expect(body).not.toContain("if (clientY >= r.top && clientY <= r.bottom && clientX >= r.left && clientX <= r.right) return false;");
  });

  // 第六轮改了边界：首格矩形顶边 362.98，第一行文字顶边 400.98，差 38px；
  // 表顶边沿和表顶内侧 1/2px 的点几何上已进首格矩形、人眼看着是缝隙。
  // 边界改用第一行文字的顶边（firstRowTextTop），首格矩形顶边只当拿不到
  // 文字顶边时的退路。
  it('表顶边沿（第一行文字顶边之上）算缝隙，表里更深处才不管', () => {
    expect(milkdownEntry).toContain('firstRowTextTop(t)');
    expect(milkdownEntry).toContain('const topEdge = textTop != null ? textTop : (fr ? fr.top : null);');
    expect(milkdownEntry).toContain('if (topEdge != null && clientY < topEdge)');
  });

  it('fixTableLeak 兜底和 focusAt 也用 pointOnRealCell，不再用 closest(table)', () => {
    expect(milkdownEntry).toContain('if (pointOnRealCell(clientX, clientY)) return;');
    expect(milkdownEntry).not.toContain("el.closest('table')");
    expect(milkdownEntry).not.toContain('closest(table)');
  });
});

// ---------- Bug 1：表上缝隙一律插段落 ----------

describe('Bug 1：表上缝隙一律插段落', () => {
  it('correctTopGapClick 不再按上下位置分流，不缀上一块末尾', () => {
    const start = milkdownEntry.indexOf('function correctTopGapClick');
    expect(start).toBeGreaterThan(-1);
    const body = milkdownEntry.slice(start, milkdownEntry.indexOf('\n}\n', start));
    expect(body).not.toContain('pickGapLanding(');
    expect(body).not.toContain("=== 'prevEnd'");
    expect(body).not.toContain('TextSelection.near(doc.resolve(tablePos), -1)');
    expect(body).toContain('insertParagraphBefore(view, tablePos);');
  });

  it('上一块就是空段落时光标直接进它，不重复插段', () => {
    expect(milkdownEntry).toContain("prev.type.name === 'paragraph' && prev.textContent === ''");
  });
});

// ---------- Bug 1：150ms 守卫 ----------

describe('Bug 1：双击后 0/30/100ms 守卫', () => {
  it('新加 recheckTableLeak：只在选区还落在表里时才纠正', () => {
    expect(milkdownEntry).toContain('recheckTableLeak: (clientX, clientY) => {');
    expect(milkdownEntry).toContain('const tbl = enclosingTable($pos);');
    expect(milkdownEntry).toContain('if (pointOnRealCell(clientX, clientY)) return;');
    expect(milkdownEntry).toContain('correctTopGapClick(view, clientX, clientY)');
  });

  it('live-editor 双击后 0/30/100/200/400/700/1000ms 七次复查走 recheckTableLeak（第七轮：100ms 守卫不够，晚落稳在 300ms 后还会进表头）', () => {
    expect(liveEditor).toContain('[0, 30, 100, 200, 400, 700, 1000].forEach((ms) => {');
    expect(liveEditor).toContain('recheckTableLeak(gx, gy)');
  });

  it('延迟复查不再直接调 fixTableLeak（免得用户刚打的字又被挪走、多插段落）', () => {
    const dbl = liveEditor.indexOf("host.addEventListener('dblclick'");
    expect(dbl).toBeGreaterThan(-1);
    const body = liveEditor.slice(dbl, liveEditor.indexOf('if (session.editing) return;', dbl));
    // 双击处理里 fixTableLeak(..., false, true) 只剩同步那一次
    expect(body.match(/fixTableLeak\(e\.clientX, e\.clientY, false, true\)/g)?.length).toBe(1);
    expect(body).not.toContain('}, 0);');
  });
});

// ---------- Bug 2：放弃更改 / 打开后字数立即刷新 ----------

describe('Bug 2：字数刷新', () => {
  it('revertToOriginal() 在 open() 成功后按原文刷新字数', () => {
    const start = liveEditor.indexOf('async function revertToOriginal()');
    expect(start).toBeGreaterThan(-1);
    const body = liveEditor.slice(start, liveEditor.indexOf('\n  }', start) + 4);
    expect(body).toContain('ui.updateWordCount(markdownParser.countWords(body))');
  });

  it('open() 成功后也刷新字数（不再留上个文件的残留数）', () => {
    const start = liveEditor.indexOf('async function open(');
    expect(start).toBeGreaterThan(-1);
    const body = liveEditor.slice(start, liveEditor.indexOf('\n  function isDirty()', start));
    expect(body).toContain("ui.updateWordCount(markdownParser.countWords(bodyMarkdown || ''))");
  });
});
