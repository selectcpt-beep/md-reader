"use strict";
// 存储模块 - LocalStorage
class Storage {
    constructor() {
        this.prefix = 'mdreader_';
        this._progressCache = null;
        this._sessionTimer = null;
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
        const progress = typeof file.readProgress === 'number'
            ? file.readProgress
            : this.getProgress(key);
        history.unshift({
            name: file.name,
            path: key,
            relPath: file.path,
            absPath: file.absPath || null,
            lastRead: Date.now(),
            readProgress: progress || 0,
            content: cacheable ? file.content : null,
            // 原文快照一起存（能缓存时才存），从历史重新打开后“放弃更改”还能回到原文
            originalContent: cacheable ? (file.originalContent ?? file.content) : null,
            size: file.size,
        });
        if (history.length > CONFIG.storage.historyLimit)
            history.pop();
        this.set('history', history);
        return history;
    }
    // 滚动进度写入后，同步到历史列表里对应项，避免历史一直显示 0%
    syncHistoryProgress(path, value) {
        if (!path)
            return;
        const history = this.getHistory();
        let changed = false;
        for (const item of history) {
            if (item.path === path || item.absPath === path || item.relPath === path) {
                if (item.readProgress !== value) {
                    item.readProgress = value;
                    changed = true;
                }
            }
        }
        if (changed)
            this.set('history', history);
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
        // 历史列表立刻跟上，避免一直显示 0%
        this.syncHistoryProgress(path, value);
        // 延迟写入 progress 字典，避免频繁刷 localStorage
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
    // ---- 刷新后恢复：浏览器拿不到磁盘路径时，把打开的正文/标签/进度存本地 ----
    getSession() {
        return this.get('open_session', null);
    }
    clearSession() {
        this.set('open_session', null);
    }
    // 立刻写入；超配额时逐步丢掉大文件正文，并返回结果说明
    saveSession(session) {
        if (!session) {
            this.clearSession();
            return { ok: true, truncated: false };
        }
        const clone = JSON.parse(JSON.stringify(session));
        const trySave = (data) => this.set('open_session', data);
        if (trySave(clone))
            return { ok: true, truncated: false, dropped: [] };
        // 超限：先丢掉超过 150KB 的正文
        const dropped = [];
        const stripLarge = (files) => (files || []).map((f) => {
            if (f.content && f.content.length > 150 * 1024) {
                dropped.push(f.name || f.path);
                return { ...f, content: null, contentDropped: true };
            }
            return f;
        });
        clone.files = stripLarge(clone.files);
        clone.tabs = stripLarge(clone.tabs);
        if (trySave(clone))
            return { ok: true, truncated: true, dropped };
        // 仍超限：只保留当前标签正文
        const active = clone.activeKey;
        const keepOnlyActive = (files) => (files || []).map((f) => {
            const key = f.absPath || f.path || f.key;
            if (key === active && f.content)
                return f;
            if (f.content) {
                dropped.push(f.name || f.path);
                return { ...f, content: null, contentDropped: true };
            }
            return f;
        });
        clone.files = keepOnlyActive(clone.files);
        clone.tabs = keepOnlyActive(clone.tabs);
        if (trySave(clone))
            return { ok: true, truncated: true, dropped };
        // 最后：清空正文，至少保住标签名和进度
        clone.files = (clone.files || []).map((f) => ({ ...f, content: null, contentDropped: true }));
        clone.tabs = (clone.tabs || []).map((f) => ({ ...f, content: null, contentDropped: true }));
        if (trySave(clone))
            return { ok: true, truncated: true, dropped: dropped.concat(['(仅保留标签与进度)']) };
        return { ok: false, truncated: true, dropped };
    }
    scheduleSaveSession(builder, delay = 400) {
        clearTimeout(this._sessionTimer);
        this._sessionTimer = setTimeout(() => {
            try {
                const session = typeof builder === 'function' ? builder() : builder;
                const result = this.saveSession(session);
                if (!result.ok && typeof toast !== 'undefined') {
                    toast.warn('本地存不下当前会话，刷新后可能丢失未保存内容');
                }
                else if (result.truncated && result.dropped && result.dropped.length && typeof toast !== 'undefined') {
                    // 只在偶发超限时提示，避免刷屏：挂到 session 上由调用方决定
                    this._lastSessionTruncation = result;
                }
            }
            catch (e) {
                console.warn('[storage] scheduleSaveSession', e);
            }
        }, delay);
    }
}
const storage = new Storage();
//# sourceMappingURL=storage.js.map