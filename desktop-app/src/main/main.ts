// Electron 主进程入口
import { app, BrowserWindow, Menu, shell } from 'electron';
import * as path from 'path';
import { registerFsIpc, closeAllWatchers } from './ipc/fs';
import { registerAppIpc } from './ipc/app';
import { registerConfigIpc } from './ipc/config';
import { getConfigStore, getUserDataDir } from './services/config-store';
import { initAutoUpdate } from './services/updater';
import { addAllowedRoot } from './utils/path';

// 高 DPI 支持（Windows）
app.commandLine.appendSwitch('high-dpi-support', '1');

// 便携版数据目录重定向（必须在 ready 前，让 config + localStorage 都落在 exe 同级 data/）
app.setPath('userData', getUserDataDir());

let mainWindow: BrowserWindow | null = null;
// 窗口未就绪时排队的外部文件。macOS 上一次选多个文件打开会连着来好几个
// open-file 事件，所以用队列，不能只留最后一个。
const pendingOpenFiles: string[] = [];

function isSupportedFile(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt');
}

// 请求在阅读器中打开一个文件（窗口未就绪则排队）
function requestOpenFile(filePath: string): void {
  // 用户显式双击/右键打开 → 放行该文件所在目录
  try {
    addAllowedRoot(path.dirname(filePath));
  } catch {
    // 路径异常则忽略
  }
  if (mainWindow && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('open-file-external', filePath);
  } else {
    pendingOpenFiles.push(filePath);
  }
}

function createWindow(): void {
  const cfg = getConfigStore().get();
  const { width = 1200, height = 800, x, y } = cfg.windowBounds || {};

  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 800,
    minHeight: 600,
    title: 'MD Reader',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, '../preload/preload.js'),
    },
  });

  // 开发模式加载本地文件（避免 http 服务器复杂度）
  const rendererIndex = path.join(__dirname, '../renderer/index.html');
  mainWindow.loadFile(rendererIndex);

  // 所有外部链接走系统浏览器，禁止窗口内导航
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    // 应用无内部导航需求：禁止一切页面跳转，防止离开阅读器或被恶意重定向
    event.preventDefault();
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });

  mainWindow.on('close', () => {
    // 保存窗口位置
    if (mainWindow) {
      const bounds = mainWindow.getBounds();
      getConfigStore().set({ windowBounds: bounds });
    }
    closeAllWatchers();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // 窗口加载完成后投递排队中的外部文件
  const win = mainWindow;
  win.webContents.on('did-finish-load', () => {
    // 按到达顺序逐个投递，渲染层最后一个打开的就是最后收到的那个文件
    while (pendingOpenFiles.length > 0) {
      const next = pendingOpenFiles.shift() as string;
      win.webContents.send('open-file-external', next);
    }
  });
}

// 单实例锁：二次启动把参数透传给已存在实例
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_, argv) => {
    // 一次选多个文件时，参数里可能带多个文件，全部打开，不只取第一个
    const filePaths = argv.filter((a) => isSupportedFile(a));
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    for (const filePath of filePaths) requestOpenFile(filePath);
  });

  // macOS：Finder 双击、右键「打开方式」、拖到 Dock 图标上，系统都通过 open-file
  // 事件把文件路径交给程序，不放在 process.argv 里。冷启动时这个事件可能在
  // ready 之前就到，所以必须在 ready 之前注册；此时窗口还没有，requestOpenFile
  // 会先排进 pendingOpenFiles，等窗口加载完再由 did-finish-load 投递。
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (!filePath || !isSupportedFile(filePath)) return;
    // 关掉窗口后程序还在（macOS 习惯），这时再双击文件要先把窗口建回来
    if (app.isReady() && (!mainWindow || mainWindow.isDestroyed())) {
      createWindow();
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    requestOpenFile(filePath);
  });

  app.whenReady().then(() => {
    registerFsIpc();
    registerAppIpc();
    registerConfigIpc();

    // 原生菜单（保留基本编辑/退出能力）
    Menu.setApplicationMenu(null);

    createWindow();

    // 自动更新：打包版启动后静默检查，有新版才弹框（失败不打扰）
    initAutoUpdate(() => mainWindow);

    // 首次启动即带文件参数（如系统文件关联双击打开）
    // 启动参数里的文件按顺序全部打开，最后一个在前台
    for (const f of process.argv.filter((a) => isSupportedFile(a))) requestOpenFile(f);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
