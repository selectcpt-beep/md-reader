// 自动更新服务单元测试（mock electron 与 electron-updater）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const handlers = new Map<string, (arg?: unknown) => void>();
const mockAutoUpdater = {
  autoDownload: true,
  autoInstallOnAppQuit: true,
  on: vi.fn((event: string, cb: (arg?: unknown) => void) => {
    handlers.set(event, cb);
  }),
  checkForUpdates: vi.fn(async () => null),
  downloadUpdate: vi.fn(async () => []),
  quitAndInstall: vi.fn(),
};
const mockApp = { isPackaged: true, getVersion: () => '0.1.3' };
const mockDialog = {
  showMessageBox: vi.fn(async () => ({ response: 0 })),
};
const mockShell = { openExternal: vi.fn(async () => undefined) };

vi.mock('electron', () => ({
  app: mockApp,
  dialog: mockDialog,
  shell: mockShell,
}));
vi.mock('electron-updater', () => ({ autoUpdater: mockAutoUpdater }));

async function loadUpdater() {
  vi.resetModules();
  handlers.clear();
  return import('../src/main/services/updater');
}

describe('initAutoUpdate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockApp.isPackaged = true;
    mockAutoUpdater.autoDownload = true;
    mockAutoUpdater.autoInstallOnAppQuit = true;
    mockAutoUpdater.on.mockClear();
    mockAutoUpdater.checkForUpdates.mockClear();
    mockAutoUpdater.downloadUpdate.mockClear();
    mockAutoUpdater.quitAndInstall.mockClear();
    mockDialog.showMessageBox.mockClear();
    mockDialog.showMessageBox.mockResolvedValue({ response: 0 });
    mockShell.openExternal.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('未打包（dev）时不检查更新', async () => {
    mockApp.isPackaged = false;
    const { initAutoUpdate } = await loadUpdater();
    initAutoUpdate(() => null);
    await vi.advanceTimersByTimeAsync(10000);
    expect(mockAutoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(mockAutoUpdater.on).not.toHaveBeenCalled();
  });

  it('打包版启动延迟后检查，且不自动下载', async () => {
    const { initAutoUpdate } = await loadUpdater();
    initAutoUpdate(() => null);
    expect(mockAutoUpdater.autoDownload).toBe(false);
    expect(mockAutoUpdater.autoInstallOnAppQuit).toBe(false);
    expect(mockAutoUpdater.checkForUpdates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mockAutoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('重复调用只检查一次', async () => {
    const { initAutoUpdate } = await loadUpdater();
    initAutoUpdate(() => null);
    initAutoUpdate(() => null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mockAutoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('检查失败静默：error 事件不弹框', async () => {
    const { initAutoUpdate } = await loadUpdater();
    initAutoUpdate(() => null);
    handlers.get('error')?.(new Error('network down'));
    expect(mockDialog.showMessageBox).not.toHaveBeenCalled();
  });

  it('有新版时弹框，用户确认后按平台处理', async () => {
    const { initAutoUpdate, RELEASES_LATEST_URL } = await loadUpdater();
    initAutoUpdate(() => null);
    handlers.get('update-available')?.({ version: '0.2.0' });
    await vi.advanceTimersByTimeAsync(0);
    expect(mockDialog.showMessageBox).toHaveBeenCalledTimes(1);
    if (process.platform === 'darwin') {
      // mac 未签名：引导手动下载，不走 downloadUpdate
      expect(mockShell.openExternal).toHaveBeenCalledWith(RELEASES_LATEST_URL);
      expect(mockAutoUpdater.downloadUpdate).not.toHaveBeenCalled();
    } else {
      expect(mockAutoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);
    }
  });

  it('用户选「以后再说」则不下载不跳转', async () => {
    mockDialog.showMessageBox.mockResolvedValue({ response: 1 });
    const { initAutoUpdate } = await loadUpdater();
    initAutoUpdate(() => null);
    handlers.get('update-available')?.({ version: '0.2.0' });
    await vi.advanceTimersByTimeAsync(0);
    expect(mockAutoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(mockShell.openExternal).not.toHaveBeenCalled();
  });

  it('下载完成后确认则重启安装', async () => {
    const { initAutoUpdate } = await loadUpdater();
    initAutoUpdate(() => null);
    handlers.get('update-downloaded')?.({ version: '0.2.0' });
    await vi.advanceTimersByTimeAsync(0);
    expect(mockAutoUpdater.quitAndInstall).toHaveBeenCalledTimes(1);
  });
});
