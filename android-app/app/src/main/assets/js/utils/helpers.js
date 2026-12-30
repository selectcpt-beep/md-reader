"use strict";
// 公共工具函数
const Utils = {
    // 安全转义 HTML
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    },
    // 生成 slug ID
    slugify(text) {
        return text
            .toLowerCase()
            .replace(/[^\w一-龥]+/g, '-')
            .replace(/^-+|-+$/g, '');
    },
    // 格式化文件大小
    formatFileSize(bytes) {
        if (bytes < 1024)
            return bytes + ' B';
        if (bytes < 1024 * 1024)
            return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    },
    // 节流（用于高频事件）
    throttle(fn, delay) {
        let lastCall = 0;
        return function (...args) {
            const now = Date.now();
            if (now - lastCall >= delay) {
                lastCall = now;
                fn.apply(this, args);
            }
        };
    },
    // 防抖（trailing）
    debounce(fn, delay) {
        let timer = null;
        return function (...args) {
            clearTimeout(timer);
            timer = setTimeout(() => fn.apply(this, args), delay);
        };
    },
};
//# sourceMappingURL=helpers.js.map