"use strict";
// 主题预应用：避免刷新时 light→dark 闪烁（外部脚本以满足严格 CSP）
// 与 ui.js 里同一套规则：theme 三档 light/dark/auto；日间底色 dayVariant
// parchment（羊皮纸，默认）/ white（纯白）；老 'sepia'（护眼）就是羊皮纸。
(function () {
    try {
        const raw = localStorage.getItem('mdreader_config');
        const cfg = raw ? JSON.parse(raw) : null;
        let theme = cfg?.theme || 'dark'; // 没存过主题时默认深色，对齐黑色毛玻璃预览稿
        let variant = cfg?.dayVariant || null;
        if (theme === 'sepia') {
            theme = 'light';
            variant = 'parchment';
        }
        if (variant !== 'parchment' && variant !== 'white') {
            variant = theme === 'light' ? 'white' : 'parchment';
        }
        if (theme === 'auto') {
            theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }
        const cls = theme === 'dark' ? 'theme-dark' : variant === 'parchment' ? 'theme-parchment' : '';
        if (cls) {
            document.documentElement.classList.add(cls);
            document.addEventListener('DOMContentLoaded', () => {
                document.body.classList.add(cls);
                document.documentElement.classList.remove(cls);
            });
        }
    }
    catch (e) {
        // 忽略解析失败，保持默认深色
    }
})();
//# sourceMappingURL=theme-preapply.js.map