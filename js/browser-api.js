"use strict";
// 浏览器里没有 Electron 预加载脚本。补一个空接口，避免启动时报错。
// 桌面版会先注入真正的 window.api，这里不覆盖。
(function () {
    if (window.api)
        return;
    window.api = {
        browser: true,
        fs: {
            canWriteDisk: false,
            pickFolder: async () => ({ canceled: true }),
            readDir: async () => ({ nodes: [] }),
            readFile: async () => { throw new Error('浏览器里请用「打开文件」选择本地文件'); },
            writeFile: async () => { throw new Error('浏览器不能直接写回磁盘'); },
            watch: async () => ({ watchId: 0 }),
            unwatch: async () => ({ ok: true }),
            readAppAsset: async (relPath) => {
                const res = await fetch(relPath);
                if (!res.ok)
                    throw new Error('HTTP ' + res.status);
                return res.text();
            },
            onWatchEvent: () => () => { },
        },
        app: {
            getRecentFolders: async () => [],
            setRecentFolder: async () => ({ ok: true }),
            openExternal: async (url) => { window.open(url, '_blank', 'noopener'); return { ok: true }; },
            getVersion: async () => 'browser',
            quit: async () => ({ ok: true }),
            showInFolder: async () => ({ ok: false }),
            onOpenFile: () => () => { },
        },
        config: {
            get: async () => ({}),
            set: async () => ({ ok: true }),
        },
    };
})();
//# sourceMappingURL=browser-api.js.map