"use strict";
// 目录导航模块
class TOC {
    constructor() {
        this.headings = [];
        this.activeId = null;
    }
    render(headings) {
        this.headings = headings;
        const container = document.getElementById('toc-list');
        if (!headings?.length) {
            container.innerHTML = `<div class="empty-state"><div class="empty-icon">${Icons.list({ size: 40 })}</div><p>暂无目录</p></div>`;
            return;
        }
        container.innerHTML = headings.map((h, i) => `
      <button class="toc-item" style="padding-left:${(h.level - 1) * 12 + 8}px" data-index="${i}" data-heading-id="${Utils.escapeHtml(h.id)}">
        ${Utils.escapeHtml(h.text)}
      </button>
    `).join('');
        container.addEventListener('click', (e) => {
            const btn = e.target.closest('.toc-item');
            if (btn)
                this.scrollToHeading(headings[btn.dataset.index].id);
        });
    }
    scrollToHeading(id) {
        const el = document.getElementById(id);
        if (!el)
            return;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // 跳转闪烁
        el.classList.remove('heading-flash');
        void el.offsetWidth;
        el.classList.add('heading-flash');
        setTimeout(() => el.classList.remove('heading-flash'), 1600);
        this.highlight(id);
    }
    highlight(id) {
        let activeBtn = null;
        document.querySelectorAll('.toc-item').forEach(el => {
            const isActive = el.dataset.headingId === id;
            el.classList.toggle('active', isActive);
            if (isActive)
                activeBtn = el;
        });
        this.activeId = id;
        // 自动滚动到可见
        if (activeBtn) {
            activeBtn.scrollIntoView({ block: 'nearest' });
        }
    }
    // 根据滚动位置更新（节流后在 UI 中调用）
    updateFromScroll(el) {
        if (!this.headings.length)
            return 0;
        const progress = Math.min(100, Math.round(el.scrollTop / (el.scrollHeight - el.clientHeight) * 100));
        // 一次性 DOM 查询，滚动时调用已节流
        const headings = document.getElementById('content-source').querySelectorAll('h1, h2, h3, h4, h5, h6');
        let active = this.activeId;
        let closest = Infinity;
        headings.forEach(h => {
            const d = Math.abs(h.getBoundingClientRect().top);
            if (d < closest && h.getBoundingClientRect().top < 200) {
                closest = d;
                active = h.id;
            }
        });
        if (active && active !== this.activeId)
            this.highlight(active);
        return progress;
    }
}
const toc = new TOC();
//# sourceMappingURL=toc.js.map