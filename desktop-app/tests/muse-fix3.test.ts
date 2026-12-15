// muse-fix3 修的几项里能离线单测的部分：
// - 容器列表：多段落容器里的列表整体只装饰一次，不再每个列表项各起一个蓝边小框
// - 默认标题空串：种类由 CSS 徽章显示（防 “INFO Info” 重复）
// - 模糊/饱和恢复预览稿数：:root 与 .theme-dark 都是 36/40/110%
// - 写死浅色只在夜间生效：侧栏/相关文件栏/占位文字的日间回落
// - 相对图片解析：resolveAssetKey / resolveImageSrc / 破图占位（file-manager 真代码）
// 其余（默认可编辑、双击落点、125% 出界、浏览器实测）靠构建 + 无头浏览器复现，见修改记录。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';
import { Schema } from 'prosemirror-model';
import { buildDecorations } from '../src/renderer/js/editor/vitepress-containers.js';
import { matchContainerOpen } from '../src/renderer/js/editor/plugin-utils.js';

const readSrc = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

// ---------- 容器列表：整个列表只装饰一次 ----------

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
    text: { group: 'inline' },
    bullet_list: {
      group: 'block',
      content: 'list_item+',
      parseDOM: [{ tag: 'ul' }],
      toDOM: () => ['ul', 0],
    },
    list_item: {
      content: 'paragraph block*',
      parseDOM: [{ tag: 'li' }],
      toDOM: () => ['li', 0],
    },
  },
});

const p = (text: string) => schema.nodes.paragraph.create(null, schema.text(text));

describe('多段落容器里的列表', () => {
  // :::tip / 第一点 / 列表（要点 A、要点 B）/ :::
  const doc = schema.nodes.doc.create(null, [
    p(':::tip'),
    p('第一点'),
    schema.nodes.bullet_list.create(null, [
      schema.nodes.list_item.create(null, p('要点 A')),
      schema.nodes.list_item.create(null, p('要点 B')),
    ]),
    p(':::'),
  ]);

  it('列表整体只装饰一次，列表项段落不再各起一个盒子', () => {
    const set = buildDecorations(doc);
    const all = set.find();
    // Decoration.node(from, to, attrs) 的 class 存在 type.attrs 上，不是 spec 上
    const clsOf = (d: any) =>
      d.type && d.type.attrs && typeof d.type.attrs.class === 'string' ? d.type.attrs.class : '';
    const nodeDecos = all.filter((d) => clsOf(d).includes('md-container'));

    // 列表节点的位置和长度
    let listPos = -1;
    let listSize = 0;
    const itemParas: Array<{ from: number; to: number }> = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'bullet_list') {
        listPos = pos;
        listSize = node.nodeSize;
      }
      if (node.type.name === 'paragraph' && pos > listPos && listPos >= 0 && pos < listPos + listSize) {
        itemParas.push({ from: pos, to: pos + node.nodeSize });
      }
      return true;
    });
    expect(listPos).toBeGreaterThanOrEqual(0);
    expect(itemParas).toHaveLength(2);

    // 有且仅有一个盒子装饰盖住整个列表（带 md-container-tip，是盒底）
    const listDecos = nodeDecos.filter((d) => d.from === listPos && d.to === listPos + listSize);
    expect(listDecos).toHaveLength(1);
    expect(clsOf(listDecos[0])).toContain('md-container-tip');
    expect(clsOf(listDecos[0])).toContain('md-container-last');

    // 列表项里的两个段落都没有单独的盒子装饰
    for (const para of itemParas) {
      const own = nodeDecos.filter((d) => d.from === para.from && d.to === para.to);
      expect(own).toHaveLength(0);
    }
  });
});

