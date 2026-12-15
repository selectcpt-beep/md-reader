// 自动更新（electron-updater，更新源为 GitHub Releases，见 package.json build.publish）
//
// 行为：打包版启动 5 秒后静默检查；有新版弹框让用户选；检查/下载失败只写日志，
// 不弹错误框打扰阅读。
//
// 平台差异（重要）：
// - Windows：下载后可 quitAndInstall 自动重启安装。
// - macOS：本应用只有 ad-hoc 签名（无 Apple 开发者证书，见 scripts/after-pack.cjs），
//   Squirrel.Mac 要求更新包与当前应用签名一致才能自动安装，ad-hoc 签名过不了这一关，
//   强行 downloadUpdate 只会在安装阶段失败。所以 mac 上只做「检查 + 提示」：
//   发现新版时弹框引导去 GitHub Releases 手动下载 DMG 覆盖安装。
//   将来若拿到开发者证书并正式签名公证，把下面 darwin 分支去掉即可全自动。
import { app, dialog, shell } from 'electron';
import type { BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateInfo } from 'electron-updater';

export const RELEASES_LATEST_URL =
  'https://github.com/selectcpt-beep/md-reader/releases/latest';

const CHECK_DELAY_MS = 5000;

let started = false;

async function prompt(
  getWindow: () => BrowserWindow | null,
  options: Electron.MessageBoxOptions,
): Promise<number> {
  const win = getWindow();
  const result =
    win && !win.isDestroyed()
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options);
  return result.response;
}

async function onUpdateAvailable(
  info: UpdateInfo,
  getWindow: () => BrowserWindow | null,
): Promise<void> {
  const version = info.version || '新版本';
  if (process.platform === 'darwin') {
    // 未签名限制见文件头注释：只提示 + 跳转手动下载，不假装能自动装。
    const choice = await prompt(getWindow, {
      type: 'info',
      title: 'MD Reader 有新版本',
      message: `发现新版本 ${version}（当前 ${app.getVersion()}）`,
      detail:
        'macOS 版暂不支持自动安装，点「去下载」打开发布页，下载 DMG 后拖进「应用程序」覆盖即可，数据和设置不受影响。',
      buttons: ['去下载', '以后再说'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) {
      await shell.openExternal(RELEASES_LATEST_URL);
    }
    return;
  }

  const choice = await prompt(getWindow, {
    type: 'info',
    title: 'MD Reader 有新版本',
    message: `发现新版本 ${version}（当前 ${app.getVersion()}）`,
    detail: '现在下载更新吗？下载在后台进行，不影响阅读。',
    buttons: ['下载更新', '以后再说'],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice === 0) {
    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      // 下载失败静默：下次启动还会再检查
      console.warn('[updater] download failed (silent):', err);
    }
  }
}

async function onUpdateDownloaded(
  info: UpdateInfo,
  getWindow: () => BrowserWindow | null,
): Promise<void> {
  const choice = await prompt(getWindow, {
    type: 'info',
    title: '更新已下载',
    message: `新版本 ${info.version || ''} 已下载完成`,
    detail: '重启应用即可完成安装。未保存的编辑请先保存。',
    buttons: ['重启安装', '以后再说'],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice === 0) {
    autoUpdater.quitAndInstall();
  }
}

/**
 * 启动后检查更新。开发模式（未打包）直接跳过——electron-updater 在 dev 下
 * 没有更新源配置，硬调只会报错。重复调用只生效一次。
 */
export function initAutoUpdate(getWindow: () => BrowserWindow | null): void {
  if (started || !app.isPackaged) return;
  started = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  autoUpdater.on('error', (err) => {
    // 检查失败静默不打扰（无网络、发布页暂无正式版等都走这里）
    console.warn('[updater] check failed (silent):', err?.message ?? err);
  });
  autoUpdater.on('update-available', (info) => {
    void onUpdateAvailable(info, getWindow).catch((err) => {
      console.warn('[updater] prompt failed (silent):', err);
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    void onUpdateDownloaded(info, getWindow).catch((err) => {
      console.warn('[updater] prompt failed (silent):', err);
    });
  });

  const timer = setTimeout(() => {
    autoUpdater.checkForUpdates().catch((err) => {
      console.warn('[updater] check failed (silent):', err?.message ?? err);
    });
  }, CHECK_DELAY_MS);
  // 不让定时器拖住进程退出
  if (typeof timer.unref === 'function') timer.unref();
}
