// 配置持久化服务（userData 目录 JSON；便携版走 exe 同级 data/）
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

const DEFAULT_CONFIG: AppConfig = {
  theme: 'system',
  fontSize: 16,
  lineHeight: 1.6,
  contentWidth: 'comfort',
  recentFolders: [],
  windowBounds: { width: 1200, height: 800 },
  fileAssociationsRegistered: false,
  autoCheckUpdates: true,
};

export function getPortableExeDir(): string | null {
  // electron-builder 便携版：PORTABLE_EXECUTABLE_FILE 指向便携 exe 真实位置
  const pef = process.env.PORTABLE_EXECUTABLE_FILE;
  if (pef) return path.dirname(pef);
  const exe = path.dirname(app.getPath('exe'));
  // 兜底：命令行带 --portable 或 exe 同级已存在 data/
  if (process.argv.includes('--portable') || fs.existsSync(path.join(exe, 'data'))) {
    return exe;
  }
  return null;
}

export function getUserDataDir(): string {
  const portableDir = getPortableExeDir();
  return portableDir
    ? path.join(portableDir, 'data')
    : app.getPath('userData');
}

export class ConfigStore {
  private filePath: string;
  private cache: AppConfig;

  constructor() {
    const dir = getUserDataDir();
    fs.mkdirSync(dir, { recursive: true });
    this.filePath = path.join(dir, 'config.json');
    this.cache = this.load();
  }

  private load(): AppConfig {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
        return { ...DEFAULT_CONFIG, ...raw };
      }
    } catch (e) {
      console.error('[Config] 读取配置失败，使用默认值:', e);
    }
    return { ...DEFAULT_CONFIG };
  }

  private persist(): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.cache, null, 2), 'utf-8');
    } catch (e) {
      console.error('[Config] 写入配置失败:', e);
    }
  }

  get(): AppConfig {
    return { ...this.cache };
  }

  set(partial: Partial<AppConfig>): AppConfig {
    this.cache = { ...this.cache, ...partial };
    this.persist();
    return this.get();
  }
}

// 单例
let _instance: ConfigStore | null = null;
export function getConfigStore(): ConfigStore {
  if (!_instance) _instance = new ConfigStore();
  return _instance;
}
