"use strict";
// MD Reader 本地版配置（S3：去掉远程段，纯离线）
const CONFIG = {
    // Markdown 配置
    markdown: {
        gfm: true,
        breaks: true,
    },
    // UI 配置
    ui: {
        defaultTheme: 'light',
        fontSize: 16,
        lineHeight: 1.6,
    },
    // 存储配置
    storage: {
        historyLimit: 50,
    },
};
//# sourceMappingURL=config.js.map