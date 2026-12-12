// Muse 接手修的 7 个问题里能离线单测的部分：
// - 问题 1：三击判定（classifyClick / shouldInterceptTripleClick）
// - 问题 7：emoji 短码查找、VitePress 容器开头/收尾行判定、frontmatter 剥离
// 其余（标签栏、进度恢复、窄屏顶栏、表格提示、双击定位、HTML 预览）依赖 DOM/编辑器，
// 靠 bundle 构建 + 代码走查 + BOT 明天真机复验，见修改记录。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  classifyClick,
  shouldInterceptTripleClick,
  findShortcodes,
  matchContainerOpen,
  isContainerClose,
} from '../src/renderer/js/editor/plugin-utils.js';

// markdown.js 是 plain <script> 加载的普通脚本（不能 import），
// 这里读源码直接求值，测的是真实代码里的 MarkdownParser。
const markdownSrc = readFileSync(
  fileURLToPath(new URL('../src/renderer/js/modules/markdown.js', import.meta.url)),
  'utf8',
);
const { MarkdownParser } = new Function(
  `${markdownSrc}; return { MarkdownParser, markdownParser };`,
)();
const parser = new MarkdownParser();

function clickEvent(x: number, y: number) {
  return { clientX: x, clientY: y };
}

describe('问题 1：三击判定', () => {
  it('第一次点是 singleClick', () => {
    expect(classifyClick({ time: 0, x: 0, y: 0, type: '' }, clickEvent(100, 200))).toBe('singleClick');
  });

  it('500ms 内、10px 内连点两次是 doubleClick', () => {
    const now = Date.now();
    expect(
      classifyClick({ time: now - 100, x: 100, y: 200, type: 'singleClick' }, clickEvent(102, 201)),
    ).toBe('doubleClick');
  });

  it('双击后再点一下（500ms 内、10px 内）是 tripleClick', () => {
    const now = Date.now();
    expect(
      classifyClick({ time: now - 100, x: 100, y: 200, type: 'doubleClick' }, clickEvent(101, 199)),
    ).toBe('tripleClick');
  });

  it('点得远（超过 10px）不算连击', () => {
    const now = Date.now();
    expect(
      classifyClick({ time: now - 100, x: 100, y: 200, type: 'singleClick' }, clickEvent(200, 200)),
    ).toBe('singleClick');
  });

  it('隔得久（超过 500ms）不算连击', () => {
    const now = Date.now();
    expect(
      classifyClick({ time: now - 800, x: 100, y: 200, type: 'singleClick' }, clickEvent(100, 200)),
    ).toBe('singleClick');
  });

  it('只拦截“三击 + 空白处”，段内三击（选段落）放行', () => {
    expect(shouldInterceptTripleClick('tripleClick', -1)).toBe(true);
    expect(shouldInterceptTripleClick('tripleClick', 5)).toBe(false);
    expect(shouldInterceptTripleClick('doubleClick', -1)).toBe(false);
    expect(shouldInterceptTripleClick('singleClick', -1)).toBe(false);
  });
});

describe('问题 7：emoji 短码', () => {
  it(':+1: 找到并对应 👍', () => {
    expect(findShortcodes(':+1: great')).toEqual([
      { name: '+1', emoji: '👍', index: 0, length: 4 },
    ]);
  });

  it('一行里多个短码都找到，位置对', () => {
    const found = findShortcodes('hello :smile: world :fire:');
    expect(found.map((f) => f.name)).toEqual(['smile', 'fire']);
    expect(found[0].index).toBe(6);
    expect(found[1].emoji).toBe('🔥');
  });

  it('不在表里的短码、时间里的冒号不处理', () => {
    expect(findShortcodes(':unknowncode:')).toEqual([]);
    expect(findShortcodes('10:30:45')).toEqual([]);
    expect(findShortcodes('https://example.com/a:b')).toEqual([]);
  });
});

describe('问题 7：VitePress 容器', () => {
  it('开头行：kind 和同行标题都认', () => {
    expect(matchContainerOpen(':::info You are reading the documentation for Vue 3!')).toEqual({
      kind: 'info',
      title: 'You are reading the documentation for Vue 3!',
    });
    expect(matchContainerOpen(':::tip Prerequisites')).toEqual({
      kind: 'tip',
      title: 'Prerequisites',
    });
  });

  it('开头行没写标题时默认标题是空串（种类由 CSS 徽章显示，不重复写一遍）', () => {
    expect(matchContainerOpen(':::info')).toEqual({ kind: 'info', title: '' });
    expect(matchContainerOpen(':::details')).toEqual({ kind: 'details', title: '' });
  });

  it('收尾行：::: 和缩进的 ::: 都认', () => {
    expect(isContainerClose(':::')).toBe(true);
    expect(isContainerClose('  :::')).toBe(true);
    expect(isContainerClose(':::info foo')).toBe(false);
    expect(isContainerClose('normal text')).toBe(false);
  });

  it('不是容器的行不认', () => {
    expect(matchContainerOpen(':::unknown foo')).toBeNull();
    expect(matchContainerOpen('normal text')).toBeNull();
  });
});

describe('问题 7：frontmatter 剥离', () => {
  it('Vue 文件的 frontmatter（LF、无 BOM）剥掉', () => {
    const md = '---\nfooter: false\n---\n\n# Introduction {#introduction}\n';
    expect(parser.removeFrontmatter(md)).toBe('\n# Introduction {#introduction}\n');
    expect(parser.extractFrontmatter(md)).toEqual({ footer: 'false' });
  });

  it('Windows 换行（CRLF）也剥掉', () => {
    const md = '---\r\nfooter: false\r\n---\r\n\r\n# Hi\r\n';
    expect(parser.removeFrontmatter(md)).toBe('\r\n# Hi\r\n');
    expect(parser.extractFrontmatter(md)).toEqual({ footer: 'false' });
  });

  it('文件头 BOM 也剥掉', () => {
    const md = '\uFEFF---\ntitle: x\n---\n# Hi\n';
    expect(parser.removeFrontmatter(md)).toBe('# Hi\n');
  });

  it('没有 frontmatter 的不动；只有开头没有收尾的不动', () => {
    expect(parser.removeFrontmatter('# Hi\ntext\n')).toBe('# Hi\ntext\n');
    expect(parser.removeFrontmatter('---\ntitle: x\n# Hi\n')).toBe('---\ntitle: x\n# Hi\n');
    expect(parser.extractFrontmatter('# Hi\n')).toBeNull();
  });
});
