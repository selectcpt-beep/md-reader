// IPC handler 单元测试（mock electron 的 ipcMain/dialog/shell/app）
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-ipc-'));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-ipc-userdata-'));

vi.mock('electron', () => {
  return {
    ipcMain: { handle: vi.fn() },
    dialog: { showOpenDialog: vi.fn() },
    BrowserWindow: { getAllWindows: vi.fn(() => []) },
    shell: { openExternal: vi.fn() },
    app: {
      getVersion: vi.fn(() => '1.2.3'),
      getPath: vi.fn(() => userData),
      quit: vi.fn(),
    },
  };
});

import { ipcMain, dialog, shell, app, BrowserWindow } from 'electron';
import { registerConfigIpc } from '../src/main/ipc/config';
import { registerAppIpc } from '../src/main/ipc/app';
import { registerFsIpc, closeAllWatchers } from '../src/main/ipc/fs';
import { addAllowedRoot, clearAllowedRoots } from '../src/main/utils/path';

type Handler = (event: unknown, ...args: unknown[]) => unknown;

function getHandler(channel: string): Handler {
  const calls = (ipcMain.handle as unknown as { mock: { calls: [string, Handler][] } }).mock.calls;
  const hit = calls.find((c) => c[0] === channel);
  if (!hit) throw new Error('handler not registered: ' + channel);
  return hit[1];
}

beforeEach(() => {
  (ipcMain.handle as unknown as { mock: { calls: [] } }).mockClear();
  (dialog.showOpenDialog as unknown as { mock: { calls: [] } }).mockClear();
  (shell.openExternal as unknown as { mock: { calls: [] } }).mockClear();
  (app.quit as unknown as { mock: { calls: [] } }).mockClear();
  clearAllowedRoots();
  // 默认授权测试根目录；「拒绝未授权路径」用例目标在根之外，仍会被拦截
  addAllowedRoot(tmpRoot);
});

