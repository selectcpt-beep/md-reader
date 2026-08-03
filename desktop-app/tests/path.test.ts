// 安全关键：路径校验逻辑单元测试
import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  addAllowedRoot,
  clearAllowedRoots,
  isAllowed,
  resolveSafePath,
  isPreviewable,
  isHidden,
  fileIdFor,
  buildFileNode,
} from '../src/main/utils/path';

let tmpRoot: string;

beforeEach(() => {
  clearAllowedRoots();
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-test-'));
  addAllowedRoot(tmpRoot);
});

describe('resolveSafePath', () => {
  it('允许访问已授权根目录内的文件', () => {
    const dir = path.join(tmpRoot, 'sub');
    fs.mkdirSync(dir);
    const target = path.join(dir, 'a.md');
    expect(resolveSafePath(target)).toBe(path.resolve(target));
  });

  it('允许访问根目录本身', () => {
    expect(resolveSafePath(tmpRoot)).toBe(path.resolve(tmpRoot));
  });

  it('拒绝根目录之外的文件', () => {
    expect(() => resolveSafePath(path.join(os.tmpdir(), 'outside.md'))).toThrow(
      'PATH_TRAVERSAL_BLOCKED'
    );
  });

  it('拒绝使用 .. 逃逸根目录', () => {
    const evil = path.join(tmpRoot, '..', '..', 'secret');
    expect(() => resolveSafePath(evil)).toThrow('PATH_TRAVERSAL_BLOCKED');
  });

  it('拒绝绝对路径形式：C:/docs/../secret', () => {
    // 不同盘符（Windows）
    const other = path.parse(tmpRoot);
    const evil = path.join(other.root + 'other', '..', 'secret');
    expect(() => resolveSafePath(evil)).toThrow('PATH_TRAVERSAL_BLOCKED');
  });

  it('未授权根目录时拒绝一切路径', () => {
    clearAllowedRoots();
    expect(() => resolveSafePath(tmpRoot)).toThrow('PATH_TRAVERSAL_BLOCKED');
  });
});

describe('isAllowed', () => {
  it('授权后返回 true', () => {
    expect(isAllowed(path.join(tmpRoot, 'x'))).toBe(true);
  });

  it('未授权目录返回 false', () => {
    expect(isAllowed(path.join(os.tmpdir(), 'x'))).toBe(false);
  });

  it('前缀相似但不同目录不误判', () => {
    // 若根是 C:\docs，C:\docs2 不应被放行
    const root = path.join(os.tmpdir(), 'docs');
    clearAllowedRoots();
    addAllowedRoot(root);
    expect(isAllowed(root + '2')).toBe(false);
  });
});

describe('isPreviewable', () => {
  it('识别 md/markdown/txt', () => {
    expect(isPreviewable('a.md')).toBe(true);
    expect(isPreviewable('b.MD')).toBe(true); // 大小写不敏感
    expect(isPreviewable('c.markdown')).toBe(true);
    expect(isPreviewable('d.txt')).toBe(true);
  });

  it('拒绝其他扩展名', () => {
    expect(isPreviewable('e.png')).toBe(false);
    expect(isPreviewable('f.pdf')).toBe(false);
    expect(isPreviewable('noext')).toBe(false);
  });
});

describe('isHidden', () => {
  it('点开头为隐藏', () => {
    expect(isHidden('.git')).toBe(true);
    expect(isHidden('.hidden.md')).toBe(true);
  });

  it('排除特殊目录名', () => {
    expect(isHidden('.')).toBe(false);
    expect(isHidden('..')).toBe(false);
  });

  it('普通文件非隐藏', () => {
    expect(isHidden('readme.md')).toBe(false);
  });
});

describe('fileIdFor', () => {
  it('同一路径返回稳定 id（分隔符统一）', () => {
    const a = fileIdFor('C:\\docs\\a.md');
    const b = fileIdFor('C:/docs/a.md');
    expect(a).toBe(b);
  });

  it('不同路径 id 不同', () => {
    expect(fileIdFor('C:/docs/a.md')).not.toBe(fileIdFor('C:/docs/b.md'));
  });
});

describe('buildFileNode', () => {
  it('构建目录节点', () => {
    const dir = path.join(tmpRoot, 'subdir');
    fs.mkdirSync(dir);
    const node = buildFileNode(tmpRoot, { name: 'subdir', isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false } as fs.Dirent);
    expect(node.isDir).toBe(true);
    expect(node.previewable).toBe(false);
    expect(node.absPath).toBe(path.join(tmpRoot, 'subdir'));
  });

  it('构建 md 文件节点且可预览', () => {
    const file = path.join(tmpRoot, 'note.md');
    fs.writeFileSync(file, '# hi');
    const node = buildFileNode(tmpRoot, { name: 'note.md', isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false } as fs.Dirent);
    expect(node.isDir).toBe(false);
    expect(node.previewable).toBe(true);
    expect(node.size).toBe(4);
    expect(node.mtimeMs).toBeGreaterThan(0);
  });

  it('非 md 文件不可预览', () => {
    const file = path.join(tmpRoot, 'img.png');
    fs.writeFileSync(file, 'x');
    const node = buildFileNode(tmpRoot, { name: 'img.png', isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false } as fs.Dirent);
    expect(node.previewable).toBe(false);
  });

  it('相对路径基于根目录', () => {
    const file = path.join(tmpRoot, 'note.md');
    fs.writeFileSync(file, 'x');
    const node = buildFileNode(tmpRoot, { name: 'note.md', isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false } as fs.Dirent);
    expect(node.relPath).toBe('note.md');
  });

  it('符号链接跟随目标取大小与时间', () => {
    const target = path.join(tmpRoot, 'real.md');
    fs.writeFileSync(target, 'hello');
    const link = path.join(tmpRoot, 'link.md');
    try {
      fs.symlinkSync(target, link);
    } catch {
      return; // 无权限创建符号链接的平台（部分 Windows 环境）跳过
    }
    const node = buildFileNode(tmpRoot, { name: 'link.md', isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true } as fs.Dirent);
    expect(node.isDir).toBe(false);
    expect(node.size).toBe(5);
    expect(node.mtimeMs).toBeGreaterThan(0);
  });
});
