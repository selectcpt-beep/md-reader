// VitePress 提示块容器 :::info / :::tip / :::warning / :::danger / :::details
// Vue 等文档里大量用，之前整行围栏源码直接露在正文里。
// 只做装饰：藏起开头的 :::info 和收尾的 :::，中间按提示块样式显示，不改文档。
// 标题在开头行同一行（:::info You are reading...），没写标题时用默认标题。
// 注意：:::details 在 VitePress 里是可折叠的，这里先按静态提示块显示（不折叠）。
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { matchContainerOpen, isContainerClose } from './plugin-utils.js';

const key = new PluginKey('mdVitePressContainers');

function matchOpen(node) {
  return matchContainerOpen(node.textContent || '');
}

function isClose(node) {
  return isContainerClose(node.textContent || '');
}

// 藏起一整行围栏文字（开头/收尾行）：行内装饰把字压成 0 号，段落再由
// md-container-fence 把上下边距清掉，整行就不占地方
function hideFenceText(decos, block) {
  const from = block.pos + 1;
  const to = block.pos + block.node.nodeSize - 1;
  if (to > from) {
    decos.push(
      Decoration.inline(from, to, { class: 'md-container-fence-hidden' })
    );
  }
  decos.push(
    Decoration.node(block.pos, block.pos + block.node.nodeSize, {
      class: 'md-container-fence',
    })
  );
}

function buildDecorations(doc) {
  const decos = [];
  const blocks = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) blocks.push({ node, pos });
    return true;
  });

  let i = 0;
  while (i < blocks.length) {
    const open = matchOpen(blocks[i].node);
    if (!open) {
      i++;
      continue;
    }
    // 找收尾：遇到下一个开头说明前一个没收尾，当原文，不处理
    let closeIdx = -1;
    let j = i + 1;
    while (j < blocks.length) {
      if (isClose(blocks[j].node)) {
        closeIdx = j;
        break;
      }
      if (matchOpen(blocks[j].node)) break;
      j++;
    }
    if (closeIdx < 0) {
      i++;
      continue;
    }

    const middles = blocks.slice(i + 1, closeIdx);

    // 开头行：藏起围栏字，标题 widget 顶在盒子最上
    hideFenceText(decos, blocks[i]);
    decos.push(
      Decoration.widget(
        blocks[i].pos + 1,
        () => {
          const el = document.createElement('span');
          el.className = `md-container-title md-container-${open.kind}${middles.length === 0 ? ' md-container-title-alone' : ''}`;
          el.setAttribute('contenteditable', 'false');
          el.textContent = open.title;
          return el;
        },
        {
          side: -1,
          ignoreSelection: true,
          key: `md-container-title:${open.kind}:${blocks[i].pos}`,
        }
      )
    );

    // 中间行：每行一块盒子样式，首行加顶距、末行收底边，拼成一个整盒
    middles.forEach((block, idx) => {
      const first = idx === 0;
      const last = idx === middles.length - 1;
      const cls = `md-container md-container-${open.kind}` +
        (first ? ' md-container-first' : '') +
        (last ? ' md-container-last' : '');
      decos.push(
        Decoration.node(block.pos, block.pos + block.node.nodeSize, { class: cls })
      );
    });

    // 收尾行：藏起
    hideFenceText(decos, blocks[closeIdx]);
    i = closeIdx + 1;
  }

  return DecorationSet.create(doc, decos);
}

export const vitePressContainersPlugin = $prose(() => {
  return new Plugin({
    key,
    props: {
      decorations(state) {
        return buildDecorations(state.doc);
      },
    },
  });
});
