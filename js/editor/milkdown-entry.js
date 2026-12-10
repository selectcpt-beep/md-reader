// Milkdown Crepe 入口：打包成 vendor/milkdown-editor.js，挂到 window.MdLiveEditor
import { Crepe } from '@milkdown/crepe';
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/classic-dark.css';
import { editorViewCtx } from '@milkdown/core';
import { TextSelection } from '@milkdown/kit/prose/state';
import { htmlPreviewPlugin } from './html-preview.js';
import { githubAlertsPlugin } from './github-alerts.js';
import { headingAnchorsPlugin } from './heading-anchors.js';
import { safeClickPlugin } from './safe-click.js';
import { vitePressContainersPlugin } from './vitepress-containers.js';
import { emojiShortcodePlugin } from './emoji-shortcode.js';
/**
 * @param {HTMLElement} root
 * @param {string} markdown
 * @param {{ onChange?: (md: string) => void, readonly?: boolean }} [opts]
 */
async function mount(root, markdown, opts = {}) {
    if (!root)
        throw new Error('MdLiveEditor.mount: root 缺失');
    root.innerHTML = '';
    root.classList.add('milkdown-host', 'markdown-body');
    const crepe = new Crepe({
        root,
        defaultValue: markdown || '',
        features: {
            // 本地阅读器：关掉 AI；公式首版先关，减小体积与字体依赖
            [Crepe.Feature.AI]: false,
            [Crepe.Feature.Latex]: false,
        },
        featureConfigs: {
            [Crepe.Feature.CodeMirror]: {
                copyText: '复制',
                onCopy: () => {
                    if (typeof window !== 'undefined' && window.toast && typeof window.toast.success === 'function') {
                        window.toast.success('已复制');
                    }
                    else if (typeof toast !== 'undefined' && toast.success) {
                        toast.success('已复制');
                    }
                },
            },
        },
    });
    // 文档里的 HTML 按 HTML 显示（净化后），不再露出源码
    crepe.editor.use(htmlPreviewPlugin);
    // GitHub > [!NOTE] 提示块
    crepe.editor.use(githubAlertsPlugin);
    // 标题里的 {#id} 锚点后缀藏起
    crepe.editor.use(headingAnchorsPlugin);
    // 防误删：三击空白处不选中整篇，改放光标
    crepe.editor.use(safeClickPlugin);
    // Vue 文档里的 :::info / :::tip 容器渲染成提示块，不再露出围栏源码
    crepe.editor.use(vitePressContainersPlugin);
    // :+1: 这类 emoji 短码显示成表情，不再原样印出
    crepe.editor.use(emojiShortcodePlugin);
    if (typeof opts.onChange === 'function') {
        crepe.on((listener) => {
            listener.markdownUpdated((_ctx, md) => {
                opts.onChange(md);
            });
        });
    }
    await crepe.create();
    // 默认只读：点按不会把字打进正文；双击再进编辑（见 live-editor）
    const startReadonly = opts.readonly !== false;
    if (startReadonly)
        crepe.setReadonly(true);
    return {
        getMarkdown: () => crepe.getMarkdown(),
        setMarkdown: (md) => {
            crepe.setMarkdown(md || '');
        },
        destroy: async () => {
            try {
                await crepe.destroy();
            }
            catch (e) {
                console.warn('[MdLiveEditor] destroy', e);
            }
            root.classList.remove('milkdown-host');
        },
        setReadonly: (v) => {
            crepe.setReadonly(Boolean(v));
        },
        // 双击进编辑后，把光标放到双击的位置（之前只切了只读状态，没定位光标）
        focusAt: (clientX, clientY) => {
            try {
                crepe.editor.action((ctx) => {
                    const view = ctx.get(editorViewCtx);
                    if (!view)
                        return;
                    view.focus();
                    let pos = null;
                    try {
                        pos = view.posAtCoords({ left: clientX, top: clientY });
                    }
                    catch (_) {
                        pos = null;
                    }
                    if (!pos)
                        return;
                    const at = Math.min(Math.max(pos.pos, 0), view.state.doc.content.size);
                    const $at = view.state.doc.resolve(at);
                    view.dispatch(view.state.tr.setSelection(TextSelection.near($at)).scrollIntoView());
                });
            }
            catch (e) {
                console.warn('[MdLiveEditor] focusAt', e);
            }
        },
    };
}
window.MdLiveEditor = { mount, Crepe };
//# sourceMappingURL=milkdown-entry.js.map