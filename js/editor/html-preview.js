// 文档里的 HTML：Milkdown 默认把 html 节点画成一个装着源码文字的 span，阅读时会看到 <p align="center"> 这类标签。
// 这里给每个含 HTML 的文本块（段落、标题）前面放一个预览：把这一块里的文字和 HTML 片段按原顺序拼起来，
// 经 DOMPurify 净化后按 HTML 显示，并用样式藏起源码。
// 预览只是装饰（decoration），不改文档；光标进入这一块且编辑器有焦点时，预览隐藏、露出源码，方便修改。
// 保存时序列化的是文档本身，所以写回磁盘的仍是原来的 HTML 源。
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
const key = new PluginKey('mdHtmlPreview');
function escapeText(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s) {
    return escapeText(s).replace(/"/g, '&quot;');
}
function wrapMarks(html, marks) {
    let out = html;
    // 从内向外包：marks 顺序是外层在前，倒序包裹
    for (let i = marks.length - 1; i >= 0; i--) {
        const mark = marks[i];
        switch (mark.type.name) {
            case 'strong':
                out = `<strong>${out}</strong>`;
                break;
            case 'emphasis':
                out = `<em>${out}</em>`;
                break;
            case 'inlineCode':
                out = `<code>${out}</code>`;
                break;
            case 'strike_through':
                out = `<del>${out}</del>`;
                break;
            case 'link': {
                const href = mark.attrs.href ? ` href="${escapeAttr(mark.attrs.href)}"` : '';
                const title = mark.attrs.title ? ` title="${escapeAttr(mark.attrs.title)}"` : '';
                out = `<a${href}${title}>${out}</a>`;
                break;
            }
            default:
                break;
        }
    }
    return out;
}
// 把文本块的行内内容拼成 HTML 字符串：HTML 片段原样放入，普通文字转义
export function inlineContentToHtml(block) {
    let out = '';
    block.forEach((child) => {
        const name = child.type.name;
        if (name === 'html') {
            out += child.attrs.value || '';
        }
        else if (child.isText) {
            out += wrapMarks(escapeText(child.text || ''), child.marks);
        }
        else if (name === 'hardbreak') {
            out += '<br>';
        }
        else if (name === 'image' || name === 'image-inline') {
            const src = child.attrs.src ? ` src="${escapeAttr(child.attrs.src)}"` : '';
            const alt = ` alt="${escapeAttr(child.attrs.alt || '')}"`;
            const title = child.attrs.title ? ` title="${escapeAttr(child.attrs.title)}"` : '';
            out += `<img${src}${alt}${title}>`;
        }
        else {
            out += wrapMarks(escapeText(child.textContent || ''), child.marks || []);
        }
    });
    return out;
}
function sanitize(html) {
    const purify = typeof window !== 'undefined' ? window.DOMPurify : null;
    if (!purify || typeof purify.sanitize !== 'function')
        return null;
    return purify.sanitize(html, {
        ADD_TAGS: ['picture', 'source', 'figure', 'figcaption', 'sub', 'sup', 'ins', 'del', 'kbd', 'mark', 'section', 'aside'],
        ADD_ATTR: ['target', 'align', 'width', 'height', 'loading', 'decoding', 'srcset', 'sizes', 'media', 'type'],
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style', 'base', 'meta', 'link'],
    });
}
function blockHasHtml(block) {
    let found = false;
    block.forEach((child) => {
        if (child.type.name === 'html')
            found = true;
    });
    return found;
}
// 光标所在的文本块起点
function activeTextblockPos(state) {
    const $from = state.selection.$from;
    for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).isTextblock)
            return $from.before(d);
    }
    if ($from.depth === 0 && state.selection.node && state.selection.node.isTextblock) {
        return state.selection.from;
    }
    return -1;
}
function buildDecorations(doc, sourcePos) {
    const decos = [];
    doc.descendants((node, pos) => {
        // 独立的 html 节点（块级 HTML 没包进段落时，直接挂在 doc/引用块/列表下）：
        // 文本块那条路够不着它，单独给它一个预览；源码 span 藏起，预览 widget 显示渲染结果。
        // 注意：独立节点目前不支持“点进源码改”（光标会落到节点旁），要改源码时在只读渲染里看原文。
        if (node.type.name === 'html') {
            const safe = sanitize(node.attrs.value || '');
            if (safe == null)
                return false;
            decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'md-html-node-hidden' }));
            decos.push(Decoration.widget(pos, () => {
                const el = document.createElement('span');
                el.className = 'md-html-preview';
                el.setAttribute('contenteditable', 'false');
                el.innerHTML = safe;
                return el;
            }, {
                side: -1,
                ignoreSelection: true,
                key: `md-html-node:${safe}`,
            }));
            return false;
        }
        if (!node.isTextblock)
            return true;
        if (node.type.spec.code)
            return false;
        if (!blockHasHtml(node))
            return false;
        let raw = inlineContentToHtml(node);
        // 若这段是 GitHub 提示块开头，预览里去掉 [!NOTE] 前缀，交给提示块装饰显示标题
        raw = raw.replace(/^\[!((?:NOTE|TIP|IMPORTANT|WARNING|CAUTION))\]\s*(?:<br\s*\/?>|\n)?/i, '');
        const safe = sanitize(raw);
        if (safe == null)
            return false;
        const showSource = pos === sourcePos;
        const classes = ['md-html-rendered'];
        if (showSource)
            classes.push('md-html-source');
        decos.push(Decoration.node(pos, pos + node.nodeSize, { class: classes.join(' ') }));
        const widgetPos = pos + 1;
        decos.push(Decoration.widget(widgetPos, (view) => {
            const el = document.createElement('span');
            el.className = 'md-html-preview';
            el.setAttribute('contenteditable', 'false');
            el.innerHTML = safe;
            el.addEventListener('mousedown', (event) => {
                const target = event.target;
                // 点链接、表单控件时照常响应，不切到源码
                if (target && target.closest && target.closest('a, button, input, summary, details'))
                    return;
                const at = view.posAtDOM(el, 0);
                if (at == null || at < 0)
                    return;
                event.preventDefault();
                view.focus();
                const $at = view.state.doc.resolve(Math.min(at, view.state.doc.content.size));
                view.dispatch(view.state.tr.setSelection(TextSelection.near($at)));
            });
            return el;
        }, {
            side: -1,
            ignoreSelection: true,
            key: `md-html-preview:${safe}`,
            stopEvent: (event) => {
                const target = event.target;
                return !(target && target.closest && target.closest('a'));
            },
        }));
        return false;
    });
    return DecorationSet.create(doc, decos);
}
export const htmlPreviewPlugin = $prose(() => {
    let focused = false;
    return new Plugin({
        key,
        state: {
            init: () => ({ focused: false }),
            apply(tr, prev) {
                const meta = tr.getMeta(key);
                if (meta && typeof meta.focused === 'boolean')
                    return { focused: meta.focused };
                return prev;
            },
        },
        props: {
            decorations(state) {
                const pluginState = key.getState(state);
                const sourcePos = pluginState && pluginState.focused ? activeTextblockPos(state) : -1;
                return buildDecorations(state.doc, sourcePos);
            },
            handleDOMEvents: {
                focus(view) {
                    if (!focused) {
                        focused = true;
                        view.dispatch(view.state.tr.setMeta(key, { focused: true }));
                    }
                    return false;
                },
                blur(view) {
                    if (focused) {
                        focused = false;
                        view.dispatch(view.state.tr.setMeta(key, { focused: false }));
                    }
                    return false;
                },
            },
        },
    });
});
//# sourceMappingURL=html-preview.js.map