describe('默认标题空串（种类由 CSS 徽章显示）', () => {
  it('没写标题时标题是空串，不和徽章重复', () => {
    expect(matchContainerOpen(':::info')?.title).toBe('');
    expect(matchContainerOpen(':::tip')?.title).toBe('');
    expect(matchContainerOpen(':::warning')?.title).toBe('');
    expect(matchContainerOpen(':::danger')?.title).toBe('');
    expect(matchContainerOpen(':::details')?.title).toBe('');
    expect(matchContainerOpen(':::tip 注意事项')?.title).toBe('注意事项');
  });

  it('main.css 里五种徽章都在', () => {
    const css = readSrc('../src/renderer/css/main.css');
    for (const kind of ['INFO', 'TIP', 'WARNING', 'DANGER', 'DETAILS']) {
      expect(css).toContain(`content: '${kind}'`);
    }
  });
});

// ---------- 模糊/饱和恢复预览稿数 ----------

describe('夜间模糊/饱和恢复预览稿数', () => {
  it(':root 与 .theme-dark 都是 36/40/110%，不是 Figma 的 24/32/140%', () => {
    const html = readSrc('../src/renderer/index.html');
    const blurs = [...html.matchAll(/--glass-blur: (\d+)px;/g)].map((m) => m[1]);
    const strongs = [...html.matchAll(/--glass-blur-strong: (\d+)px;/g)].map((m) => m[1]);
    const sats = [...html.matchAll(/--glass-saturate: (\d+)%;/g)].map((m) => m[1]);
    expect(blurs).toEqual(['36', '36']);
    expect(strongs).toEqual(['40', '40']);
    expect(sats).toEqual(['110', '110']);
  });
});

// ---------- 写死浅色只在夜间生效 ----------

