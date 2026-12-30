"use strict";
// 存储模块 - LocalStorage
class Storage {
    constructor() {
        this.prefix = 'mdreader_';
        this._progressCache = null;
    }
    get(key, fallback = null) {
        try {
            const v = localStorage.getItem(this.prefix + key);
            return v ? JSON.parse(v) : fallback;
        }
        catch {
            return fallback;
        }
    }
    set(key, value) {
        try {
            localStorage.setItem(this.prefix + key, JSON.stringify(value));
            return true;
        }
        catch {
            return false;
        }
    }
    getConfig() {
        return this.get('config', { theme: CONFIG.ui.defaultTheme });
    }
    setConfig(c) { this.set('config', c); }
    getHistory() { return this.get('history', []); }
    addToHistory(file) {
        const key = file.absPath || file.path;
        const history = this.getHistory();
        const idx = history.findIndex(h => h.path === key);
        if (idx >= 0)
            history.splice(idx, 1);
        // 内容超过 32KB 不缓存（localStorage 配额有限，缓存太多会把整个 history/workspace 写爆）
        const MAX_CACHE = 32 * 1024;
        const cacheable = file.content && file.content.length <= MAX_CACHE;
        history.unshift({
            name: file.name,
            path: key,
            relPath: file.path,
            absPath: file.absPath || null,
            lastRead: Date.now(),
            readProgress: file.readProgress || 0,
            content: cacheable ? file.content : null,
            size: file.size,
        });
        if (history.length > CONFIG.storage.historyLimit)
            history.pop();
        // 写失败（配额满）→ 清掉缓存的正文再写一次，保证 history 至少能存住
        if (!this.set('history', history)) {
            this.set('history', history.map(h => ({ ...h, content: null })));
        }
        return history;
    }
    removeFromHistory(path) {
        const history = this.getHistory().filter(h => h.path !== path);
        this.set('history', history);
        return history;
    }
    clearHistory() {
        this.set('history', []);
    }
    getProgress(path) {
        if (!this._progressCache)
            this._progressCache = this.get('progress', {});
        return this._progressCache[path] || 0;
    }
    setProgress(path, value) {
        if (!this._progressCache)
            this._progressCache = this.get('progress', {});
        this._progressCache[path] = value;
        // 延迟写入，避免频繁刷新
        this._pendingProgress = true;
        clearTimeout(this._progressTimer);
        this._progressTimer = setTimeout(() => {
            if (this._pendingProgress) {
                this.set('progress', this._progressCache);
                this._pendingProgress = false;
            }
        }, 2000);
    }
    getPosition(path) {
        if (!this._positionCache)
            this._positionCache = this.get('positions', {});
        return this._positionCache[path] || null;
    }
    setPosition(path, pos) {
        if (!this._positionCache)
            this._positionCache = this.get('positions', {});
        this._positionCache[path] = pos;
        clearTimeout(this._positionTimer);
        this._positionTimer = setTimeout(() => {
            this.set('positions', this._positionCache);
        }, 1500);
    }
}
const storage = new Storage();
//# sourceMappingURL=storage.js.map