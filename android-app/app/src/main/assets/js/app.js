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
    document.getElementById('content-source').innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">${Icons.fileText({ size: 64 })}</div>
      <p style="font-size:18px;font-weight:500;color:var(--text-primary)">准备就绪</p>
      <p style="font-size:14px;color:var(--text-secondary);margin-top:4px">点击「打开文件夹」或「打开文件」开始阅读</p>
    </div>
  `;
    fileManager.renderHistory();
    // 退到后台/被系统回收前，把进度与阅读位置立刻写盘（之前延迟写，杀 App 就丢）
    const flushState = () => {
        try {
            storage.flush();
        }
        catch (e) { /* 忽略 */ }
    };
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden')
            flushState();
    });
    window.addEventListener('pagehide', flushState);
    window.addEventListener('blur', flushState);
    // 重启后自动恢复上次的文件清单与上次读的那篇（手机端不用每次重选文件夹）
    void fileManager.restoreLastWorkspace();
    // 系统文件关联 / 二次实例传递的文件（S5）
    window.api.app.onOpenFile((filePath) => {
        document.body.classList.remove('is-empty');
        void fileManager.openExternalFile(filePath);
    });
});
//# sourceMappingURL=app.js.map