describe('写死浅色只在夜间生效', () => {
  it('侧栏当前标签白字、按钮浅色、相关文件栏浅色都只在 body.theme-dark 下', () => {
    const css = readSrc('../src/renderer/css/main.css');
    // 这几条写死浅色的规则必须带 body.theme-dark 前缀，不能裸着
    expect(css).toContain('body.theme-dark .sidebar .tab-btn.active');
    expect(css).toContain('body.theme-dark .sidebar .btn-primary');
    expect(css).toContain('body.theme-dark .meta-panel .related-list a');
    expect(css).toContain('body.theme-dark .meta-panel .meta-section h4');
    // 裸的（不限主题）写死浅色版本不应该存在
    expect(css).not.toMatch(/^\.sidebar \.tab-btn\.active \{\n  color: #ffffff;/m);
    expect(css).not.toMatch(/^\.meta-panel \.related-list a \{\n  color: #ddd9d3/m);
    expect(css).not.toMatch(/^\.meta-panel \.meta-section h4 \{\n  color: #aaa59e;/m);
  });

  it('占位文字和最近分组标签走变量（日间也能看清）', () => {
    const css = readSrc('../src/renderer/css/main.css');
    expect(css).toContain('.toolbar .search-input::placeholder {\n  color: var(--glass-text-muted);');
    expect(css).toContain('color: var(--glass-text-muted);\n  font-size: 12px;');
  });
});

// ---------- 相对图片解析（file-manager 真代码） ----------
// file-manager.ts 是 plain <script> 加载的普通脚本（不能 import），
// 这里用 esbuild 把 TS 转成 JS 再求值，测的是真实代码里的 FileManager。
const fmSrc = readSrc('../src/renderer/js/modules/file-manager.ts');
const { code: fmJs } = transformSync(fmSrc, { loader: 'ts' });
const { fileManager } = new Function(
  `const window = {}; const document = { body: { classList: { add(){}, remove(){} } } }; const toast = { info(){}, warn(){}, error(){} }; const localStorage = { getItem(){ return null; }, setItem(){}, removeItem(){} }; ${fmJs}; return { fileManager };`,
)() as any;

describe('相对图片解析', () => {
  it('resolveAssetKey：相对路径按 md 所在目录算，/ 开头按文件夹根算', () => {
    const fm = fileManager as any;
    expect(fm.resolveAssetKey('myfolder/docs', 'images/a.png')).toBe('myfolder/docs/images/a.png');
    expect(fm.resolveAssetKey('myfolder/docs', '../images/a.png')).toBe('myfolder/images/a.png');
    expect(fm.resolveAssetKey('myfolder/docs', './images/a.png')).toBe('myfolder/docs/images/a.png');
    expect(fm.resolveAssetKey('myfolder/docs', '/images/a.png')).toBe('myfolder/images/a.png');
    expect(fm.resolveAssetKey('myfolder/docs', '../../shared/b.png')).toBe('shared/b.png');
  });

  it('resolveImageSrc：blob 表里有就返回地址，没有返回 null；外链不解析', () => {
    const fm = fileManager as any;
    fm.currentFile = { name: 'guide.md', path: 'myfolder/docs/guide.md', size: 10, readProgress: 0 };
    fm.assetBlobs.set('myfolder/images/a.png', 'blob:fake-a');
    expect(fm.resolveImageSrc('../images/a.png')).toBe('blob:fake-a');
    expect(fm.resolveImageSrc('images/a.png')).toBeNull();
    expect(fm.resolveImageSrc('https://example.com/a.png')).toBeNull();
    expect(fm.resolveImageSrc('data:image/png;base64,xxx')).toBeNull();
    expect(fm.resolveImageSrc('/images/a.png')).toBe('blob:fake-a');
  });

  it('registerFolderAssets：文件夹里的图片收进 blob 表，md 不收', () => {
    const fm = fileManager as any;
    fm.assetBlobs.clear();
    const img = Object.assign(new Blob(['x'], { type: 'image/png' }), {
      name: 'a.png',
      webkitRelativePath: 'myfolder/images/a.png',
    });
    const md = Object.assign(new Blob(['# hi'], { type: 'text/markdown' }), {
      name: 'guide.md',
      webkitRelativePath: 'myfolder/docs/guide.md',
    });
    fm.registerFolderAssets([img, md]);
    expect(fm.assetBlobs.has('myfolder/images/a.png')).toBe(true);
    expect(fm.assetBlobs.has('myfolder/docs/guide.md')).toBe(false);
    expect(fm.assetBlobs.get('myfolder/images/a.png')).toMatch(/^blob:/);
  });

  it('brokenImagePlaceholder：返回内联 SVG 小占位，带“图片无法加载”和文件名', () => {
    const fm = fileManager as any;
    const uri = fm.brokenImagePlaceholder('logo.png');
    expect(uri.startsWith('data:image/svg+xml')).toBe(true);
    const svg = decodeURIComponent(uri.split(',')[1]);
    expect(svg).toContain('图片无法加载');
    expect(svg).toContain('logo.png');
  });

  it('CSP 允许 blob: 图片（文件夹相对图片靠 blob 地址显示，缺了会被 CSP 拦掉）', () => {
    const html = readSrc('../src/renderer/index.html');
    const m = html.match(/img-src ([^;]+);/);
    expect(m).not.toBeNull();
    expect(m![1]).toContain('blob:');
  });

  it('handleImageError：能解析的先按 blob 表重试，解析不到换小占位', () => {
    const fm = fileManager as any;
    fm.currentFile = { name: 'guide.md', path: 'myfolder/docs/guide.md', size: 10, readProgress: 0 };
    fm.assetBlobs.set('myfolder/images/a.png', 'blob:fake-a');
    const added: string[] = [];
    const mkImg = (src: string) => ({
      dataset: {} as Record<string, string>,
      _src: src,
      get src() {
        return this._src;
      },
      set src(v: string) {
        this._src = v;
      },
      alt: '',
      title: '',
      classList: { add: (c: string) => added.push(c) },
      getAttribute: (k: string) => (k === 'src' ? src : null),
    });
    const okImg = mkImg('../images/a.png');
    fm.handleImageError(okImg);
    expect(okImg.src).toBe('blob:fake-a');
    expect(okImg.dataset.brokenDone).toBeUndefined();

    const badImg = mkImg('nope.png');
    fm.handleImageError(badImg);
    expect(badImg.src.startsWith('data:image/svg+xml')).toBe(true);
    expect(badImg.dataset.brokenDone).toBe('1');
    expect(added).toContain('img-broken');
    expect(badImg.alt).toBe('nope.png');
  });
});
