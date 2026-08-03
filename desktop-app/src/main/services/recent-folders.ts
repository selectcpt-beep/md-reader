// 最近文件夹管理（基于 ConfigStore）
import { getConfigStore } from './config-store';

const MAX_RECENT = 10;

export function getRecentFolders(): string[] {
  return getConfigStore().get().recentFolders || [];
}

export function setRecentFolder(folderPath: string): string[] {
  const store = getConfigStore();
  const current = store.get().recentFolders || [];
  const filtered = current.filter((f) => f !== folderPath);
  filtered.unshift(folderPath);
  const next = filtered.slice(0, MAX_RECENT);
  store.set({ recentFolders: next });
  return next;
}
