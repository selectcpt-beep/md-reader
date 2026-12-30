"use strict";
// 存储模块
// 安卓端：走原生 state.json（MdBridge.stateGetAll/stateSetAll）——清 WebView 缓存不丢、没有 5MB 配额；
//         首次运行时把旧版留在 localStorage 的 mdreader_* 数据整体迁移过去。
// 桌面端：没有 MdBridge，继续用 localStorage。
// schema 版本：以后改结构在 this.schema +1，在 _load 里按 version 迁移。
class Storage {
    constructor() {
        this.prefix = 'mdreader_';
        this.schema = 1;
        this._progressCache = null;
        this._positionCache = null;
        this._mem = null; // {version, data:{...}}
        this._native = null; // {getAll, setAll} | null
    }
    _detectNative() {
        try {
            const b = window.MdBridge;
            if (b && typeof b.stateGetAll === 'function' && typeof b.stateSetAll === 'function') {
                return { getAll: () => b.stateGetAll(), setAll: (s) => b.stateSetAll(s) };
            }
        }
        catch (e) { /* ignore */ }
        return null;
    }
    _load() {
        if (this._mem)
            return this._mem;
        this._native = this._detectNative();
        if (!this._native) {
            // 桌面端：内存壳占位，实际读写走 localStorage
            this._mem = { version: this.schema, data: {} };
            return this._mem;
        }
        let parsed = null;
        try {
            parsed = JSON.parse(this._native.getAll() || '{}');
        }
        catch (e) {
            parsed = null;
        }
        const empty = !parsed || typeof parsed !== 'object' || !parsed.data || Object.keys(parsed.data).length === 0;
        if (empty) {
            // 旧版数据迁移：从 localStorage 的 mdreader_* 搬进原生
            const migrated = this._migrateFromLocalStorage();
            this._mem = { version: this.schema, data: migrated };
            this._persist();
            this._clearLegacy();
            return this._mem;
        }
        if (typeof parsed.version !== 'number')
            parsed.version = this.schema;
        this._mem = parsed;
        return parsed;
    }
    _migrateFromLocalStorage() {
        const data = {};
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (!k || k.indexOf(this.prefix) !== 0)
                    continue;
                try {
                    const v = localStorage.getItem(k);
                    data[k.slice(this.prefix.length)] = v == null ? null : JSON.parse(v);
                }
                catch (e) { /* 坏数据跳过 */ }
            }
        }
        catch (e) { /* ignore */ }
        return data;
    }
    _clearLegacy() {
        try {
            const keys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.indexOf(this.prefix) === 0)
                    keys.push(k);
            }
            keys.forEach((k) => localStorage.removeItem(k));
        }
        catch (e) { /* ignore */ }
    }
    _persist() {
        if (!this._native || !this._mem)
            return;
        try {
            this._native.setAll(JSON.stringify(this._mem));
        }
        catch (e) { /* ignore */ }
    }
    get(key, fallback = null) {
        const m = this._load();
        if (this._native) {
            return (key in m.data) ? m.data[key] : fallback;
        }
        try {
            const v = localStorage.getItem(this.prefix + key);
            return v ? JSON.parse(v) : fallback;
        }
        catch {
            return fallback;
        }
    }
    set(key, value) {
        const m = this._load();
        if (this._native) {
            m.data[key] = value;
            this._persist();
            return true;
        }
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
        // 只给「没有磁盘路径」的文件缓存正文（桌面拖入的 File 对象）；有 absPath 的随时能重读，不占存储
        const MAX_CACHE = 32 * 1024;
        const cacheable = !file.absPath && file.content && file.content.length <= MAX_CACHE;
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
        // 立刻落盘：延迟写会在「看完就杀 App」时丢进度
        this.set('progress', this._progressCache);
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
        this.set('positions', this._positionCache);
    }
    /** 把内存里的进度/位置缓存立刻写盘（退到后台时调用） */
    flush() {
        if (this._progressCache)
            this.set('progress', this._progressCache);
        if (this._positionCache)
            this.set('positions', this._positionCache);
    }
    /** 原生 state.json 被整份替换（导入备份）后，丢弃内存缓存重新读盘；否则 pagehide 的 flush 会把旧内存写回去把恢复盖掉 */
    reloadFromNative() {
        this._progressCache = null;
        this._positionCache = null;
        this._mem = null;
        if (this._native) {
            // 强制重新探测+读盘
            this._native = null;
            this._mem = null;
            this._load();
        }
        else {
            this._load();
        }
    }
    /** 删掉一本书（目录 absPath 前缀）对应的进度/位置/历史 */
    purgeBook(bookDir) {
        const prog = this.get('progress', {}) || {};
        const pos = this.get('positions', {}) || {};
        let changed = false;
        Object.keys(prog).forEach((k) => {
            if (k === bookDir || k.indexOf(bookDir + '/') === 0) {
                delete prog[k];
                changed = true;
            }
        });
        Object.keys(pos).forEach((k) => {
            if (k === bookDir || k.indexOf(bookDir + '/') === 0) {
                delete pos[k];
                changed = true;
            }
        });
        if (changed) {
            this._progressCache = prog;
            this._positionCache = pos;
            this.set('progress', prog);
            this.set('positions', pos);
        }
        const hist = this.getHistory().filter((h) => {
            const p = h.path || '';
            return !(p === bookDir || p.indexOf(bookDir + '/') === 0);
        });
        this.set('history', hist);
    }
}
const storage = new Storage();
//# sourceMappingURL=storage.js.map