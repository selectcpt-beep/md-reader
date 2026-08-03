// app IPC 处理器：最近文件夹 / 版本 / 外部链接 / 退出
import { app, ipcMain, shell } from 'electron';
import { getRecentFolders, setRecentFolder } from '../services/recent-folders';

const HTTPS_ONLY = /^https:\/\//;

export function registerAppIpc(): void {
  ipcMain.handle('app:getRecentFolders', async (): Promise<string[]> => {
    return getRecentFolders();
  });

  ipcMain.handle('app:setRecentFolder', async (_, folderPath: string): Promise<string[]> => {
    return setRecentFolder(folderPath);
  });

  // 外部链接：仅允许 https，防 file:/javascript: 滥用
  ipcMain.handle('app:openExternal', async (_, url: string): Promise<void> => {
    if (typeof url !== 'string' || !HTTPS_ONLY.test(url)) {
      throw new Error('URL_BLOCKED');
    }
    await shell.openExternal(url);
  });

  ipcMain.handle('app:getVersion', async (): Promise<string> => {
    return app.getVersion();
  });

  ipcMain.handle('app:quit', async (): Promise<void> => {
    app.quit();
  });

  // 在资源管理器中显示文件
  ipcMain.handle('app:showInFolder', async (_, absPath: string): Promise<void> => {
    if (typeof absPath !== 'string' || !absPath) return;
    shell.showItemInFolder(absPath);
  });
}
