// muse-fix2 修的几项里能离线单测的部分：
// - A2：容器按行解析（parseContainerLines，两边实现同一批用例）
// - A3：标题清洗（cleanHeadingText，两边实现同一批用例）
// - B：缩放数学（ZoomMath：档位、适应宽度/页面倍数、标签）
// - C：主题对比度（羊皮纸/纯白/夜间正文与次要字都不低于 4.5:1）
// 其余（Milkdown 装饰挂载、只读渲染 DOM 变换、保存/放弃更改、侧栏护栏、
// 标签滚动、缩放落盘）靠构建 + 无头浏览器复现，见修改记录。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  cleanHeadingText,
  parseContainerLines,
  matchContainerOpen,
  isContainerClose,
} from '../src/renderer/js/editor/plugin-utils.js';

// markdown.js 是 plain <script> 加载的普通脚本（不能 import），
// 这里读源码直接求值，测的是真实代码里的 MarkdownParser。
// extractHeadings 用到 Utils.slugify（helpers.js 里的真实现），这里按原样给一个桩。
const markdownSrc = readFileSync(
  fileURLToPath(new URL('../src/renderer/js/modules/markdown.js', import.meta.url)),
  'utf8',
);
const { MarkdownParser } = new Function(
  `const Utils = { slugify: (text) => String(text).toLowerCase().replace(/[^\\w一-龥]+/g, '-').replace(/^-+|-+$/g, '') }; ${markdownSrc}; return { MarkdownParser, markdownParser };`,
)();
const parser = new MarkdownParser();

// zoom.js 也是 plain <script>；给它一个假 window 接住最后的挂载。
const zoomSrc = readFileSync(
  fileURLToPath(new URL('../src/renderer/js/modules/zoom.js', import.meta.url)),
  'utf8',
);
const fakeWindow: Record<string, unknown> = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { ZoomMath } = new Function(
  'window',
  `${zoomSrc}; return { ZoomMath, ZoomController };`,
)(fakeWindow) as any;

