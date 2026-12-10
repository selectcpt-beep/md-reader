"use strict";
// 主题预应用：避免刷新时 light→dark 闪烁（外部脚本以满足严格 CSP）
(function () {
    try {
        const raw = localStorage.getItem('mdreader_config');
        const cfg = raw ? JSON.parse(raw) : null;
        let theme = cfg?.theme || 'dark'; // 没存过主题时默认深色，对齐黑色毛玻璃预览稿
        if (theme === 'auto') {
            theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }
        if (theme === 'dark' || theme === 'sepia') {
            document.documentElement.classList.add('theme-' + theme);
            document.addEventListener('DOMContentLoaded', () => {
                document.body.classList.add('theme-' + theme);
                document.documentElement.classList.remove('theme-' + theme);
            });
        }
    }
    catch (e) {
        // 忽略解析失败，保持默认深色
    }
})();
//# sourceMappingURL=theme-preapply.js.map