// 截图脚本：启动 Electron 渲染层，构造演示数据，逐屏 capturePage 存 PNG
// 用法：node_modules/.bin/electron capture-screenshots.cjs <输出目录>
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const root = __dirname;
const outDir = process.argv[2] || path.join(root, 'docs', 'screenshots');
const sampleDir = path.join(root, '.screenshots-sample');

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(sampleDir, { recursive: true });

// ---------- 造一份像样的演示资料 ----------
const SAMPLE = {
  '产品需求文档.md': `# MD Reader 产品需求文档

## 技术栈

| 项 | 方案 |
|---|---|
| 框架 | Electron 31 + TypeScript |
| 安全 | DOMPurify + contextIsolation |

## 关键实现

\`\`\`ts
export function resolveSafePath(requested: string): string {
  const abs = path.resolve(requested);
  if (!isAllowed(abs)) throw new Error('PATH_TRAVERSAL_BLOCKED');
  return abs;
}
\`\`\`
`,
  '快速开始.md': `# 快速开始

## Windows

1. 下载 \`MD.Reader.Setup.0.1.0.exe\`
2. 运行安装包
3. 双击任意 \`.md\` 文件即可打开

## macOS

1. 下载 \`MD.Reader-0.1.0-universal.dmg\`
2. 拖入 Applications
3. 首次打开需在「系统偏好设置 → 安全性」中允许

## 快捷键

- \`Cmd/Ctrl + K\` 命令面板
- \`s\` 切换侧栏
- \`?\` 快捷键面板
`,
  '架构说明.md': `# 架构说明

\`\`\`
主进程 ──IPC(contextBridge)── 渲染进程
  │                            │
  ├ fs:readDir                ├ markdownParser
  ├ fs:readFile               ├ toc
  └ fs:watch                  └ cmdPalette
\`\`\`

主进程持有文件系统权限，渲染进程只拿到白名单桥。
`,
  '待办清单.md': `# 待办清单

- [x] 文件树 + 预览
- [x] 主题切换（浅色/深色/护眼/跟随系统）
- [x] 命令面板
- [ ] Windows 「打开方式」右键菜单真机复验
- [ ] macOS 签名与公证
`,
  'notes/会议纪要-2026-10-18.md': `# 会议纪要 2026-10-18

决定不开通 Apple Developer Program，DMG 不签名。
DMG 首次运行会被 Gatekeeper 拦截，README 如实标注。
`,
};
for (const [rel, body] of Object.entries(SAMPLE)) {
  const abs = path.join(sampleDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body, 'utf-8');
}

// ---------- 主进程最小实现（与 src/main/ipc/fs.ts 同语义） ----------
const allowedRoots = new Set([path.resolve(sampleDir)]);
function resolveSafe(p) {
  const abs = path.resolve(p);
  for (const r of allowedRoots) {
    if (abs === r || abs.startsWith(r + path.sep)) return abs;
  }
  throw new Error('PATH_TRAVERSAL_BLOCKED');
}
function isPreviewable(name) {
  const l = name.toLowerCase();
  return l.endsWith('.md') || l.endsWith('.markdown') || l.endsWith('.txt');
}

