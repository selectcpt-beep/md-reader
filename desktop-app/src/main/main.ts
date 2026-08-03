// Electron 主进程入口
import { app, BrowserWindow, Menu, shell } from 'electron';
import * as path from 'path';
import { registerFsIpc, closeAllWatchers } from './ipc/fs';
import { registerAppIpc } from './ipc/app';
import { registerConfigIpc } from './ipc/config';
import { getConfigStore, getUserDataDir } from './services/config-store';
import { addAllowedRoot } from './utils/path';

// 高 DPI 支持（Windows）
app.commandLine.appendSwitch('high-dpi-support', '1');

// 便携版数据目录重定向（必须在 ready 前，让 config + localStorage 都落在 exe 同级 data/）
app.setPath('userData', getUserDataDir());

let mainWindow: BrowserWindow | null = null;
let pendingOpenFile: string | null = null;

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
    pendingOpenFile = filePath;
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
    if (pendingOpenFile) {
      win.webContents.send('open-file-external', pendingOpenFile);
      pendingOpenFile = null;
    }
  });
}

// 单实例锁：二次启动把参数透传给已存在实例
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_, argv) => {
    const filePath = argv.find(
      (a) =>
        a.endsWith('.md') || a.endsWith('.markdown') || a.endsWith('.txt')
    );
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    if (filePath) requestOpenFile(filePath);
  });

  app.whenReady().then(() => {
    registerFsIpc();
    registerAppIpc();
    registerConfigIpc();

    // 原生菜单（保留基本编辑/退出能力）
    Menu.setApplicationMenu(null);

    createWindow();

    // 首次启动即带文件参数（如系统文件关联双击打开）
    const firstFile = process.argv.find(
      (a) =>
        a.endsWith('.md') || a.endsWith('.markdown') || a.endsWith('.txt')
    );
    if (firstFile) requestOpenFile(firstFile);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
