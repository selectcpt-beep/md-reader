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
        const cfg = this.get('config', null);
        // 只在没存过配置、或存过配置但没存主题时，用默认主题；已存的主题原样保留
        if (!cfg)
            return { theme: CONFIG.ui.defaultTheme };
        if (!cfg.theme)
            return { ...cfg, theme: CONFIG.ui.defaultTheme };
        return cfg;
    }
    setConfig(c) { this.set('config', c); }
    getHistory() { return this.get('history', []); }
    addToHistory(file) {
        const key = file.absPath || file.path;
        const history = this.getHistory();
        const idx = history.findIndex(h => h.path === key);
        if (idx >= 0)
            history.splice(idx, 1);
        // 内容超过 200KB 不缓存（避免 localStorage 爆掉）
        const MAX_CACHE = 200 * 1024;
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
        this.set('history', history);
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