"use strict";
// 缩放：百分比 / 适应宽度 / 适应页面；改根字号（rem）缩放正文和栏宽，
// 不用整页 CSS transform（transform 放大会糊）。只动阅读区，不动工具栏/侧栏。
// 状态 { mode, percent } 存在 ui.config.zoom 里，跟着配置一起存 localStorage。
// mode: 'fit-width'（默认）| 'fit-page' | 'percent'
const ZoomMath = {
    STEPS: [50, 75, 90, 100, 110, 125, 150, 175, 200],
    MIN: 50,
    MAX: 200,
    clampPercent(p) {
        const n = Number(p);
        if (!Number.isFinite(n))
            return 100;
        return Math.min(ZoomMath.MAX, Math.max(ZoomMath.MIN, Math.round(n)));
    },
    // 往上（dir=1）/下一（dir=-1）档；不在档位上时先贴到最近的档
    stepPercent(percent, dir) {
        const cur = ZoomMath.clampPercent(percent);
        if (dir > 0) {
            for (const s of ZoomMath.STEPS)
                if (s > cur)
                    return s;
            return ZoomMath.MAX;
        }
        for (let k = ZoomMath.STEPS.length - 1; k >= 0; k--) {
            if (ZoomMath.STEPS[k] < cur)
                return ZoomMath.STEPS[k];
        }
        return ZoomMath.MIN;
    },
    // 各模式对应的缩放倍数（乘到根字号上）
    // paneW/paneH：阅读区除去左右留白后的宽高；baseW：当前行宽档在 100% 时的栏宽
    factorFor(mode, percent, paneW, paneH, baseW) {
        const clamp = (f) => Math.min(3, Math.max(0.5, f));
        if (mode === 'fit-width') {
            return clamp(paneW / baseW);
        }
        if (mode === 'fit-page') {
            // 一页按 A4 比例（高 ≈ 宽 × 1.414）算：页宽 = min(栏宽, 栏高 / 1.414)，
            // 再按栏宽换算倍数。长文档不会为了“整篇塞进一屏”缩到没法读。
            const pageW = Math.min(paneW, paneH / 1.4142);
            return clamp(pageW / baseW);
        }
        return clamp(ZoomMath.clampPercent(percent) / 100);
    },
    labelFor(state) {
        // 默认/适应宽度时中间写「缩放」（控件名），菜单里仍保留「适应宽度」选项；
        // 点过加减后继续显示百分比。
        if (!state)
            return '缩放';
        if (state.mode === 'fit-width')
            return '缩放';
        if (state.mode === 'fit-page')
            return '适应页面';
        return `${ZoomMath.clampPercent(state.percent)}%`;
    },
};
class ZoomController {
    constructor(ui) {
        this.ui = ui;
        const saved = (ui.config && ui.config.zoom) || {};
        this.state = {
            mode: saved.mode === 'fit-page' || saved.mode === 'percent' ? saved.mode : 'fit-width',
            percent: ZoomMath.clampPercent(saved.percent || 100),
        };
        this._factor = 1;
        this._resizeTimer = null;
    }
    // 当前行宽档在 100% 时的栏宽（px）：跟阅读样式的行宽档一致
    baseWidth() {
        const w = (this.ui.config.reading && this.ui.config.reading.contentWidth) || 'comfort';
        return w === 'narrow' ? 680 : w === 'wide' ? 960 : 800;
    }
    paneSize() {
        const pane = document.getElementById('reader-source');
        const source = document.getElementById('content-source');
        if (!pane)
            return { w: 800, h: 600 };
        let padX = 112;
        let padY = 0;
        if (source) {
            const cs = getComputedStyle(source);
            padX = parseFloat(cs.paddingLeft || '0') + parseFloat(cs.paddingRight || '0');
        }
        return { w: Math.max(200, pane.clientWidth - padX), h: Math.max(200, pane.clientHeight - padY) };
    }
    apply() {
        const { w, h } = this.paneSize();
        this._factor = ZoomMath.factorFor(this.state.mode, this.state.percent, w, h, this.baseWidth());
        document.documentElement.style.setProperty('--zoom-factor', String(this._factor));
        const label = ZoomMath.labelFor(this.state);
        const btn = document.getElementById('zoom-label-btn');
        if (btn)
            btn.textContent = label;
        document.querySelectorAll('.zoom-menu-label').forEach((el) => {
            el.textContent = label;
        });
        document.querySelectorAll('[data-zoom-mode]').forEach((el) => {
            el.classList.toggle('active', el.dataset.zoomMode === this.state.mode);
        });
        document.querySelectorAll('[data-zoom-percent]').forEach((el) => {
            el.classList.toggle('active', this.state.mode === 'percent' && Number(el.dataset.zoomPercent) === this.state.percent);
        });
        return this._factor;
    }
    _save() {
        this.ui.config.zoom = { ...this.state };
        if (typeof this.ui.saveConfig === 'function')
            this.ui.saveConfig();
    }
    setPercent(p) {
        this.state = { mode: 'percent', percent: ZoomMath.clampPercent(p) };
        this.apply();
        this._save();
    }
    setMode(mode) {
        if (mode !== 'fit-width' && mode !== 'fit-page' && mode !== 'percent')
            return;
        this.state.mode = mode;
        this.apply();
        this._save();
    }
    // 滚轮 / 加减号：按档位缩放；当前是适应模式时先切到百分比（按当前实际倍数取整）
    step(dir) {
        const current = this.state.mode === 'percent'
            ? this.state.percent
            : Math.round(this._factor * 100);
        this.setPercent(ZoomMath.stepPercent(current, dir));
    }
    reset() {
        this.setPercent(100);
    }
    effectivePercent() {
        return Math.round(this._factor * 100);
    }
    bind() {
        // 适应模式下窗口变了要重算倍数
        window.addEventListener('resize', () => {
            if (this.state.mode === 'percent')
                return;
            if (this._resizeTimer)
                clearTimeout(this._resizeTimer);
            this._resizeTimer = setTimeout(() => this.apply(), 150);
        });
        // Ctrl/Cmd+滚轮缩放（阅读区上）
        const pane = document.getElementById('reader-source');
        if (pane && !pane._mdZoomBound) {
            pane._mdZoomBound = true;
            pane.addEventListener('wheel', (e) => {
                if (!(e.ctrlKey || e.metaKey))
                    return;
                e.preventDefault();
                this.step(e.deltaY < 0 ? 1 : -1);
            }, { passive: false });
        }
    }
}
window.ZoomMath = ZoomMath;
window.ZoomController = ZoomController;
//# sourceMappingURL=zoom.js.map