"use strict";
// MD Reader 本地版主入口（S3）：vendor 本地直载，无 CDN、无远程探测
// 配置 marked（vendor 脚本已通过 index.html 先加载）
if (typeof marked !== 'undefined') {
    marked.setOptions({
        gfm: CONFIG.markdown.gfm,
        breaks: CONFIG.markdown.breaks,
        highlight: function (code, lang) {
            if (typeof hljs === 'undefined')
                return code;
            if (lang && hljs.getLanguage(lang)) {
                return hljs.highlight(code, { language: lang }).value;
            }
            return code;
        },
    });
}
document.addEventListener('DOMContentLoaded', async () => {
    console.log('MD Reader 启动中...');
    // 初始为空状态
    document.body.classList.add('is-empty');
    // 术语库异步加载，不阻塞 UI
    glossary.load().catch(() => { });
    // UI 立即就绪
    ui.init();
    // 正文里相对链接的点击（事件代理，见 file-manager.ts）
    fileManager.bindRelativeLinkClicks();
    document.getElementById('content-source').innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">${Icons.fileText({ size: 64 })}</div>
      <p style="font-size:18px;font-weight:500;color:var(--text-primary)">准备就绪</p>
      <p style="font-size:14px;color:var(--text-secondary);margin-top:4px">点击「打开文件夹」或「打开文件」开始阅读</p>
    </div>
  `;
    fileManager.renderHistory();
    // 系统文件关联 / 二次实例传递的文件（S5）。浏览器里没有桌面接口，跳过。
    if (window.api && window.api.app && typeof window.api.app.onOpenFile === 'function') {
        // 一次打开多个文件时会连着收到多条消息。逐个排队打开，
        // 否则几个文件同时读、同时打开，最后停在哪个文件上不确定。
        let openQueue = Promise.resolve();
        window.api.app.onOpenFile((filePath) => {
            document.body.classList.remove('is-empty');
            openQueue = openQueue
                .then(() => fileManager.openExternalFile(filePath))
                .catch(() => undefined);
        });
    }
});
//# sourceMappingURL=app.js.map