ipcMain.handle('fs:pickFolder', async () => ({ canceled: false, folderPath: sampleDir }));
ipcMain.handle('fs:readDir', async (_e, absPath) => {
  const safe = resolveSafe(absPath);
  const entries = await fs.promises.readdir(safe, { withFileTypes: true });
  const nodes = entries
    .filter((e) => !(e.name.startsWith('.') && e.name !== '.' && e.name !== '..'))
    .map((e) => {
      const abs = path.join(safe, e.name);
      let size = 0;
      let mtimeMs = 0;
      try {
        const st = fs.statSync(abs);
        size = st.size;
        mtimeMs = st.mtimeMs;
      } catch {}
      return {
        id: abs,
        absPath: abs,
        relPath: path.relative(safe, abs),
        name: e.name,
        isDir: e.isDirectory(),
        size,
        mtimeMs,
        previewable: !e.isDirectory() && isPreviewable(e.name),
      };
    })
    .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, 'zh-CN')));
  return { nodes };
});
ipcMain.handle('fs:readFile', async (_e, absPath) => {
  const safe = resolveSafe(absPath);
  const [content, stat] = await Promise.all([
    fs.promises.readFile(safe, 'utf-8'),
    fs.promises.stat(safe),
  ]);
  return { content, size: stat.size, mtimeMs: stat.mtimeMs };
});
ipcMain.handle('fs:watch', async () => ({ watchId: 1 }));
ipcMain.handle('fs:unwatch', async () => ({ ok: true }));
ipcMain.handle('app:getRecentFolders', async () => []);
ipcMain.handle('app:setRecentFolder', async () => ({ ok: true }));
ipcMain.handle('app:openExternal', async () => ({ ok: true }));
ipcMain.handle('app:getVersion', async () => '0.1.0');
ipcMain.handle('app:quit', async () => ({ ok: true }));
ipcMain.handle('app:showInFolder', async () => ({ ok: true }));
ipcMain.handle('config:get', async () => ({
  theme: 'light',
  fontSize: 16,
  lineHeight: 1.6,
  contentWidth: 'comfort',
  recentFolders: [],
  windowBounds: { width: 1280, height: 800 },
}));
ipcMain.handle('config:set', async (p) => ({ ok: true, ...p }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: true,
    title: 'MD Reader',
    backgroundColor: '#ffffff',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(root, 'dist/preload/preload.js'),
    },
  });

  const logs = [];
  win.webContents.on('console-message', (_e, level, message) => {
    logs.push(`[renderer:${level}] ${message}`);
  });

  await win.loadFile(path.join(root, 'dist/renderer/index.html'));
  await sleep(1500);

  // 复位状态：localStorage 跨运行持久化，会继承上一轮保存的主题，必须先清
  await win.webContents.executeJavaScript(`(() => {
    localStorage.clear();
    ui.applyTheme('light');
    ui.saveConfig();
  })()`);
  await sleep(300);

  // 载入演示文件夹 → 文件树 + 预览（打开含表格+代码块的需求文档，演示效果最强）
  const loaded = await win.webContents.executeJavaScript(`(async () => {
    const files = await fileManager['scanDir'](${JSON.stringify(sampleDir)}, ${JSON.stringify(sampleDir)}, 0);
    fileManager.files = files;
    fileManager.rootPath = ${JSON.stringify(sampleDir)};
    fileManager.renderFileTree();
    const idx = files.findIndex(f => f.name === '产品需求文档.md');
    await fileManager.openFile(idx >= 0 ? idx : 0);
    await new Promise(r => setTimeout(r, 400));
    return {
      count: files.length,
      tree: document.querySelectorAll('#file-tree .file-item').length,
      filename: document.getElementById('current-filename').textContent,
      h1: (document.getElementById('content-source').innerHTML || '').includes('<h1'),
      code: (document.getElementById('content-source').innerHTML || '').includes('hljs'),
    };
  })()`);
  console.log('[load]', JSON.stringify(loaded));
  if (!loaded.h1) console.log('[WARN] 预览未渲染出 h1');

  const shots = [];
  async function shoot(name, expectTheme) {
    // 校验：截图时 body 的主题 class 必须与预期一致，否则这张图是废的
    const bodyClass = await win.webContents.executeJavaScript(`document.body.className`);
    const applied = /theme-(dark|sepia)/.exec(bodyClass || '');
    const actual = applied ? applied[1] : 'light';
    if (expectTheme && actual !== expectTheme) {
      console.log(`[MISMATCH] ${name} 期望主题=${expectTheme} 实际=${actual}（bodyClass=${bodyClass}）`);
    }
    await sleep(500);
    const img = await win.webContents.capturePage();
    const file = path.join(outDir, name);
    fs.writeFileSync(file, img.toPNG());
    const sz = fs.statSync(file).size;
    shots.push({ name, theme: actual, bytes: sz });
    console.log('[shot]', name, 'theme=' + actual, sz, 'bytes');
  }

  // 1) 主界面：文件树 + 预览（浅色）
  await shoot('01-main-interface.png', 'light');

  // 2) 主题切换：深色
  await win.webContents.executeJavaScript(`(() => { ui.applyTheme('dark'); ui.saveConfig(); })()`);
  await sleep(400);
  await shoot('02-theme-dark.png', 'dark');

  // 3) 主题切换：护眼
  await win.webContents.executeJavaScript(`(() => { ui.applyTheme('sepia'); ui.saveConfig(); })()`);
  await sleep(400);
  await shoot('03-theme-sepia.png', 'sepia');

  // 4) 命令面板（深色底，回到 dark 更能看清面板）
  await win.webContents.executeJavaScript(`(() => { ui.applyTheme('dark'); ui.saveConfig(); })()`);
  await sleep(300);
  const cmdk = await win.webContents.executeJavaScript(`(async () => {
    cmdPalette.open();
    await new Promise(r => setTimeout(r, 300));
    const input = document.getElementById('cmdk-input');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
    return {
      open: !document.getElementById('cmdk').classList.contains('hidden'),
      items: document.querySelectorAll('#cmdk-list .cmdk-item').length,
      groups: document.querySelectorAll('#cmdk-list .cmdk-group').length,
    };
  })()`);
  console.log('[cmdk]', JSON.stringify(cmdk));
  await shoot('04-command-palette.png', 'dark');

  // 5) 命令面板带查询词（更真实）
  await win.webContents.executeJavaScript(`(async () => {
    const input = document.getElementById('cmdk-input');
    input.value = '主题';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 250));
    return document.querySelectorAll('#cmdk-list .cmdk-item').length;
  })()`);
  await sleep(300);
  await shoot('05-command-palette-search.png', 'dark');

  // 6) 快捷键面板
  await win.webContents.executeJavaScript(`(async () => {
    cmdPalette.close();
    document.getElementById('shortcuts-modal').classList.remove('hidden');
    await new Promise(r => setTimeout(r, 250));
  })()`);
  await shoot('06-shortcuts.png', 'dark');

  console.log('[summary]', JSON.stringify(shots, null, 2));
  console.log('[renderer-logs]', logs.slice(-8).join('\n'));
  app.exit(0);
}).catch((e) => {
  console.error('[FATAL]', e);
  app.exit(1);
});
