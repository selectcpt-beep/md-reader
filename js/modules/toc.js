"use strict";
// 目录导航模块
class TOC {
    constructor() {
        this.headings = [];
        this.activeId = null;
        this.activeIndex = null;
        this.clickBound = false;
        this.scrollEndBound = false;
    }
    // 滚动节流只在开头触发，平滑滚动（点目录跳转）结束时不一定再算一次当前标题。
    // 在阅读区上补一个 scrollend：滚动停下后再算一次。只绑一次。
    bindScrollEndOnce() {
        if (this.scrollEndBound)
            return;
        const pane = document.getElementById('reader-source');
        if (!pane)
            return;
        this.scrollEndBound = true;
        pane.addEventListener('scrollend', () => this.updateFromScroll(pane));
    }
    // 点击只在 #toc-list 上绑定一次：编辑时大纲会反复 render，若每次 render 都加监听会叠加
    bindClickOnce(container) {
        if (this.clickBound || !container)
            return;
        this.clickBound = true;
        container.addEventListener('click', (e) => {
            const btn = e.target.closest('.toc-item');
            if (!btn)
                return;
            const index = Number(btn.dataset.index);
            const heading = this.headings[index];
            if (heading)
                this.scrollToHeading(heading.id, index);
            // 手机：点目录后收起抽屉，否则仍盖住正文
            if (typeof ui !== 'undefined' && typeof ui.closeMobileDrawer === 'function') {
                ui.closeMobileDrawer();
            }
        });
    }
    render(headings) {
        this.headings = headings || [];
        const container = document.getElementById('toc-list');
        if (!container)
            return;
        this.bindClickOnce(container);
        this.bindScrollEndOnce();
        if (!this.headings.length) {
            container.innerHTML = `<div class="empty-state"><div class="empty-icon">${Icons.list({ size: 40 })}</div><p>暂无目录</p></div>`;
            this.activeIndex = null;
            return;
        }
        container.innerHTML = this.headings.map((h, i) => `
      <button class="toc-item" style="padding-left:${(h.level - 1) * 12 + 8}px" data-index="${i}" data-heading-id="${Utils.escapeHtml(h.id)}">
        ${Utils.escapeHtml(h.text)}
      </button>
    `).join('');
        // 重建后恢复当前高亮（按序号）
        if (this.activeIndex !== null && this.activeIndex !== undefined && this.headings[this.activeIndex]) {
            const btn = container.querySelector(`.toc-item[data-index="${this.activeIndex}"]`);
            if (btn)
                btn.classList.add('active');
        }
        else {
            this.activeIndex = null;
        }
    }
    // 正文里的标题元素（编辑态是 Milkdown 的 .ProseMirror，只读态是 marked 输出）
    getHeadingElements() {
        const root = document.getElementById('content-source');
        if (!root)
            return [];
        const scope = root.querySelector('.ProseMirror') || root;
        // 跳过空标题：Milkdown 把标题文字删光后会留下一个空的 h2（显示 “Please enter...” 占位），
        // 而 extractHeadings 不收空标题；不跳过的话，按顺序对应就会整体错位一格
        return Array.from(scope.querySelectorAll('h1, h2, h3, h4, h5, h6'))
            .filter(el => el.textContent.trim().length > 0);
    }
    /**
     * 找到第 index 个大纲项对应的标题元素。
     * Milkdown 自己生成的标题 id（空格换 -，保留标点，重复标题加 -#n）和 Utils.slugify 不一定一样，
     * 重复标题时按 id 找还会找到第一个同名的。所以有序号时一律按标题在正文里的先后顺序取；
     * 没有序号才按 id 找。
     */
    resolveHeadingElement(id, index) {
        const els = this.getHeadingElements();
        if (typeof index === 'number' && index >= 0 && els[index])
            return els[index];
        if (id)
            return els.find(el => el.id === id) || null;
        return null;
    }
    scrollToHeading(id, index) {
        if (typeof index !== 'number') {
            index = this.headings.findIndex(h => h.id === id);
        }
        const el = this.resolveHeadingElement(id, index);
        if (!el)
            return;
        // 直接滚阅读区。scrollIntoView 会去滚最近的可滚动祖先，编辑器里不一定是 #reader-source，
        // 点目录后标题会停在阅读区中部。
        const pane = document.getElementById('reader-source');
        if (pane) {
            const paneRect = pane.getBoundingClientRect();
            const elRect = el.getBoundingClientRect();
            const top = pane.scrollTop + (elRect.top - paneRect.top);
            pane.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        }
        else {
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        // 代码块在屏幕外时先用较矮的占位，滚到跟前才换成真正的代码块，上面的内容会变高，
        // 第一次跳过去标题会停在阅读区中间偏下。滚动停稳后按标题当前的位置再校正几次。
        if (pane)
            this.settleJump(el, pane, id, index);
        // 跳转闪烁
        el.classList.remove('heading-flash');
        void el.offsetWidth;
        el.classList.add('heading-flash');
        setTimeout(() => el.classList.remove('heading-flash'), 1600);
        this.highlightIndex(index >= 0 ? index : null, el.id || id);
    }
    settleJump(el, pane, id, index) {
        if (this._settleCancel)
            this._settleCancel();
        let cancelled = false;
        const timers = [];
        const cancel = () => {
            cancelled = true;
            timers.forEach(clearTimeout);
            for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown'])
                window.removeEventListener(ev, cancel, true);
            this._settleCancel = null;
        };
        const fix = () => {
            if (cancelled)
                return;
            // 代码块换成真实高度时编辑器会重建标题节点，原来的 el 会脱离文档，按序号重新找
            if (!el.isConnected) {
                const again = this.resolveHeadingElement(id, index);
                if (!again)
                    return;
                el = again;
            }
            const delta = el.getBoundingClientRect().top - pane.getBoundingClientRect().top;
            if (Math.abs(delta) > 2)
                pane.scrollTop += delta;
        };
        // 平滑滚动大约 1 秒内结束；之后代码块陆续换成真实高度，所以多校几次
        [1100, 1400, 1800, 2400].forEach((ms) => timers.push(setTimeout(fix, ms)));
        timers.push(setTimeout(cancel, 2600));
        // 等平滑滚动开始后再监听用户操作，避免把点击本身算进去
        setTimeout(() => {
            if (cancelled)
                return;
            for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown'])
                window.addEventListener(ev, cancel, true);
        }, 50);
        this._settleCancel = cancel;
    }
    // 高亮大纲第 index 项；没有序号时退回按 id 匹配
    highlightIndex(index, id) {
        let activeBtn = null;
        document.querySelectorAll('#toc-list .toc-item').forEach(el => {
            const isActive = (index !== null && index !== undefined)
                ? Number(el.dataset.index) === index
                : (!!id && el.dataset.headingId === id);
            el.classList.toggle('active', isActive);
            if (isActive)
                activeBtn = el;
        });
        this.activeIndex = (index !== null && index !== undefined) ? index : null;
        this.activeId = id || null;
        if (activeBtn) {
            // 只滚目录列表自己，不用 scrollIntoView：窄屏抽屉在屏幕外时，
            // scrollIntoView 会连带把阅读区横着/竖着挪一下，刷新恢复的位置就被带偏
            const box = activeBtn.closest('.panel') || activeBtn.parentElement;
            if (box && box.scrollHeight > box.clientHeight) {
                const br = activeBtn.getBoundingClientRect();
                const cr = box.getBoundingClientRect();
                if (br.top < cr.top)
                    box.scrollTop -= cr.top - br.top;
                else if (br.bottom > cr.bottom)
                    box.scrollTop += br.bottom - cr.bottom;
            }
        }
    }
    highlight(id) {
        const index = this.headings.findIndex(h => h.id === id);
        this.highlightIndex(index >= 0 ? index : null, id);
    }
    // 根据滚动位置更新（节流后在 UI 中调用）
    updateFromScroll(el) {
        if (!this.headings.length)
            return 0;
        const scrollable = el.scrollHeight - el.clientHeight;
        const progress = scrollable > 0 ? Math.min(100, Math.round(el.scrollTop / scrollable * 100)) : 0;
        // 一次性 DOM 查询，滚动时调用已节流
        const headings = this.getHeadingElements();
        let activeIndex = this.activeIndex;
        let closest = Infinity;
        // 以阅读区顶部为基准，而不是窗口顶部：阅读区上方还有工具栏，窗口坐标会整体偏下一百多像素
        const paneTop = el.getBoundingClientRect().top;
        headings.forEach((h, i) => {
            const top = h.getBoundingClientRect().top - paneTop;
            if (Math.abs(top) < closest && top < 200) {
                closest = Math.abs(top);
                activeIndex = i;
            }
        });
        if (activeIndex !== null && activeIndex !== undefined && activeIndex !== this.activeIndex && headings[activeIndex]) {
            this.highlightIndex(activeIndex, headings[activeIndex].id);
        }
        return progress;
    }
}
const toc = new TOC();
//# sourceMappingURL=toc.js.map