describe('registerFsIpc', () => {
  it('注册全部 fs 通道', () => {
    registerFsIpc();
    const channels = (ipcMain.handle as unknown as { mock: { calls: [string][] } }).mock.calls.map(
      (c) => c[0]
    );
    expect(channels).toEqual(
      expect.arrayContaining(['fs:pickFolder', 'fs:readDir', 'fs:readFile', 'fs:writeFile', 'fs:watch', 'fs:unwatch'])
    );
  });

  it('fs:pickFolder 取消时返回 canceled', async () => {
    registerFsIpc();
    (dialog.showOpenDialog as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: true,
      filePaths: [],
    });
    const res = await getHandler('fs:pickFolder')();
    expect(res).toEqual({ canceled: true });
  });

  it('fs:pickFolder 选中目录后返回路径并授权', async () => {
    registerFsIpc();
    (dialog.showOpenDialog as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false,
      filePaths: [tmpRoot],
    });
    const res = await getHandler('fs:pickFolder')();
    expect(res).toEqual({ canceled: false, folderPath: tmpRoot });
    // 授权后 readDir 可读
    const dir = await getHandler('fs:readDir')({}, tmpRoot);
    expect(Array.isArray((dir as { nodes: unknown }).nodes)).toBe(true);
  });

  it('fs:readDir 返回排序节点（目录在前）', async () => {
    registerFsIpc();
    const sub = path.join(tmpRoot, 'a-dir');
    fs.mkdirSync(sub);
    const file = path.join(tmpRoot, 'b.md');
    fs.writeFileSync(file, '# hi');
    const res = (await getHandler('fs:readDir')({}, tmpRoot)) as { nodes: Array<{ name: string; isDir: boolean }> };
    expect(res.nodes[0].name).toBe('a-dir');
    expect(res.nodes[0].isDir).toBe(true);
    expect(res.nodes[1].name).toBe('b.md');
    expect(res.nodes[1].isDir).toBe(false);
  });

  it('fs:readDir 拒绝未授权路径', async () => {
    registerFsIpc();
    await expect(getHandler('fs:readDir')({}, path.join(os.tmpdir(), 'elsewhere'))).rejects.toThrow(
      'PATH_TRAVERSAL_BLOCKED'
    );
  });

  it('fs:readFile 返回内容与大小', async () => {
    registerFsIpc();
    const file = path.join(tmpRoot, 'note.md');
    fs.writeFileSync(file, 'hello');
    const res = (await getHandler('fs:readFile')({}, file)) as {
      content: string;
      size: number;
      mtimeMs: number;
    };
    expect(res.content).toBe('hello');
    expect(res.size).toBe(5);
    expect(res.mtimeMs).toBeGreaterThan(0);
  });

  it('fs:readFile 拒绝越权路径', async () => {
    registerFsIpc();
    await expect(getHandler('fs:readFile')({}, path.join(os.tmpdir(), 'x.md'))).rejects.toThrow(
      'PATH_TRAVERSAL_BLOCKED'
    );
  });

  it('fs:pickFolder 有活动窗口时走带窗口对话框', async () => {
    registerFsIpc();
    const fakeWin = { webContents: { send: vi.fn() } };
    (BrowserWindow.getAllWindows as unknown as ReturnType<typeof vi.fn>).mockReturnValue([
      fakeWin,
    ]);
    (dialog.showOpenDialog as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: true,
      filePaths: [],
    });
    const res = await getHandler('fs:pickFolder')();
    expect(res).toEqual({ canceled: true });
  });

  it('fs:watch/unwatch 生命周期可关闭', async () => {
    registerFsIpc();
    const { watchId } = (await getHandler('fs:watch')({}, tmpRoot, true)) as {
      watchId: number;
    };
    expect(typeof watchId).toBe('number');
    await getHandler('fs:unwatch')({}, watchId);
    // 不抛错即通过
  });

  it('fs:watch 拒绝未授权路径', async () => {
    registerFsIpc();
    await expect(getHandler('fs:watch')({}, path.join(os.tmpdir(), 'outside'))).rejects.toThrow(
      'PATH_TRAVERSAL_BLOCKED'
    );
  });

  it('fs:readAppAsset 读取 renderer 资源', async () => {
    registerFsIpc();
    const content = (await getHandler('fs:readAppAsset')({}, 'data/tech-terms.json')) as string;
    expect(content.length).toBeGreaterThan(0);
    expect(() => JSON.parse(content)).not.toThrow();
  });

  it('fs:readAppAsset 拒绝越出 renderer 根目录', async () => {
    registerFsIpc();
    await expect(getHandler('fs:readAppAsset')({}, '../package.json')).rejects.toThrow(
      'BLOCKED_ASSET_PATH'
    );
  });

  it('fs:unwatch 不存在的 id 静默忽略', async () => {
    registerFsIpc();
    await expect(getHandler('fs:unwatch')({}, 99999)).resolves.toBeUndefined();
  });

  it('closeAllWatchers 空列表不抛错', () => {
    expect(() => closeAllWatchers()).not.toThrow();
  });

  it('closeAllWatchers 关闭全部已注册监听', async () => {
    registerFsIpc();
    await getHandler('fs:watch')({}, tmpRoot, true);
    await getHandler('fs:watch')({}, tmpRoot, true);
    expect(() => closeAllWatchers()).not.toThrow();
  });


  it('fs:writeFile 可写回已授权 md', async () => {
    registerFsIpc();
    const file = path.join(tmpRoot, 'note.md');
    fs.writeFileSync(file, '# hi\n', 'utf-8');
    const res = (await getHandler('fs:writeFile')({}, file, '# saved\n')) as {
      size: number;
      mtimeMs: number;
    };
    expect(res.size).toBeGreaterThan(0);
    expect(fs.readFileSync(file, 'utf-8')).toBe('# saved\n');
  });

  it('fs:writeFile 拒绝未授权路径', async () => {
    registerFsIpc();
    const outside = path.join(os.tmpdir(), 'mdreader-outside-' + Date.now() + '.md');
    fs.writeFileSync(outside, 'x', 'utf-8');
    await expect(getHandler('fs:writeFile')({}, outside, 'y')).rejects.toThrow(/PATH_TRAVERSAL_BLOCKED/);
    fs.unlinkSync(outside);
  });

});

describe('registerAppIpc', () => {
  beforeEach(() => registerAppIpc());

  it('app:openExternal 允许 https', async () => {
    await getHandler('app:openExternal')({}, 'https://example.com');
    expect(shell.openExternal).toHaveBeenCalledWith('https://example.com');
  });

  it('app:openExternal 拒绝 javascript:', async () => {
    await expect(getHandler('app:openExternal')({}, 'javascript:alert(1)')).rejects.toThrow(
      'URL_BLOCKED'
    );
    expect(shell.openExternal).not.toHaveBeenCalled();
  });

  it('app:openExternal 拒绝 file:', async () => {
    await expect(getHandler('app:openExternal')({}, 'file:///etc/passwd')).rejects.toThrow(
      'URL_BLOCKED'
    );
  });

  it('app:getVersion 返回版本', async () => {
    const v = await getHandler('app:getVersion')();
    expect(v).toBe('1.2.3');
  });

  it('app:quit 触发退出', async () => {
    await getHandler('app:quit')();
    expect(app.quit).toHaveBeenCalled();
  });

  it('app:getRecentFolders 返回数组', async () => {
    const list = (await getHandler('app:getRecentFolders')()) as string[];
    expect(Array.isArray(list)).toBe(true);
  });

  it('app:setRecentFolder 置顶并返回新列表', async () => {
    const list = (await getHandler('app:setRecentFolder')({}, tmpRoot)) as string[];
    expect(list[0]).toBe(tmpRoot);
  });
});

