"use strict";
// 命令面板 Cmd/Ctrl+K
// 项类型：file（文件跳转） / cmd（执行函数）
const cmdPalette = (() => {
    let modal, input, list, hintFooter;
    let items = []; // 当前候选 [{ id, kind, label, hint, action }]
    let activeIdx = 0;
    let inited = false;
    function init() {
        if (inited)
            return;
        modal = document.getElementById('cmdk');
        input = document.getElementById('cmdk-input');
        list = document.getElementById('cmdk-list');
        if (!modal)
            return;
        modal.querySelectorAll('[data-close-cmdk]').forEach(el => {
            el.addEventListener('click', close);
        });
        input.addEventListener('input', () => render(input.value));
        input.addEventListener('keydown', onKeydown);
        list.addEventListener('click', (e) => {
            const li = e.target.closest('[data-idx]');
            if (li)
                commit(parseInt(li.dataset.idx, 10));
        });
        list.addEventListener('mousemove', (e) => {
            const li = e.target.closest('[data-idx]');
            if (li)
                setActive(parseInt(li.dataset.idx, 10));
        });
        inited = true;
    }
    function open() {
        init();
        if (!modal)
            return;
        modal.classList.remove('hidden');
        input.value = '';
        render('');
        setTimeout(() => input.focus(), 0);
    }
    function close() {
        modal?.classList.add('hidden');
    }
    function isOpen() {
        return modal && !modal.classList.contains('hidden');
    }
    function onKeydown(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            close();
            return;
        }
        if (e.key === 'Enter') {
            e.preventDefault();
            commit(activeIdx);
            return;
        }
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive(activeIdx + 1);
            ensureVisible();
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive(activeIdx - 1);
            ensureVisible();
            return;
        }
    }
    // subsequence 评分：连续匹配加分，词首加分
    function score(query, text) {
        if (!query)
            return 1;
        const q = query.toLowerCase(), t = text.toLowerCase();
        let qi = 0, last = -2, sc = 0;
        const matches = [];
        for (let i = 0; i < t.length && qi < q.length; i++) {
            if (t[i] === q[qi]) {
                sc += (i === last + 1) ? 4 : 1;
                if (i === 0 || /[\s\-_/.]/.test(t[i - 1]))
                    sc += 2;
                matches.push(i);
                last = i;
                qi++;
            }
        }
        if (qi < q.length)
            return 0;
        // 长度短的加分
        sc += Math.max(0, 20 - text.length) * 0.1;
        return sc;
    }
    function highlight(text, query) {
        if (!query)
            return Utils.escapeHtml(text);
        const q = query.toLowerCase(), t = text.toLowerCase();
        let qi = 0, out = '';
        for (let i = 0; i < text.length; i++) {
            if (qi < q.length && t[i] === q[qi]) {
                out += `<mark>${Utils.escapeHtml(text[i])}</mark>`;
                qi++;
            }
            else {
                out += Utils.escapeHtml(text[i]);
            }
        }
        return out;
    }
    function buildSources() {
        const list = [];
        // 文件项
        (fileManager.files || []).forEach((f, i) => {
            list.push({
                id: 'file:' + f.path,
                kind: 'file',
                label: f.name,
                hint: f.path === f.name ? '' : f.path,
                action: () => fileManager.openFile(i),
            });
        });
        // 命令项
        const cmds = [
            { label: '主题：日间', hint: '1', action: () => { ui.applyTheme('light'); ui.saveConfig(); } },
            { label: '主题：夜间', hint: '2', action: () => { ui.applyTheme('dark'); ui.saveConfig(); } },
            { label: '主题：换日间底色（羊皮纸/纯白）', hint: '3', action: () => { ui.applyDayVariant(ui.config.dayVariant === 'parchment' ? 'white' : 'parchment'); } },
            { label: '主题：跟随系统', hint: '4', action: () => { ui.applyTheme('auto'); ui.saveConfig(); } },
            { label: '切换侧栏', hint: 's', action: () => document.getElementById('sidebar').classList.toggle('collapsed') },
            { label: '切换元数据栏', hint: 'm', action: () => {
                    const panel = document.getElementById('meta-panel');
                    panel.classList.toggle('hidden');
                    if (typeof ui !== 'undefined')
                        ui.metaPanelClosedByUser = panel.classList.contains('hidden');
                } },
            { label: '打开快捷键面板', hint: '?', action: () => document.getElementById('shortcuts-modal')?.classList.remove('hidden') },
            { label: '聚焦搜索框', hint: '/', action: () => document.getElementById('search-input')?.focus() },
            { label: '清空阅读历史', action: () => { if (confirm('清空所有历史？')) {
                    storage.clearHistory();
                    fileManager.renderHistory();
                } } },
        ];
        cmds.forEach((c, i) => list.push({ id: 'cmd:' + i, kind: 'cmd', ...c }));
        return list;
    }
    function render(query) {
        const all = buildSources();
        const q = (query || '').trim();
        const ranked = all
            .map(it => ({ it, sc: score(q, it.label + ' ' + (it.hint || '')) }))
            .filter(x => x.sc > 0)
            .sort((a, b) => b.sc - a.sc)
            .slice(0, 50)
            .map(x => x.it);
        items = ranked;
        activeIdx = 0;
        if (!ranked.length) {
            list.innerHTML = `<div class="cmdk-empty">无匹配结果</div>`;
            return;
        }
        // 分组
        const files = ranked.filter(x => x.kind === 'file');
        const cmds = ranked.filter(x => x.kind === 'cmd');
        let html = '';
        if (files.length) {
            html += `<div class="cmdk-group">文件</div>`;
            files.forEach(it => {
                const idx = ranked.indexOf(it);
                html += `<div class="cmdk-item" data-idx="${idx}">
          <span class="cmdk-item-icon">${Icons.fileText({ size: 14 })}</span>
          <span class="cmdk-item-label">${highlight(it.label, q)}</span>
          ${it.hint ? `<span class="cmdk-item-hint">${highlight(it.hint, q)}</span>` : ''}
        </div>`;
            });
        }
        if (cmds.length) {
            html += `<div class="cmdk-group">命令</div>`;
            cmds.forEach(it => {
                const idx = ranked.indexOf(it);
                html += `<div class="cmdk-item" data-idx="${idx}">
          <span class="cmdk-item-icon">${Icons.keyboard({ size: 14 })}</span>
          <span class="cmdk-item-label">${highlight(it.label, q)}</span>
          ${it.hint ? `<span class="cmdk-item-shortcut"><kbd>${Utils.escapeHtml(it.hint)}</kbd></span>` : ''}
        </div>`;
            });
        }
        list.innerHTML = html;
        setActive(0);
    }
    function setActive(idx) {
        if (!items.length)
            return;
        if (idx < 0)
            idx = items.length - 1;
        if (idx >= items.length)
            idx = 0;
        activeIdx = idx;
        list.querySelectorAll('.cmdk-item').forEach(el => {
            el.classList.toggle('active', parseInt(el.dataset.idx, 10) === idx);
        });
    }
    function ensureVisible() {
        const el = list.querySelector('.cmdk-item.active');
        el?.scrollIntoView({ block: 'nearest' });
    }
    function commit(idx) {
        const it = items[idx];
        if (!it)
            return;
        close();
        try {
            it.action();
        }
        catch (e) {
            console.error('[cmdk] 执行失败', e);
            if (typeof toast !== 'undefined')
                toast.error('命令执行失败');
        }
    }
    return { open, close, isOpen };
})();
//# sourceMappingURL=command-palette.js.map