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
// 表格外的点、表格里的光标：把光标拉回表格外最近的段落。
// （点在表格上/下方的缝隙时，posAtCoords 会返回表格开头，near 再往前一探
// 就进了表头格子；双击和单击都可能这样漏进来。）
function tableEdgeSelection(view, tableStart, tableEnd, clientY) {
    let tableDom = null;
    try {
        tableDom = view.nodeDOM(tableStart);
    }
    catch (_) {
        tableDom = null;
    }
    const rect = tableDom && tableDom.getBoundingClientRect ? tableDom.getBoundingClientRect() : null;
    const goBefore = !rect || clientY < rect.top + rect.height / 2;
    const edge = goBefore ? tableStart : tableEnd;
    let sel = goBefore
        ? TextSelection.near(view.state.doc.resolve(edge), -1)
        : TextSelection.near(view.state.doc.resolve(edge), 1);
    // 表格在文首、前面没段落时 near(-1) 会探回表里，改走表后
    if (sel && sel.$anchor) {
        let inside = false;
        for (let d = sel.$anchor.depth; d > 0; d--) {
            if (sel.$anchor.node(d).type.name === 'table') {
                inside = true;
                break;
            }
        }
        if (inside)
            sel = TextSelection.near(view.state.doc.resolve(tableEnd), 1);
    }
    return sel;
}
// 光标所在的表格（如果有）：沿祖先链找 type 为 table 的节点，返回 { depth, start, end }，没有返回 null
function enclosingTable($pos) {
    for (let d = $pos.depth; d > 0; d--) {
        if ($pos.node(d).type.name === 'table') {
            return { depth: d, start: $pos.before(d), end: $pos.after(d) };
        }
    }
    return null;
}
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
    // 默认可编辑：打开直接能打字，点一下正文就能输入，不用先双击进编辑。
    // （之前默认只读、双击才打字，和边打边渲染不一致，BOT 审出要改掉）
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
        // 双击进编辑后，把光标放到双击的位置（之前只切了只读状态，没定位光标）。
        // 表格是个坑：点在段落与表格之间的空隙时，posAtCoords 会返回表格开头，
        // TextSelection.near 默认往前探，直接把光标探进表头格子里，打字就写进表头
        // （之前 AFTERDBL 就是这么进表头的）。所以落点在表格里、但点击处并不在
        // 表格的 DOM 区域内时，改落到表格外最近的段落。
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
                    // 落点在表格里、但点击处并不在表格的 DOM 区域内时，改落到表格外最近的段落
                    const tbl = enclosingTable($at);
                    if (tbl) {
                        const el = document.elementFromPoint(clientX, clientY);
                        const inTable = !!(el && el.closest && el.closest('table'));
                        if (!inTable) {
                            view.dispatch(view.state.tr.setSelection(tableEdgeSelection(view, tbl.start, tbl.end, clientY)).scrollIntoView());
                            return;
                        }
                    }
                    view.dispatch(view.state.tr.setSelection(TextSelection.near($at)).scrollIntoView());
                });
            }
            catch (e) {
                console.warn('[MdLiveEditor] focusAt', e);
            }
        },
        // 双击/单击后纠正：点在表格外、但光标被 ProseMirror 探进表头时，把光标拉回表格外。
        // 默认已是编辑态，双击不再经过 focusAt（只在进编辑时才调它），ProseMirror 自己
        // 的双击选词会先跑，跑完这里再纠正。点在表格里（单元格内双击选词）不管；
        // 光标本来就不在表格里也不管，所以正常选词、拖选都不受影响。
        // onlyCollapsed 为真时只纠正折叠光标（单击用）：拖选出来的选区非空，不动它。
        // 关键：必须用 DOM 选区（window.getSelection + view.posAtDOM）定位，不能用
        // view.state.selection——浏览器在 mousedown 时就同步放好了 DOM 选区，ProseMirror
        // 的 state 选区要等 selectionchange 异步同步才跟上；点得快时 click/dblclick
        // 触发时 state 还没漏进来，用 state 查不到表，纠正就落空（探针 debug8/debug9
        // 已证实：立即松开时 state 还是旧选区，按住 300ms 才同步上）。
        fixTableLeak: (clientX, clientY, onlyCollapsed) => {
            try {
                crepe.editor.action((ctx) => {
                    const view = ctx.get(editorViewCtx);
                    if (!view)
                        return;
                    let $pos = null;
                    let isEmpty = null;
                    try {
                        const domSel = window.getSelection && window.getSelection();
                        if (domSel && domSel.anchorNode && view.dom && view.dom.contains(domSel.anchorNode)) {
                            const domPos = view.posAtDOM(domSel.anchorNode, domSel.anchorOffset);
                            if (typeof domPos === 'number' && domPos >= 0) {
                                $pos = view.state.doc.resolve(domPos);
                                isEmpty = !!domSel.isCollapsed;
                            }
                        }
                    }
                    catch (_) {
                        $pos = null;
                    }
                    if (!$pos) {
                        const sel = view.state.selection;
                        if (!sel || !sel.$anchor)
                            return;
                        $pos = sel.$anchor;
                        isEmpty = sel.empty;
                    }
                    if (onlyCollapsed && !isEmpty)
                        return;
                    const tbl = enclosingTable($pos);
                    if (!tbl)
                        return;
                    const el = document.elementFromPoint(clientX, clientY);
                    if (el && el.closest && el.closest('table'))
                        return;
                    view.dispatch(view.state.tr.setSelection(tableEdgeSelection(view, tbl.start, tbl.end, clientY)).scrollIntoView());
                });
            }
            catch (e) {
                console.warn('[MdLiveEditor] fixTableLeak', e);
            }
        },
    };
}
window.MdLiveEditor = { mount, Crepe };
//# sourceMappingURL=milkdown-entry.js.map