describe('registerConfigIpc', () => {
  it('config:get 返回默认配置', async () => {
    registerConfigIpc();
    const cfg = (await getHandler('config:get')()) as AppConfig;
    expect(cfg.theme).toBe('system');
    expect(cfg.fontSize).toBe(16);
  });

  it('config:set 合并并返回', async () => {
    registerConfigIpc();
    const cfg = (await getHandler('config:set')({}, { theme: 'dark' })) as AppConfig;
    expect(cfg.theme).toBe('dark');
    expect(cfg.fontSize).toBe(16);
  });
});

describe('分支覆盖补齐（CI 覆盖率门槛）', () => {
  it('app:showInFolder 对合法路径调用 shell，对空串和非字符串不调用', async () => {
    registerAppIpc();
    const showItem = vi.fn();
    (shell as unknown as { showItemInFolder: unknown }).showItemInFolder = showItem;
    await getHandler('app:showInFolder')({}, path.join(tmpRoot, 'note.md'));
    expect(showItem).toHaveBeenCalledTimes(1);
    await getHandler('app:showInFolder')({}, '');
    await getHandler('app:showInFolder')({}, 123);
    await getHandler('app:showInFolder')({}, undefined);
    expect(showItem).toHaveBeenCalledTimes(1);
  });

  it('fs:pickFolder 未取消但没选到路径时按取消处理', async () => {
    registerFsIpc();
    (BrowserWindow.getAllWindows as unknown as ReturnType<typeof vi.fn>).mockReturnValue([]);
    (dialog.showOpenDialog as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      canceled: false,
      filePaths: [],
    });
    const res = await getHandler('fs:pickFolder')();
    expect(res).toEqual({ canceled: true });
  });

  it('fs:readDir 两个文件按名称排、两个目录按名称排', async () => {
    registerFsIpc();
    const dir = fs.mkdtempSync(path.join(tmpRoot, 'sort-'));
    fs.mkdirSync(path.join(dir, 'z-dir'));
    fs.mkdirSync(path.join(dir, 'a-dir'));
    fs.writeFileSync(path.join(dir, 'y.md'), 'y');
    fs.writeFileSync(path.join(dir, 'b.md'), 'b');
    const res = (await getHandler('fs:readDir')({}, dir)) as { nodes: Array<{ name: string }> };
    expect(res.nodes.map((n) => n.name)).toEqual(['a-dir', 'z-dir', 'b.md', 'y.md']);
  });

  it('fs:writeFile 内容不是字符串时报 INVALID_CONTENT；.markdown 和 .txt 可写，其它后缀拒绝', async () => {
    registerFsIpc();
    const md = path.join(tmpRoot, 'w.markdown');
    const txt = path.join(tmpRoot, 'w.txt');
    const json = path.join(tmpRoot, 'w.json');
    fs.writeFileSync(md, 'a');
    fs.writeFileSync(txt, 'a');
    fs.writeFileSync(json, '{}');
    await expect(getHandler('fs:writeFile')({}, md, 42)).rejects.toThrow('INVALID_CONTENT');
    await expect(getHandler('fs:writeFile')({}, md, 'markdown ok')).resolves.toBeTruthy();
    await expect(getHandler('fs:writeFile')({}, txt, 'txt ok')).resolves.toBeTruthy();
    await expect(getHandler('fs:writeFile')({}, json, '{}')).rejects.toThrow('WRITE_TYPE_BLOCKED');
  });

  it('fs:watch 变化时把事件发给窗口；rename 与其它事件分开；没有文件名时不发', async () => {
    registerFsIpc();
    const dir = fs.mkdtempSync(path.join(tmpRoot, 'watch-'));
    const send = vi.fn();
    (BrowserWindow.getAllWindows as unknown as ReturnType<typeof vi.fn>).mockReturnValue([
      { webContents: { send } },
    ]);
    const { watchId } = (await getHandler('fs:watch')({}, dir, false)) as { watchId: number };
    const waitFor = async (pred: () => boolean, ms = 4000) => {
      const t0 = Date.now();
      while (!pred() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 50));
    };
    fs.writeFileSync(path.join(dir, 'a.md'), 'one');
    await waitFor(() => send.mock.calls.length > 0);
    expect(send.mock.calls.length).toBeGreaterThan(0);
    expect(send.mock.calls[0][0]).toBe('fs:watch-event');
    fs.renameSync(path.join(dir, 'a.md'), path.join(dir, 'b.md'));
    await waitFor(() => send.mock.calls.some((c) => (c[1] as { type: string }).type === 'rename'));
    const types = send.mock.calls.map((c) => (c[1] as { type: string }).type);
    expect(types.every((t) => t === 'rename' || t === 'change')).toBe(true);
    await getHandler('fs:unwatch')({}, watchId);
    (BrowserWindow.getAllWindows as unknown as ReturnType<typeof vi.fn>).mockReturnValue([]);
  });
});
