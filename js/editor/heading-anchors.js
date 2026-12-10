// Pandoc / 部分静态站用的标题锚点写法：## Title {#custom-id}
// GFM / Milkdown 不认，会把 {#custom-id} 原样露在标题里。
// 这里只藏起后缀，不改文档；保存写回仍带 {#id}。
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
const key = new PluginKey('mdHeadingAnchors');
const ANCHOR_RE = /\s*\{#[^}]+\}\s*$/;
function buildDecorations(doc) {
    const decos = [];
    doc.descendants((node, pos) => {
        if (!/^heading/.test(node.type.name) && node.type.name !== 'heading')
            return true;
        // Milkdown heading 节点名是 heading
        if (node.type.name !== 'heading')
            return true;
        if (!node.isTextblock)
            return false;
        let textOffset = 0;
        let matched = false;
        node.forEach((child) => {
            if (matched)
                return;
            if (!child.isText) {
                textOffset += child.nodeSize;
                return;
            }
            const text = child.text || '';
            const m = text.match(ANCHOR_RE);
            if (!m) {
                textOffset += child.nodeSize;
                return;
            }
            const startInText = text.length - m[0].length;
            const from = pos + 1 + textOffset + startInText;
            const to = pos + 1 + textOffset + text.length;
            if (to > from) {
                decos.push(Decoration.inline(from, to, { class: 'md-heading-anchor-hidden' }));
                matched = true;
            }
            textOffset += child.nodeSize;
        });
        return false;
    });
    return DecorationSet.create(doc, decos);
}
export const headingAnchorsPlugin = $prose(() => {
    return new Plugin({
        key,
        props: {
            decorations(state) {
                return buildDecorations(state.doc);
            },
        },
    });
});
//# sourceMappingURL=heading-anchors.js.map