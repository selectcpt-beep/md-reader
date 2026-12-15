// muse-fix6 修的几项里能离线单测的部分：
// - Bug 1：缝隙下半和表顶边沿进表头。边界不用单元格矩形顶、不用表格矩形顶，
//   改用第一行文字的顶边（firstRowTextTop，Range 取首行矩形）：标题底边到
//   第一行文字顶边之间的整条带子都算缝隙，一律在表前插段落。
//   pointOnRealCell 里第一行的格子也加了同一道；correctTopGapClick 表框内
//   分支的边界也改成文字顶边。
// - 附带：空段落序列化成 <br />，countWords 把 br 当成一个英文单词，只双击
//   一下缝隙字数就多 1；countWords 里把 <br> 去掉再数。
// 其余（多点位网格双击、两种缝隙高度、放弃后字数）靠无头浏览器探针，见修改记录。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const readSrc = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const milkdownEntry = readSrc('../src/renderer/js/editor/milkdown-entry.js');
const markdownSrc = readSrc('../src/renderer/js/modules/markdown.js');

// ---------- Bug 1：边界改用第一行文字的顶边 ----------

describe('Bug 1：边界改用第一行文字的顶边', () => {
  it('新加 firstRowTextTop：Range 取首格第一行文字的首行矩形', () => {
    expect(milkdownEntry).toContain('function firstRowTextTop(table)');
    expect(milkdownEntry).toContain('document.createTreeWalker');
    expect(milkdownEntry).toContain('range.selectNodeContents(tn)');
    expect(milkdownEntry).toContain('range.getClientRects()');
    expect(milkdownEntry).toContain('rects[0].top');
  });

  it('firstRowTextTop 取第一行各格文字顶边的最小值，没文字退回首格矩形顶边', () => {
    const start = milkdownEntry.indexOf('function firstRowTextTop(table)');
    expect(start).toBeGreaterThan(-1);
    const body = milkdownEntry.slice(start, milkdownEntry.indexOf('\n}\n', start));
    expect(body).toContain("table.querySelector('tr')");
    expect(body).toContain("firstRow.querySelectorAll('th,td')");
    expect(body).toContain('if (top == null || t < top) top = t;');
    expect(body).toContain('if (top != null) return top;');
  });

  it('pointOnRealCell：第一行的格子，点在文字顶边之上不算表内', () => {
    const start = milkdownEntry.indexOf('function pointOnRealCell(clientX, clientY)');
    expect(start).toBeGreaterThan(-1);
    const body = milkdownEntry.slice(start, milkdownEntry.indexOf('\n}\n', start));
    expect(body).toContain("row === table.querySelector('tr')");
    expect(body).toContain('firstRowTextTop(table)');
    expect(body).toContain('if (textTop != null && clientY < textTop) return false;');
  });

  it('correctTopGapClick 表框内分支：边界是文字顶边，不再是首格矩形顶边', () => {
    const start = milkdownEntry.indexOf('function correctTopGapClick');
    expect(start).toBeGreaterThan(-1);
    const body = milkdownEntry.slice(start, milkdownEntry.indexOf('\n}\n', start));
    expect(body).toContain('firstRowTextTop(t)');
    expect(body).toContain('const topEdge = textTop != null ? textTop : (fr ? fr.top : null);');
    expect(body).toContain('if (topEdge != null && clientY < topEdge)');
    expect(body).not.toContain('if (fr && clientY < fr.top)');
  });

  it('fixTableLeak / recheckTableLeak / focusAt 的 guard 仍走 pointOnRealCell', () => {
    expect(milkdownEntry).toContain('if (pointOnRealCell(clientX, clientY)) return;');
    expect(milkdownEntry).toContain('if (!pointOnRealCell(clientX, clientY))');
  });
});

// ---------- 附带：空段落不算字 ----------

describe('附带：空段落序列化成的 <br /> 不算字', () => {
  // markdown.js 是 plain script（不 export），把 countWords 方法体抠出来跑。
  const m = markdownSrc.match(/countWords\(markdown\) \{([\s\S]*?)\n  \}/);
  expect(m).not.toBeNull();
  const countWords = new Function('markdown', m![1]) as (md: string) => number;

  it('countWords 里先把 <br> 去掉再数', () => {
    expect(markdownSrc).toContain("text.replace(/<br\\s*\\/?>/gi, '');");
  });

  it('<br /> 单独出现不算字', () => {
    expect(countWords('<br />')).toBe(0);
    expect(countWords('<br>')).toBe(0);
    expect(countWords('<br/>')).toBe(0);
  });

  it('插了空段落（序列化成 <br />）前后字数不变', () => {
    const before = '# 探针测试文档\n\n这是一段正文。\n\n## 快捷键\n\n| 快捷键 | 说明 |\n| --- | --- |\n| Ctrl+S | 保存 |\n';
    const after = '# 探针测试文档\n\n这是一段正文。\n\n## 快捷键\n\n<br />\n\n| 快捷键 | 说明 |\n| --- | --- |\n| Ctrl+S | 保存 |\n';
    expect(countWords(after)).toBe(countWords(before));
  });

  it('正常中英文照常数', () => {
    expect(countWords('hello world')).toBe(2);
    expect(countWords('你好世界')).toBe(4);
    expect(countWords('Ctrl+S')).toBe(2);
    expect(countWords('a <br /> b')).toBe(2);
    // 注意：去掉标签会把紧贴两边的字母连起来（'a<br />b' -> 'ab' 算 1 个词），
    // 空段落序列化成的 <br /> 总是独占一行，不会贴着字母，不影响实际计数。
    expect(countWords('a<br />b')).toBe(1);
  });
});
