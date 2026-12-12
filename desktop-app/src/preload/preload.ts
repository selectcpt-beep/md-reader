// 预加载脚本：安全桥接，仅暴露白名单 IPC
import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';

const api: ElectronAPI = {
  fs: {
    pickFolder: () => ipcRenderer.invoke('fs:pickFolder'),
    readDir: (absPath: string) => ipcRenderer.invoke('fs:readDir', absPath),
    readFile: (absPath: string) => ipcRenderer.invoke('fs:readFile', absPath),
    writeFile: (absPath: string, content: string) =>
      ipcRenderer.invoke('fs:writeFile', absPath, content),
    watch: (absPath: string, recursive: boolean) =>
      ipcRenderer.invoke('fs:watch', absPath, recursive),
    unwatch: (watchId: number) => ipcRenderer.invoke('fs:unwatch', watchId),
    readAppAsset: (relPath: string) => ipcRenderer.invoke('fs:readAppAsset', relPath),
    onWatchEvent: (callback: (event: WatchEvent) => void) => {
      const listener = (_event: IpcRendererEvent, payload: WatchEvent) => callback(payload);
      ipcRenderer.on('fs:watch-event', listener);
      return () => ipcRenderer.removeListener('fs:watch-event', listener);
    },
  },
  app: {
    getRecentFolders: () => ipcRenderer.invoke('app:getRecentFolders'),
    setRecentFolder: (folderPath: string) => ipcRenderer.invoke('app:setRecentFolder', folderPath),
    openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
    quit: () => ipcRenderer.invoke('app:quit'),
    showInFolder: (absPath: string) => ipcRenderer.invoke('app:showInFolder', absPath),
    onOpenFile: (callback: (filePath: string) => void) => {
      const listener = (_event: IpcRendererEvent, filePath: string) =>
        callback(filePath);
      ipcRenderer.on('open-file-external', listener);
      return () => ipcRenderer.removeListener('open-file-external', listener);
    },
  },
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    set: (partial) => ipcRenderer.invoke('config:set', partial),
  },
};

contextBridge.exposeInMainWorld('api', api);
