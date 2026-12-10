// GitHub 提示块 > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]
// 常见两种结构：1) 第一段只有 [!NOTE]；2) 第一段是 [!NOTE] + hardbreak + 正文。
// 只做装饰：给 blockquote 加样式，藏起 [!NOTE] 前缀，不改文档。
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
const key = new PluginKey('mdGithubAlerts');
const ALERT_PREFIX = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*/i;
const TITLES = {
    NOTE: 'Note',
    TIP: 'Tip',
    IMPORTANT: 'Important',
    WARNING: 'Warning',
    CAUTION: 'Caution',
};
function firstTextblock(blockquote) {
    let first = null;
    blockquote.forEach((child, _offset, index) => {
        if (index === 0)
            first = child;
    });
    if (!first)
        return null;
    // blockquote > paragraph
    if (first.isTextblock)
        return { node: first, offsetInBq: 0 };
    return null;
}
function alertFromBlockquote(node) {
    if (node.type.name !== 'blockquote')
        return null;
    const first = firstTextblock(node);
    if (!first)
        return null;
    const text = first.node.textContent || '';
    const m = text.match(ALERT_PREFIX);
    if (!m)
        return null;
    const kind = m[1].toUpperCase();
    return {
        kind,
        title: TITLES[kind] || kind,
        prefixLen: m[0].length,
        firstNode: first.node,
        firstOffsetInBq: first.offsetInBq,
    };
}
function buildDecorations(doc) {
    const decos = [];
    doc.descendants((node, pos) => {
        if (node.type.name !== 'blockquote')
            return true;
        const alert = alertFromBlockquote(node);
        if (!alert)
            return false;
        decos.push(Decoration.node(pos, pos + node.nodeSize, {
            class: `md-alert md-alert-${alert.kind.toLowerCase()}`,
            'data-alert': alert.kind.toLowerCase(),
        }));
        // 第一段起点
        let firstPos = -1;
        node.forEach((child, offset, index) => {
            if (index === 0)
                firstPos = pos + 1 + offset;
        });
        if (firstPos < 0)
            return false;
        // 藏起开头的 [!NOTE] 字符（含其后空格）
        const hideFrom = firstPos + 1;
        const hideTo = hideFrom + alert.prefixLen;
        if (hideTo > hideFrom) {
            decos.push(Decoration.inline(hideFrom, Math.min(hideTo, firstPos + alert.firstNode.nodeSize - 1), {
                class: 'md-alert-prefix-hidden',
            }));
        }
        decos.push(Decoration.widget(hideFrom, () => {
            const el = document.createElement('span');
            el.className = 'md-alert-title';
            el.setAttribute('contenteditable', 'false');
            el.textContent = alert.title;
            return el;
        }, {
            side: -1,
            ignoreSelection: true,
            key: `md-alert-title:${alert.kind}:${pos}`,
        }));
        return false;
    });
    return DecorationSet.create(doc, decos);
}
export const githubAlertsPlugin = $prose(() => {
    return new Plugin({
        key,
        props: {
            decorations(state) {
                return buildDecorations(state.doc);
            },
        },
    });
});
//# sourceMappingURL=github-alerts.js.map