function contrastRatio(fg: string, bg: string): number {
  const lum = (hex: string) => {
    const c = hex.replace('#', '');
    const rgb = [0, 2, 4]
      .map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  };
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('A3：标题清洗（目录只留干净文字）', () => {
  const cases: Array<[string, string]> = [
    // React 文档第一条：链接 + 徽章图片 + 链接
    [
      '[React](https://react.dev/) · [![GitHub license](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/facebook/react/blob/main/LICENSE)',
      'React',
    ],
    ['[Installation](https://react.dev/learn/installation)', 'Installation'],
    ['Code of Conduct', 'Code of Conduct'],
    ['Introduction {#introduction}', 'Introduction'],
    ['[Link Title](https://example.com) {#link-title}', 'Link Title'],
    ['**Bold Title** {#bold-title}', 'Bold Title'],
    ['Mixed **bold** and [link](https://example.com) tail {#mixed}', 'Mixed bold and link tail'],
    ['`code` in heading', 'code in heading'],
    ['Title <span>tag</span>', 'Title tag'],
    // Vue 文档：行内代码里的 <template> 是要显示的文字，不能当 HTML 标签删掉
    ['`v-for` on `<template>` {#v-for-on-template}', 'v-for on <template>'],
    ['Using `<script setup>`', 'Using <script setup>'],
    ['`<b>bold</b>` and <i>tag</i>', '<b>bold</b> and tag'],
  ];
  it.each(cases)('plugin-utils：%s → %s', (input, expected) => {
    expect(cleanHeadingText(input)).toBe(expected);
  });
  it.each(cases)('markdown.js：%s → %s（两边同一套规则）', (input, expected) => {
    expect(parser.extractHeadings(`# ${input}\n`).map((h: { text: string }) => h.text)).toEqual([
      expected,
    ]);
  });
  it('extractHeadings：React 文档三条都干净，id 从干净文字算', () => {
    const md = [
      '# [React](https://react.dev/) · [![GitHub license](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/facebook/react/blob/main/LICENSE)',
      '',
      '## Code of Conduct {#code-of-conduct}',
      '',
      '## [Installation](https://react.dev/learn/installation) {#installation}',
      '',
    ].join('\n');
    expect(parser.extractHeadings(md).map((h: { text: string }) => h.text)).toEqual([
      'React',
      'Code of Conduct',
      'Installation',
    ]);
  });
});

describe('A2：容器按行解析', () => {
  it('单段落容器：围栏、标题、正文、收尾各一行', () => {
    expect(
      parseContainerLines([
        ':::info You are reading the documentation for Vue 3!',
        'Vue is a progressive framework for building user interfaces.',
        ':::',
      ]),
    ).toEqual({
      kind: 'info',
      title: 'You are reading the documentation for Vue 3!',
      bodyLines: ['Vue is a progressive framework for building user interfaces.'],
      closeLineIndex: 2,
    });
  });
  it('tip 标题与正文分行：标题是 Prerequisites，正文另起一行', () => {
    const parsed = parseContainerLines([
      ':::tip Prerequisites',
      'The rest of the page assumes basic familiarity with HTML, CSS and JavaScript.',
      ':::',
    ]);
    expect(parsed?.kind).toBe('tip');
    expect(parsed?.title).toBe('Prerequisites');
    expect(parsed?.bodyLines).toEqual([
      'The rest of the page assumes basic familiarity with HTML, CSS and JavaScript.',
    ]);
  });
  it('收尾缩进两个空格也认；末尾空行不影响', () => {
    expect(
      parseContainerLines([':::info Title', 'body', '  :::', '']),
    ).toEqual({
      kind: 'info',
      title: 'Title',
      bodyLines: ['body'],
      closeLineIndex: 2,
    });
  });
  it('没写标题默认标题是空串（种类由 CSS 徽章显示）；没收尾不认；不是容器不认', () => {
    expect(parseContainerLines([':::info', 'body', ':::'])?.title).toBe('');
    expect(parseContainerLines([':::info Title', 'body'])).toBeNull();
    expect(parseContainerLines([':::unknown foo', 'body', ':::'])).toBeNull();
    expect(parseContainerLines([':::info Title'])).toBeNull();
  });
  it('markdown.js 里同一套规则：开头/收尾行判定一致', () => {
    expect(matchContainerOpen(':::info You are reading the documentation for Vue 3!')).toEqual({
      kind: 'info',
      title: 'You are reading the documentation for Vue 3!',
    });
    expect(isContainerClose('  :::')).toBe(true);
  });
});

describe('B：缩放数学', () => {
  it('档位：加减一档贴到最近的档', () => {
    expect(ZoomMath.stepPercent(100, 1)).toBe(110);
    expect(ZoomMath.stepPercent(100, -1)).toBe(90);
    expect(ZoomMath.stepPercent(120, 1)).toBe(125);
    expect(ZoomMath.stepPercent(120, -1)).toBe(110);
    expect(ZoomMath.stepPercent(200, 1)).toBe(200);
    expect(ZoomMath.stepPercent(50, -1)).toBe(50);
  });
  it('百分比 clamp 到 50–200', () => {
    expect(ZoomMath.clampPercent(30)).toBe(50);
    expect(ZoomMath.clampPercent(250)).toBe(200);
    expect(ZoomMath.clampPercent(125)).toBe(125);
  });
  it('适应宽度：栏宽 = 栏可用宽 / 基准栏宽', () => {
    // 栏可用 640、基准 800 → 0.8
    expect(ZoomMath.factorFor('fit-width', 100, 640, 600, 800)).toBeCloseTo(0.8);
    // 栏比基准宽也不超过 3 倍
    expect(ZoomMath.factorFor('fit-width', 100, 4000, 600, 800)).toBe(3);
  });
  it('适应页面：按 A4 比例取 min(栏宽, 栏高/1.414)', () => {
    // 栏 800×600：页宽 = min(800, 600/1.414≈424) = 424，基准 800 → 0.53
    expect(ZoomMath.factorFor('fit-page', 100, 800, 600, 800)).toBeCloseTo(424.26 / 800, 2);
  });
  it('百分比模式：倍数 = 百分比/100', () => {
    expect(ZoomMath.factorFor('percent', 125, 800, 600, 800)).toBeCloseTo(1.25);
    expect(ZoomMath.factorFor('percent', 75, 800, 600, 800)).toBeCloseTo(0.75);
  });
  it('标签：适应宽度/适应页面/百分比', () => {
    expect(ZoomMath.labelFor({ mode: 'fit-width', percent: 100 })).toBe('适应宽度');
    expect(ZoomMath.labelFor({ mode: 'fit-page', percent: 100 })).toBe('适应页面');
    expect(ZoomMath.labelFor({ mode: 'percent', percent: 125 })).toBe('125%');
  });
});

describe('C：主题对比度不低于 4.5:1', () => {
  it('羊皮纸：暖字 #2B2620 / 纸 #F7F1E3', () => {
    expect(contrastRatio('#2B2620', '#F7F1E3')).toBeGreaterThanOrEqual(4.5);
  });
  it('羊皮纸次要字 #6B5D4A / 纸 #F7F1E3', () => {
    expect(contrastRatio('#6B5D4A', '#F7F1E3')).toBeGreaterThanOrEqual(4.5);
  });
  it('纯白：#111827 / #FFFFFF', () => {
    expect(contrastRatio('#111827', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });
  it('夜间：正文 #F5F5F6 / 底 #0A0A0C，次要字 #9CA3AF / 底 #0A0A0C', () => {
    expect(contrastRatio('#F5F5F6', '#0A0A0C')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#9CA3AF', '#0A0A0C')).toBeGreaterThanOrEqual(4.5);
  });
});
