// fs IPC 处理器：目录选择 / 读目录 / 读文件 / 目录监听
import * as fs from 'fs';
import * as path from 'path';
import { ipcMain, dialog, BrowserWindow } from 'electron';
import { buildFileNode, isHidden, resolveSafePath, addAllowedRoot } from '../utils/path';
import { decodeTextBytes } from '../utils/text-decode';

interface WatcherEntry {
  watcher: fs.FSWatcher;
  root: string;
}

const watchers = new Map<number, WatcherEntry>();
let watchIdSeq = 0;

function getMainWindow(): BrowserWindow | null {
  const win = BrowserWindow.getAllWindows()[0] || null;
  return win;
}

export function registerFsIpc(): void {
  // 原生目录选择对话框；用户确认后把目录加入允许根
  ipcMain.handle('fs:pickFolder', async (): Promise<{ canceled: boolean; folderPath?: string }> => {
    const win = getMainWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          properties: ['openDirectory'],
          title: '选择资料文件夹',
        })
      : await dialog.showOpenDialog({ properties: ['openDirectory'], title: '选择资料文件夹' });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const folderPath = result.filePaths[0];
    addAllowedRoot(folderPath);
    return { canceled: false, folderPath };
  });

  // 单层读目录（非递归），返回排序后的 FileNode[]
  ipcMain.handle('fs:readDir', async (_, absPath: string): Promise<{ nodes: FileNode[] }> => {
    const safePath = resolveSafePath(absPath);
    const entries = await fs.promises.readdir(safePath, { withFileTypes: true });
    const nodes = entries
      .filter((e) => !isHidden(e.name))
      .map((e) => buildFileNode(safePath, e));
    // 目录在前、文件在后；同类按名称排序
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    return { nodes };
  });

  // 读单个文件全文
  ipcMain.handle('fs:readFile', async (_, absPath: string): Promise<ReadFileResult> => {
    const safePath = resolveSafePath(absPath);
    const [bytes, stat] = await Promise.all([
      fs.promises.readFile(safePath),
      fs.promises.stat(safePath),
    ]);
    // UTF-8 解不开时按 GB18030/GBK 解码，避免中文乱码
    const content = decodeTextBytes(bytes);
    return { content, size: stat.size, mtimeMs: stat.mtimeMs };
  });

  // 写回 Markdown 正文（仅允许会话内已授权根目录）
  ipcMain.handle(
    'fs:writeFile',
    async (_, absPath: string, content: string): Promise<{ size: number; mtimeMs: number }> => {
      if (typeof content !== 'string') throw new Error('INVALID_CONTENT');
      const safePath = resolveSafePath(absPath);
      // 只允许写可预览的文本类文件，避免误写二进制
      const lower = safePath.toLowerCase();
      if (!(lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt'))) {
        throw new Error('WRITE_TYPE_BLOCKED');
      }
      await fs.promises.writeFile(safePath, content, 'utf-8');
      const stat = await fs.promises.stat(safePath);
      return { size: stat.size, mtimeMs: stat.mtimeMs };
    }
  );

  // 启动目录监听（递归），返回 watchId
  ipcMain.handle(
    'fs:watch',
    async (_, absPath: string, recursive: boolean): Promise<{ watchId: number }> => {
      const safePath = resolveSafePath(absPath);
      const watcher = fs.watch(safePath, { recursive }, (eventType, filename) => {
        if (!filename) return;
        const abs = path.join(safePath, filename.toString());
        const win = getMainWindow();
        win?.webContents.send('fs:watch-event', {
          type: eventType === 'rename' ? 'rename' : 'change',
          path: filename.toString(),
          absPath: abs,
        });
      });
      const id = ++watchIdSeq;
      watchers.set(id, { watcher, root: safePath });
      return { watchId: id };
    }
  );

  // 读应用自带资源（renderer 目录下，如 data/tech-terms.json）；相对路径白名单
  ipcMain.handle('fs:readAppAsset', async (_, relPath: string): Promise<string> => {
    const root = path.resolve(__dirname, '..', '..', 'renderer');
    const abs = path.resolve(root, relPath);
    if (!abs.startsWith(root + path.sep)) throw new Error('BLOCKED_ASSET_PATH');
    return await fs.promises.readFile(abs, 'utf-8');
  });

  // 取消目录监听
  ipcMain.handle('fs:unwatch', async (_, watchId: number): Promise<void> => {
    const entry = watchers.get(watchId);
    if (entry) {
      entry.watcher.close();
      watchers.delete(watchId);
    }
  });
}

// 清理所有监听（窗口关闭时调用）
export function closeAllWatchers(): void {
  for (const entry of watchers.values()) {
    try {
      entry.watcher.close();
    } catch {
      // 忽略关闭错误
    }
  }
  watchers.clear();
}
