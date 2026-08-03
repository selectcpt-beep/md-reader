// 配置存储与最近文件夹单元测试（mock electron）
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// ---- mock electron ----
const mockUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-cfg-'));
const mockExeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-exe-'));

vi.mock('electron', () => ({
  app: {
    getPath: () => mockUserData,
  },
}));

import { ConfigStore, getConfigStore, getUserDataDir } from '../src/main/services/config-store';
import { getRecentFolders, setRecentFolder } from '../src/main/services/recent-folders';

describe('getUserDataDir', () => {
  it('非便携模式使用 userData', () => {
    expect(getUserDataDir()).toBe(mockUserData);
  });

  it('argv 含 --portable 时数据落 exe 同级 data/', () => {
    const envBackup = process.env.PORTABLE_EXECUTABLE_FILE;
    const argvBackup = process.argv;
    try {
      delete process.env.PORTABLE_EXECUTABLE_FILE;
      process.argv = [...argvBackup, '--portable'];
      expect(getUserDataDir()).toBe(path.join(path.dirname(mockUserData), 'data'));
    } finally {
      if (envBackup === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE;
      else process.env.PORTABLE_EXECUTABLE_FILE = envBackup;
      process.argv = argvBackup;
    }
  });
});

describe('ConfigStore', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('返回默认配置（首次运行）', () => {
    const store = new ConfigStore();
    const cfg = store.get();
    expect(cfg.theme).toBe('system');
    expect(cfg.fontSize).toBe(16);
    expect(cfg.recentFolders).toEqual([]);
    expect(cfg.autoCheckUpdates).toBe(true);
  });

  it('set 后合并并持久化', () => {
    const store = new ConfigStore();
    store.set({ theme: 'dark', fontSize: 18 });
    const cfg = store.get();
    expect(cfg.theme).toBe('dark');
    expect(cfg.fontSize).toBe(18);
    // 其他字段保留默认
    expect(cfg.contentWidth).toBe('comfort');
  });

  it('持久化到磁盘，新实例可读回', () => {
    const s1 = new ConfigStore();
    s1.set({ theme: 'sepia', windowBounds: { width: 999, height: 700 } });

    const s2 = new ConfigStore();
    const cfg = s2.get();
    expect(cfg.theme).toBe('sepia');
    expect(cfg.windowBounds).toEqual({ width: 999, height: 700 });
  });

  it('损坏的 JSON 回退默认值', () => {
    fs.writeFileSync(path.join(mockUserData, 'config.json'), '{invalid json');
    const store = new ConfigStore();
    expect(store.get().theme).toBe('system');
  });

  it('写入失败时静默降级不抛错', () => {
    const store = new ConfigStore();
    const cfgPath = path.join(mockUserData, 'config.json');
    fs.writeFileSync(cfgPath, '{}');
    fs.chmodSync(cfgPath, 0o444); // 只读 → writeFileSync 必失败
    try {
      expect(() => store.set({ theme: 'dark' })).not.toThrow();
    } finally {
      fs.chmodSync(cfgPath, 0o644);
    }
  });
});

describe('recent-folders', () => {
  it('置顶并去重', () => {
    const store = new ConfigStore();
    store.set({ recentFolders: [] });
    setRecentFolder('/a');
    setRecentFolder('/b');
    setRecentFolder('/a'); // 再次打开 a 应置顶
    const list = getRecentFolders();
    expect(list[0]).toBe('/a');
    expect(list).toEqual(['/a', '/b']);
  });

  it('超过 10 个时淘汰最旧', () => {
    const store = new ConfigStore();
    store.set({ recentFolders: [] });
    for (let i = 1; i <= 12; i++) setRecentFolder('/dir' + i);
    const list = getRecentFolders();
    expect(list.length).toBe(10);
    expect(list[0]).toBe('/dir12');
  });

  it('recentFolders 为 undefined 时兜底空数组', () => {
    getConfigStore().set({ recentFolders: undefined as unknown as string[] });
    expect(getRecentFolders()).toEqual([]);
    setRecentFolder('/x');
    expect(getRecentFolders()[0]).toBe('/x');
  });
});
