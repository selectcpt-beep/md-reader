// 防误删：正文里点一下再输入，会把整篇替换成输入的文字。
//
// 根因（ProseMirror 内置行为）：点在空白处（正文末尾下方的空地、块与块之间的
// 缝隙）时，`selectionForTripleClick` 返回整篇选区 (0, doc.content.size)。
// 3049b53 新加的“双击进编辑”让用户很容易连点三下：双击进编辑 + 再点一下定
// 位，500ms 内、10px 内按 ProseMirror 的原规则即算三击，第三下若落在空白
// 处就整篇选中，再输入即整篇替换（Ctrl+Z 可恢复，但已是危险行为）。
//
// 修法：在 mousedown 阶段拦截——三击且点击位置不在任何节点内（inside === -1）
// 时，不让内置处理选中整篇，改在点击处放一个折叠光标。其余点击原样放行，
// 包括段内三击选段落、拖选、双击选词，都不受影响。
// 点击类型判定（500ms / 10px）与 ProseMirror 源码里的规则保持一致。
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';
import { classifyClick, shouldInterceptTripleClick } from './plugin-utils.js';
const key = new PluginKey('mdSafeClick');
export const safeClickPlugin = $prose(() => {
    return new Plugin({
        key,
        props: {
            handleDOMEvents: {
                mousedown(view, event) {
                    if (event.button !== 0)
                        return false;
                    const lastClick = (view.input && view.input.lastClick) || { time: 0, x: 0, y: 0, type: '' };
                    const type = classifyClick(lastClick, event);
                    if (type !== 'tripleClick')
                        return false;
                    let pos = null;
                    try {
                        pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
                    }
                    catch (_) {
                        pos = null;
                    }
                    if (!pos || !shouldInterceptTripleClick(type, pos.inside))
                        return false;
                    // 空白处三击：不选中整篇，改放光标到点击位置
                    event.preventDefault();
                    try {
                        view.focus();
                    }
                    catch (_) { }
                    // 同步 ProseMirror 自己的 lastClick，避免下一次点击类型算错
                    try {
                        if (view.input) {
                            view.input.lastClick = { time: Date.now(), x: event.clientX, y: event.clientY, type, button: event.button };
                        }
                    }
                    catch (_) { }
                    try {
                        const at = Math.min(Math.max(pos.pos, 0), view.state.doc.content.size);
                        const $at = view.state.doc.resolve(at);
                        view.dispatch(view.state.tr.setSelection(TextSelection.near($at)).scrollIntoView());
                    }
                    catch (_) { }
                    return true;
                },
            },
        },
    });
});
//# sourceMappingURL=safe-click.js.map