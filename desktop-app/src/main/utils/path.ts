// 主进程路径校验工具
import * as path from 'path';
import * as fs from 'fs';

// 允许读取的根目录集合（用户显式选择过、且本次会话内授权的目录）
const allowedRoots = new Set<string>();

export function addAllowedRoot(root: string): void {
  allowedRoots.add(path.resolve(root));
}

export function clearAllowedRoots(): void {
  allowedRoots.clear();
}

export function isAllowed(absPath: string): boolean {
  const resolved = path.resolve(absPath);
  for (const root of allowedRoots) {
    if (resolved === root || resolved.startsWith(root + path.sep)) {
      return true;
    }
  }
  return false;
}

// 所有 fs IPC 入口统一调用：解析并校验，非法路径抛错
export function resolveSafePath(requested: string): string {
  const abs = path.resolve(requested);
  if (!isAllowed(abs)) {
    throw new Error('PATH_TRAVERSAL_BLOCKED');
  }
  return abs;
}

// 判断文件是否可预览（md/markdown/txt）
export function isPreviewable(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt');
}

// 判断是否为隐藏文件/目录（点开头）
export function isHidden(name: string): boolean {
  return name.startsWith('.') && name !== '.' && name !== '..';
}

// 生成稳定 id（路径哈希，避免依赖 UUID 库）
export function fileIdFor(absPath: string): string {
  // 简化实现：直接返回标准化后的路径（对同一文件始终稳定）
  return path.resolve(absPath).replace(/\\/g, '/');
}

// 构建单个 FileNode（非递归）
export function buildFileNode(absRoot: string, dirent: fs.Dirent): {
  id: string;
  absPath: string;
  relPath: string;
  name: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  previewable: boolean;
} {
  const absPath = path.join(absRoot, dirent.name);
  const stat = dirent.isSymbolicLink()
    ? fs.statSync(absPath, { throwIfNoEntry: false })
    : undefined;

  const isDir = dirent.isDirectory() || (stat?.isDirectory() ?? false);
  let size = 0;
  let mtimeMs = 0;
  if (stat) {
    size = stat.size;
    mtimeMs = stat.mtimeMs;
  } else if (dirent.isFile()) {
    try {
      const s = fs.statSync(absPath);
      size = s.size;
      mtimeMs = s.mtimeMs;
    } catch {
      // 无权限或已删除，保持默认值
    }
  }

  return {
    id: fileIdFor(absPath),
    absPath,
    relPath: path.relative(absRoot, absPath),
    name: dirent.name,
    isDir,
    size,
    mtimeMs,
    previewable: !isDir && isPreviewable(dirent.name),
  };
}
