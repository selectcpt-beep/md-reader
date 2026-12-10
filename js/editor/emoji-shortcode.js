// GitHub 风格 emoji 短码 :+1: / :smile: 等，显示成表情，不再原样印出。
// 只做装饰：藏起短码文字，在原位放一个表情挂件，不改文档。
// 行内代码和代码块里的短码不处理（那是代码原样，不是表情）。
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { findShortcodes } from './plugin-utils.js';
const key = new PluginKey('mdEmojiShortcode');
function buildDecorations(doc) {
    const decos = [];
    doc.descendants((node, pos) => {
        // 代码块里的短码是代码原样，不处理
        if (node.type.name === 'codeBlock')
            return false;
        if (!node.isTextblock)
            return true;
        node.forEach((child, childOffset) => {
            if (!child.isText || !child.text)
                return;
            // 行内代码里的短码不处理
            const isCode = child.marks && child.marks.some((mk) => mk.type.name === 'code');
            if (isCode)
                return;
            for (const sc of findShortcodes(child.text)) {
                const from = pos + 1 + childOffset + sc.index;
                const to = from + sc.length;
                decos.push(Decoration.inline(from, to, { class: 'md-emoji-hidden' }));
                decos.push(Decoration.widget(from, () => {
                    const el = document.createElement('span');
                    el.className = 'md-emoji';
                    el.setAttribute('contenteditable', 'false');
                    el.textContent = sc.emoji;
                    return el;
                }, { side: -1, ignoreSelection: true, key: `md-emoji:${sc.name}:${from}` }));
            }
        });
        return false;
    });
    return DecorationSet.create(doc, decos);
}
export const emojiShortcodePlugin = $prose(() => {
    return new Plugin({
        key,
        props: {
            decorations(state) {
                return buildDecorations(state.doc);
            },
        },
    });
});
//# sourceMappingURL=emoji-shortcode.js.map