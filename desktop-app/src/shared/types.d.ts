// 共享类型定义（ambient global，三进程共用）
// 通过 tsconfig include 引入，无需 import

interface FileNode {
  id: string;
  absPath: string;
  relPath: string;
  name: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  children?: FileNode[];
  previewable: boolean;
}

interface ReadFileResult {
  content: string;
  size: number;
  mtimeMs: number;
}

type WatchEvent =
  | { type: 'change'; path: string; absPath: string }
  | { type: 'rename'; oldPath: string; newPath: string; absPath: string }
  | { type: 'error'; message: string };

interface AppConfig {
  theme: 'system' | 'light' | 'dark' | 'sepia';
  fontSize: 14 | 16 | 18;
  lineHeight: number;
  contentWidth: 'narrow' | 'comfort' | 'wide';
  recentFolders: string[];
  windowBounds: { x?: number; y?: number; width: number; height: number };
  fileAssociationsRegistered: boolean;
  autoCheckUpdates: boolean;
}

interface PickFolderResult {
  canceled: boolean;
  folderPath?: string;
}

interface WatchSetupResult {
  watchId: number;
}

// 预加载暴露给渲染进程的 API 表面
interface ElectronAPI {
  browser?: boolean;
  fs: {
    canWriteDisk?: boolean;
    pickFolder: () => Promise<PickFolderResult>;
    readDir: (absPath: string) => Promise<{ nodes: FileNode[] }>;
    readFile: (absPath: string) => Promise<ReadFileResult>;
    writeFile: (absPath: string, content: string) => Promise<{ size: number; mtimeMs: number }>;
    watch: (absPath: string, recursive: boolean) => Promise<WatchSetupResult>;
    unwatch: (watchId: number) => Promise<void>;
    onWatchEvent: (callback: (event: WatchEvent) => void) => () => void;
    readAppAsset: (relPath: string) => Promise<string>;
  };
  app: {
    getRecentFolders: () => Promise<string[]>;
    setRecentFolder: (folderPath: string) => Promise<void>;
    openExternal: (url: string) => Promise<void>;
    getVersion: () => Promise<string>;
    quit: () => Promise<void>;
    showInFolder: (absPath: string) => Promise<void>;
    onOpenFile: (callback: (filePath: string) => void) => () => void;
  };
  config: {
    get: () => Promise<AppConfig>;
    set: (partial: Partial<AppConfig>) => Promise<void>;
  };
}

// 渲染进程 window.api
interface Window {
  api: ElectronAPI;
}
