// VitePress 提示块容器 :::info / :::tip / :::warning / :::danger / :::details
// Vue 等文档里大量用，之前整行围栏源码直接露在正文里。
// 只做装饰：藏起围栏字，标题顶在盒子最上，中间按提示块样式显示，不改文档。
// 标题在开头行同一行（:::info You are reading...），没写标题时用默认标题。
// 注意：:::details 在 VitePress 里是可折叠的，这里先按静态提示块显示（不折叠）。
//
// 关键：真文档里围栏、标题、正文、收尾都在同一个段落里（行与行之间没有空行），
// 段落的 textContent 是整段拼起来的（行间换行丢了），对整段用 ^...$ 匹配永远失败——
// 这就是之前 :::info 原样印出来的原因。所以这里按“行”匹配：
// 一个段落按 hardBreak 切行，首行是 :::kind 标题行、末行是 ::: 才算容器。
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { matchContainerOpen, isContainerClose, parseContainerLines } from './plugin-utils.js';
const key = new PluginKey('mdVitePressContainers');
// 开头行里围栏标记的长度（":::info " 这截），用来只藏标记、留标题
const MARKER_RE = /^(\s*::: *(?:info|tip|warning|danger|details)[ \t]*)/i;
// 把一个文本块的 inline 子节点按行切开：hardBreak 分行，其余子节点按顺序拼进当前行。
// 注意节点类型名是 'hardbreak'（Milkdown preset-commonmark 的 hardbreakSchema），
// 不是 ProseMirror 基础 schema 的 'hard_break'；写错名字切行永远不发生，容器装饰全丢。
function splitBlockLines(node, blockPos) {
    const lines = [];
    let cur = { text: '', from: blockPos + 1, to: blockPos + 1, breakAfter: null };
    let offset = 0;
    node.forEach((child) => {
        const childPos = blockPos + 1 + offset;
        if (child.type.name === 'hardbreak' || child.type.name === 'hard_break') {
            cur.breakAfter = childPos;
            lines.push(cur);
            cur = { text: '', from: childPos + 1, to: childPos + 1, breakAfter: null };
            offset += child.nodeSize;
            return;
        }
        const text = child.isText ? child.text || '' : child.textContent || '';
        if (text) {
            if (cur.text === '')
                cur.from = childPos;
            cur.text += text;
            cur.to = childPos + child.nodeSize;
        }
        offset += child.nodeSize;
    });
    lines.push(cur);
    return lines;
}
// 藏起一行里的某段文字（围栏标记、收尾 :::）
function hideRange(decos, from, to) {
    if (to > from) {
        decos.push(Decoration.inline(from, to, { class: 'md-container-fence-hidden' }));
    }
}
// 藏起一个换行（标题行与正文之间、末行正文与收尾之间的 hardBreak）
function hideBreak(decos, pos) {
    if (pos == null)
        return;
    decos.push(Decoration.inline(pos, pos + 1, { class: 'md-container-break-hidden' }));
}
// 标题 widget（没写标题时用默认标题，顶在盒子最上）
function titleWidget(decos, pos, kind, title, alone) {
    decos.push(Decoration.widget(pos, () => {
        const el = document.createElement('span');
        el.className = `md-container-title md-container-${kind}${alone ? ' md-container-title-alone' : ''}`;
        el.setAttribute('contenteditable', 'false');
        el.textContent = title;
        return el;
    }, { side: -1, ignoreSelection: true, key: `md-container-title:${kind}:${pos}` }));
}
// 开头行处理：返回 { explicitTitle }。explicitTitle 为真表示标题是文档里写的，
// 标题文字留在原位、按块级标题样式显示；否则整行藏起、用默认标题 widget。
function decorateOpenLine(decos, block, lines, open, boxIsAlone) {
    const line = lines[0];
    const m = line.text.match(MARKER_RE);
    const markerLen = m ? m[1].length : 0;
    const rest = line.text.slice(markerLen).trim();
    if (!rest) {
        // 没写标题：整行藏起，默认标题 widget 顶上
        hideRange(decos, line.from, line.to);
        titleWidget(decos, block.pos + 1, open.kind, open.title, boxIsAlone);
        return { explicitTitle: false };
    }
    // 写了标题：只藏 ":::info " 标记，标题文字按块级标题显示
    hideRange(decos, line.from, line.from + markerLen);
    decos.push(Decoration.inline(line.from + markerLen, line.to, { class: 'md-container-title-inline' }));
    return { explicitTitle: true };
}
// 单段落容器：围栏、标题、正文、收尾全在一个文本块里（Vue 文档最常见）
function decorateSingleBlock(decos, block, lines, parsed) {
    const open = matchContainerOpen(lines[0].text);
    const closeIdx = parsed.closeLineIndex;
    const alone = parsed.bodyLines.length === 0;
    decorateOpenLine(decos, block, lines, open, alone);
    // 标题行与正文之间的换行藏起（标题已按块级显示，换行再留一个空行就太松了）
    if (!alone)
        hideBreak(decos, lines[0].breakAfter);
    // 收尾行：藏起 ::: 字和它前面的换行
    const closeLine = lines[closeIdx];
    hideRange(decos, closeLine.from, closeLine.to);
    if (closeIdx > 0)
        hideBreak(decos, lines[closeIdx - 1].breakAfter);
    // 整块就是一个盒子
    decos.push(Decoration.node(block.pos, block.pos + block.node.nodeSize, {
        class: `md-container md-container-${open.kind} md-container-single`,
    }));
}
// 多段落容器：开头块、正文块、收尾块是分开的段落（段落之间有空行）
function decorateMultiBlock(decos, blocks, i, closeIdx, open, openLines, closeLines, enclosingList) {
    const openBlock = blocks[i];
    const closeBlock = blocks[closeIdx];
    const middleCount = closeIdx - i - 1;
    const openHasBody = openLines.length > 1;
    // 开头块：标题处理；有标题文字时开头块就是盒顶，否则用 fence + widget
    const openResult = decorateOpenLine(decos, openBlock, openLines, open, false);
    if (openResult.explicitTitle) {
        // 开头块是盒子的顶：顶边 + 圆角；没有中间块时它同时也是盒底
        const cls = `md-container md-container-${open.kind} md-container-first` +
            (middleCount === 0 && !openHasBody ? ' md-container-last' : '');
        decos.push(Decoration.node(openBlock.pos, openBlock.pos + openBlock.node.nodeSize, { class: cls }));
    }
    else if (openHasBody) {
        // 开头 :::info 后面没空行就直接跟正文（:::info\n第一段）：正文和围栏在同一块里，
        // 这块要当盒子的顶，否则第一段会露在盒子外面、贴着左边
        decos.push(Decoration.node(openBlock.pos, openBlock.pos + openBlock.node.nodeSize, {
            class: `md-container md-container-${open.kind} md-container-first`,
        }));
    }
    else {
        decos.push(Decoration.node(openBlock.pos, openBlock.pos + openBlock.node.nodeSize, {
            class: 'md-container-fence',
        }));
    }
    // 开头块里标题行之后的正文行：标题与正文之间的换行藏起
    if (openLines.length > 1)
        hideBreak(decos, openLines[0].breakAfter);
    // 中间块：每块一块盒子样式，末块收底边。
    // 列表是个例外：列表项里的每个段落各起一个盒子会碎成多个蓝边小框，
    // 所以整个列表只装饰一次（包住它的最外层列表节点），列表项只是盒子里的普通内容。
    const decoratedLists = new Set();
    for (let k = i + 1; k < closeIdx; k++) {
        const list = enclosingList(blocks[k].pos);
        if (list) {
            if (decoratedLists.has(list.pos))
                continue;
            decoratedLists.add(list.pos);
            // 列表里含最后一个中间块时，它就是盒底
            const lastBlock = blocks[closeIdx - 1];
            const isLast = list.pos <= lastBlock.pos &&
                lastBlock.pos < list.pos + list.node.nodeSize;
            const cls = `md-container md-container-${open.kind}` + (isLast ? ' md-container-last' : '');
            decos.push(Decoration.node(list.pos, list.pos + list.node.nodeSize, { class: cls }));
            continue;
        }
        const last = k === closeIdx - 1;
        const cls = `md-container md-container-${open.kind}` + (last ? ' md-container-last' : '');
        decos.push(Decoration.node(blocks[k].pos, blocks[k].pos + blocks[k].node.nodeSize, { class: cls }));
    }
    // 收尾块：整块就是 ::: 时整块藏起；否则只藏末行（前面几行是正文，是盒底）
    if (closeLines.length === 1 && isContainerClose(closeLines[0].text)) {
        hideRange(decos, closeLines[0].from, closeLines[0].to);
        decos.push(Decoration.node(closeBlock.pos, closeBlock.pos + closeBlock.node.nodeSize, {
            class: 'md-container-fence',
        }));
    }
    else {
        const lastLine = closeLines[closeLines.length - 1];
        hideRange(decos, lastLine.from, lastLine.to);
        hideBreak(decos, closeLines[closeLines.length - 2].breakAfter);
        // 收尾 ::: 紧跟在列表最后一项后面（中间没空行）时，收尾块就是列表项里的段落。
        // 列表整体已经装饰过，这里再给段落加盒子，列表项里会多出一截断开的左边线。
        const closeInDecoratedList = decoratedLists.size > 0 && !!enclosingList(closeBlock.pos) &&
            decoratedLists.has(enclosingList(closeBlock.pos).pos);
        if (!closeInDecoratedList) {
            decos.push(Decoration.node(closeBlock.pos, closeBlock.pos + closeBlock.node.nodeSize, {
                class: `md-container md-container-${open.kind} md-container-last`,
            }));
        }
    }
}
function buildDecorations(doc) {
    const decos = [];
    const blocks = [];
    const lists = [];
    doc.descendants((node, pos) => {
        if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
            lists.push({ node, pos });
        }
        if (node.isTextblock)
            blocks.push({ node, pos });
        return true;
    });
    // 找到包住某个位置的最外层列表（没有返回 null）。descendants 按文档顺序走，
    // 父列表一定先于子列表出现，所以第一个包住该位置的就是最外层。
    const enclosingList = (pos) => {
        for (const l of lists) {
            if (l.pos <= pos && pos < l.pos + l.node.nodeSize)
                return l;
        }
        return null;
    };
    let i = 0;
    while (i < blocks.length) {
        const lines = splitBlockLines(blocks[i].node, blocks[i].pos);
        const open = matchContainerOpen(lines[0].text);
        if (!open) {
            i++;
            continue;
        }
        // 先看本块内有没有收尾（单段落容器最常见）
        const parsed = parseContainerLines(lines.map((l) => l.text));
        if (parsed) {
            decorateSingleBlock(decos, blocks[i], lines, parsed);
            i++;
            continue;
        }
        // 多段落容器：往后找收尾块；遇到下一个开头说明前一个没收尾，当原文
        let closeIdx = -1;
        let closeLines = null;
        for (let j = i + 1; j < blocks.length; j++) {
            const bl = splitBlockLines(blocks[j].node, blocks[j].pos);
            if (matchContainerOpen(bl[0].text))
                break;
            if (bl.length === 1 && isContainerClose(bl[0].text)) {
                closeIdx = j;
                closeLines = bl;
                break;
            }
            if (isContainerClose(bl[bl.length - 1].text)) {
                closeIdx = j;
                closeLines = bl;
                break;
            }
        }
        if (closeIdx < 0) {
            i++;
            continue;
        }
        decorateMultiBlock(decos, blocks, i, closeIdx, open, lines, closeLines, enclosingList);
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
// 导出给单测用（浏览器里走 esbuild bundle，不影响）
export { buildDecorations };
//# sourceMappingURL=vitepress-containers.js.map