// config IPC 处理器：配置读写
import { ipcMain } from 'electron';
import { getConfigStore } from '../services/config-store';

export function registerConfigIpc(): void {
  ipcMain.handle('config:get', async (): Promise<AppConfig> => {
    return getConfigStore().get();
  });

  ipcMain.handle('config:set', async (_, partial: Partial<AppConfig>): Promise<AppConfig> => {
    return getConfigStore().set(partial);
  });
}
