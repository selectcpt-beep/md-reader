"use strict";
// UI 模块
const READING_DEFAULTS = { fontSize: '16', contentWidth: 'comfort', lineHeight: 'normal' };
class TabManager {
    constructor(ui) {
        this.ui = ui;
        this.tabs = []; // { file, element }
        this.activeTab = null;
        this.bar = document.getElementById('tab-bar');
        this.list = document.getElementById('tab-list');
        this.newBtn = document.getElementById('new-tab-btn');
        this._bindEvents();
    }
    _bindEvents() {
        this.newBtn?.addEventListener('click', () => this.createEmptyTab());
        // 拖拽排序
        this.list?.addEventListener('dragstart', (e) => {
            const tab = e.target.closest('.tab-item');
            if (tab) {
                tab.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
                tab.dataset.dragIndex = Array.from(this.list.children).indexOf(tab);
            }
        });
        this.list?.addEventListener('dragend', (e) => {
            const tab = e.target.closest('.tab-item');
            tab?.classList.remove('dragging');
        });
        this.list?.addEventListener('dragover', (e) => {
            e.preventDefault();
            const after = this._getDragAfterElement(e.clientX);
            const dragging = this.list.querySelector('.dragging');
            if (after)
                this.list.insertBefore(dragging, after);
            else
                this.list.appendChild(dragging);
        });
        this.list?.addEventListener('drop', (e) => {
            e.preventDefault();
            this._reorderTabs();
        });
        // 右键菜单
        this.list?.addEventListener('contextmenu', (e) => {
            const tab = e.target.closest('.tab-item');
            if (tab) {
                e.preventDefault();
                this._showTabContextMenu(tab, e.clientX, e.clientY);
            }
        });
    }
    _getDragAfterElement(x) {
        const tabs = [...this.list.querySelectorAll('.tab-item:not(.dragging)')];
        return tabs.reduce((closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = x - box.left - box.width / 2;
            if (offset < 0 && offset > closest.offset)
                return { offset, element: child };
            return closest;
        }, { offset: Number.NEGATIVE_INFINITY }).element;
    }
    _reorderTabs() {
        const newOrder = Array.from(this.list.querySelectorAll('.tab-item')).map(t => Number(t.dataset.index));
        this.tabs = newOrder.map(i => this.tabs[i]);
        this.tabs.forEach((tab, i) => {
            tab.element.dataset.index = i;
        });
    }
    _showTabContextMenu(tab, x, y) {
        const idx = Number(tab.dataset.index);
        const menu = document.createElement('div');
        menu.className = 'tab-context-menu';
        menu.style.cssText = `position:fixed;left:${x}px;top:${y}px;background:var(--bg-secondary);border:1px solid var(--border-color);border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,0.2);z-index:1000;min-width:140px;`;
        menu.innerHTML = `
      <button class="ctx-item" data-act="close-other">关闭其他标签页</button>
      <button class="ctx-item" data-act="close-right">关闭右侧标签页</button>
      <button class="ctx-item" data-act="close-all">关闭所有标签页</button>
    `;
        document.body.appendChild(menu);
        const closeMenu = () => { menu.remove(); document.removeEventListener('click', closeMenu); };
        menu.querySelectorAll('.ctx-item').forEach(btn => {
            btn.addEventListener('click', () => {
                this._handleTabAction(btn.dataset.act, idx);
                closeMenu();
            });
        });
        setTimeout(() => document.addEventListener('click', closeMenu), 0);
    }
    _handleTabAction(act, idx) {
        switch (act) {
            case 'close-other':
                this.tabs = this.tabs.filter((_, i) => i === idx);
                break;
            case 'close-right':
                this.tabs = this.tabs.slice(0, idx + 1);
                break;
            case 'close-all':
                this.tabs = [];
                break;
        }
        if (this.tabs.length) {
            const newIdx = Math.min(idx, this.tabs.length - 1);
            this.activateTab(newIdx);
        }
        else {
            this.hideBar();
            this.ui.showEmptyState();
        }
        this.render();
    }
    createEmptyTab() {
        // 新建空标签页：显示欢迎页
        const tab = { file: null, isEmpty: true, element: null };
        this.tabs.push(tab);
        this.activateTab(this.tabs.length - 1);
        this.showBar();
    }
    addOrActivateTab(file) {
        // 查找是否已打开；只切高亮/重建标签条，不重新走 openFile（否则 openFile→activateTab→openFile 递归）
        const existing = this.tabs.findIndex(t => t.file && fileManager.storageKey(t.file) === fileManager.storageKey(file));
        if (existing >= 0) {
            this.activeTab = existing;
            this.render();
            this.showBar();
            return;
        }
        this.tabs.push({ file, element: null });
        this.activeTab = this.tabs.length - 1;
        this.render();
        this.showBar();
    }
    activateTab(idx) {
        if (idx < 0 || idx >= this.tabs.length)
            return;
        this.activeTab = idx;
        this.render();
        const tab = this.tabs[idx];
        if (tab.isEmpty) {
            this.ui.showEmptyState();
        }
        else {
            fileManager.openFile(tab.file);
        }
    }
    closeTab(idx) {
        if (idx < 0 || idx >= this.tabs.length)
            return;
        const wasActive = idx === this.activeTab;
        this.tabs.splice(idx, 1);
        if (wasActive) {
            const newIdx = Math.min(idx, this.tabs.length - 1);
            if (newIdx >= 0)
                this.activateTab(newIdx);
            else {
                this.hideBar();
                this.ui.showEmptyState();
            }
        }
        this.render();
    }
    showBar() { this.bar?.classList.remove('hidden'); }
    hideBar() { if (this.tabs.length === 0)
        this.bar?.classList.add('hidden'); }
    activateNext(backward = false) {
        if (this.tabs.length <= 1)
            return;
        let next = this.activeTab + (backward ? -1 : 1);
        if (next >= this.tabs.length)
            next = 0;
        if (next < 0)
            next = this.tabs.length - 1;
        this.activateTab(next);
    }
    render() {
        this.list.innerHTML = this.tabs.map((t, i) => `
      <button class="tab-item${i === this.activeTab ? ' active' : ''}" data-index="${i}" draggable="true" role="tab" aria-selected="${i === this.activeTab}">
        <span class="tab-title">${Utils.escapeHtml(t.file?.name || '新建标签页')}</span>
        <button class="tab-close" data-close="${i}" aria-label="关闭" title="关闭">${Icons.x({ size: 12 })}</button>
      </button>
    `).join('');
        this.list.querySelectorAll('.tab-item').forEach(btn => {
            btn.addEventListener('click', (e) => {
                if (e.target.closest('.tab-close'))
                    return;
                this.activateTab(Number(btn.dataset.index));
            });
            btn.querySelector('.tab-close')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.closeTab(Number(e.target.closest('.tab-close').dataset.close));
            });
        });
    }
}
class UI {
    constructor() {
        this.config = storage.getConfig();
        if (!this.config.reading)
            this.config.reading = { ...READING_DEFAULTS };
        this._dragDepth = 0;
        this._mqDark = window.matchMedia('(prefers-color-scheme: dark)');
    }
    init() {
        if (typeof Icons !== 'undefined')
            Icons.hydrate(document);
        this.applyTheme(this.config.theme);
        this.applyReading(this.config.reading);
        this.tabs = new TabManager(this);
        this.setupEventListeners();
        this.setupDropZone();
        // auto 主题：跟随系统变化
        this._mqDark.addEventListener('change', () => {
            if (this.config.theme === 'auto')
                this.applyTheme('auto');
        });
    }
    setupEventListeners() {
        // 标签切换
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
        });
        // 文件打开
        document.getElementById('open-file-btn').addEventListener('click', () => document.getElementById('file-input').click());
        document.getElementById('open-folder-btn').addEventListener('click', () => { void fileManager.pickAndLoadFolder(); });
        document.getElementById('clear-files-btn')?.addEventListener('click', () => fileManager.clearFiles());
        document.getElementById('file-input').addEventListener('change', async (e) => {
            if (!e.target.files.length)
                return;
            if ((await fileManager.loadFiles(e.target.files)).length)
                fileManager.openFile(0);
            e.target.value = '';
        });
        // 远程模式：上传
        document.getElementById('upload-btn')?.addEventListener('click', () => {
            document.getElementById('file-input').click();
        });
        // 主题：四按钮 segmented（含 auto）
        document.querySelectorAll('.theme-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                this.applyTheme(btn.dataset.theme);
                this.saveConfig();
            });
        });
        // 阅读样式 popover
        const readingBtn = document.getElementById('reading-btn');
        const readingPop = document.getElementById('reading-popover');
        readingBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            readingPop.classList.toggle('hidden');
        });
        document.addEventListener('click', (e) => {
            if (!readingPop || readingPop.classList.contains('hidden'))
                return;
            if (!readingPop.contains(e.target) && e.target !== readingBtn) {
                readingPop.classList.add('hidden');
            }
        });
        readingPop?.querySelectorAll('.seg button').forEach(btn => {
            btn.addEventListener('click', () => {
                const seg = btn.parentElement.dataset.seg;
                const value = btn.dataset.value;
                const next = { ...this.config.reading };
                if (seg === 'font-size')
                    next.fontSize = value;
                else if (seg === 'content-width')
                    next.contentWidth = value;
                else if (seg === 'line-height')
                    next.lineHeight = value;
                this.applyReading(next);
                this.saveConfig();
            });
        });
        // 快捷键面板
        const shortcutsBtn = document.getElementById('shortcuts-btn');
        const shortcutsModal = document.getElementById('shortcuts-modal');
        shortcutsBtn?.addEventListener('click', () => shortcutsModal.classList.remove('hidden'));
        shortcutsModal?.querySelectorAll('[data-close-modal]').forEach(el => {
            el.addEventListener('click', () => shortcutsModal.classList.add('hidden'));
        });
        // 编辑按钮：有写入能力的平台才显示（桌面版 preload 暂无 writeFile 时自动隐藏）
        const editBtn = document.getElementById('edit-btn');
        if (editBtn) {
            const canSave = Boolean(window.api && window.api.fs && typeof window.api.fs.writeFile === 'function');
            if (!canSave)
                editBtn.classList.add('hidden');
            editBtn.addEventListener('click', () => {
                if (this._editing) {
                    void this.saveEdit();
                }
                else {
                    this.enterEdit();
                }
            });
        }
        // 书库工具（仅安卓端有 window.api.books）
        const books = window.api && window.api.books;
        const libTools = document.getElementById('library-tools');
        if (books && libTools) {
            libTools.classList.remove('hidden');
            document.getElementById('export-backup-btn')?.addEventListener('click', () => books.exportBackup());
            document.getElementById('import-backup-btn')?.addEventListener('click', () => {
                if (window.confirm('导入备份会覆盖当前书库、进度和设置，继续？'))
                    books.importBackup();
            });
            document.getElementById('check-updates-btn')?.addEventListener('click', () => { void this.checkBookUpdates(); });
            void this.refreshLibraryUsage();
        }
        // 侧边栏/元数据
        document.getElementById('toggle-sidebar').addEventListener('click', () => document.getElementById('sidebar').classList.toggle('collapsed'));
        document.getElementById('toggle-meta').addEventListener('click', () => document.getElementById('meta-panel').classList.toggle('hidden'));
        // 移动端：汉堡按钮 + 遮罩开关抽屉
        this.setupMobileDrawer();
        // 搜索
        const searchInput = document.getElementById('search-input');
        searchInput.addEventListener('input', Utils.debounce
            ? Utils.debounce((e) => this.handleSearch(e.target.value), 150)
            : (e) => this.handleSearch(e.target.value));
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.searchStep(e.shiftKey ? -1 : 1);
            }
            else if (e.key === 'Escape') {
                e.preventDefault();
                searchInput.value = '';
                this.handleSearch('');
                searchInput.blur();
            }
        });
        // 搜索上/下一个按钮（触屏用）
        const prevHit = document.getElementById('search-prev');
        const nextHit = document.getElementById('search-next');
        if (prevHit)
            prevHit.addEventListener('click', () => this.searchStep(-1));
        if (nextHit)
            nextHit.addEventListener('click', () => this.searchStep(1));
        // 全局快捷键
        document.addEventListener('keydown', (e) => this.handleGlobalKey(e));
        // 滚动节流
        const readerSource = document.getElementById('reader-source');
        readerSource.addEventListener('scroll', Utils.throttle((e) => this.handleScroll(e.target), 200));
    }
    handleGlobalKey(e) {
        const target = document.activeElement;
        const inEditable = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
        const searchInput = document.getElementById('search-input');
        const reader = document.getElementById('reader-source');
        const shortcutsModal = document.getElementById('shortcuts-modal');
        // Cmd/Ctrl+K 命令面板（输入框中也允许）
        if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
            e.preventDefault();
            if (typeof cmdPalette !== 'undefined')
                cmdPalette.open();
            return;
        }
        // Tab 标签页快捷键（全局生效）
        if ((e.metaKey || e.ctrlKey) && e.key === 't') {
            e.preventDefault();
            this.tabs?.createEmptyTab();
            return;
        }
        if ((e.metaKey || e.ctrlKey) && e.key === 'w') {
            e.preventDefault();
            this.tabs?.closeTab(this.tabs?.activeTab ?? -1);
            return;
        }
        if ((e.metaKey || e.ctrlKey) && e.key === 'Tab') {
            e.preventDefault();
            this.tabs?.activateNext(e.shiftKey);
            return;
        }
        if (e.key === 'F3') {
            e.preventDefault();
            this.searchStep(e.shiftKey ? -1 : 1);
            return;
        }
        // Esc 关弹窗
        if (e.key === 'Escape') {
            if (typeof cmdPalette !== 'undefined' && cmdPalette.isOpen()) {
                cmdPalette.close();
                return;
            }
            if (shortcutsModal && !shortcutsModal.classList.contains('hidden')) {
                shortcutsModal.classList.add('hidden');
                return;
            }
        }
        if (inEditable)
            return; // 输入态忽略字母快捷键
        const step = Math.max(160, Math.floor(reader.clientHeight / 8));
        switch (e.key) {
            case '/':
                e.preventDefault();
                searchInput.focus();
                break;
            case 'j':
                e.preventDefault();
                reader.scrollBy({ top: step, behavior: 'smooth' });
                break;
            case 'k':
                e.preventDefault();
                reader.scrollBy({ top: -step, behavior: 'smooth' });
                break;
            case 'g':
                e.preventDefault();
                reader.scrollTo({ top: 0, behavior: 'smooth' });
                break;
            case 'G':
                e.preventDefault();
                reader.scrollTo({ top: reader.scrollHeight, behavior: 'smooth' });
                break;
            case '[':
                e.preventDefault();
                this.gotoSiblingFile(-1);
                break;
            case ']':
                e.preventDefault();
                this.gotoSiblingFile(1);
                break;
            case 's':
                e.preventDefault();
                document.getElementById('sidebar').classList.toggle('collapsed');
                break;
            case 'm':
                e.preventDefault();
                document.getElementById('meta-panel').classList.toggle('hidden');
                break;
            case '1':
            case '2':
            case '3':
            case '4': {
                e.preventDefault();
                const map = { '1': 'light', '2': 'dark', '3': 'sepia', '4': 'auto' };
                this.applyTheme(map[e.key]);
                this.saveConfig();
                break;
            }
            case '?':
                e.preventDefault();
                shortcutsModal?.classList.toggle('hidden');
                break;
        }
    }
    gotoSiblingFile(direction) {
        const files = fileManager.files;
        if (!files.length)
            return;
        const cur = fileManager.currentFile;
        const idx = cur ? files.findIndex(f => f.path === cur.path) : -1;
        let next = idx + direction;
        if (next < 0)
            next = files.length - 1;
        if (next >= files.length)
            next = 0;
        fileManager.openFile(next);
    }
    setupDropZone() {
        const overlay = document.getElementById('drop-overlay');
        document.addEventListener('dragenter', (e) => {
            e.preventDefault();
            this._dragDepth++;
            overlay.classList.remove('hidden');
        });
        document.addEventListener('dragleave', (e) => {
            e.preventDefault();
            this._dragDepth = Math.max(0, this._dragDepth - 1);
            if (this._dragDepth === 0)
                overlay.classList.add('hidden');
        });
        document.addEventListener('dragover', (e) => e.preventDefault());
        document.addEventListener('drop', async (e) => {
            e.preventDefault();
            this._dragDepth = 0;
            overlay.classList.add('hidden');
            if (!e.dataTransfer.files.length)
                return;
            if ((await fileManager.loadFiles(e.dataTransfer.files)).length)
                fileManager.openFile(0);
        });
    }
    setupMobileDrawer() {
        const sidebar = document.getElementById('sidebar');
        const overlay = document.getElementById('sidebar-overlay');
        const menuBtn = document.getElementById('mobile-menu-btn');
        if (!sidebar || !overlay)
            return;
        const open = () => {
            sidebar.classList.add('mobile-open');
            overlay.classList.add('visible');
        };
        const close = () => {
            sidebar.classList.remove('mobile-open');
            overlay.classList.remove('visible');
        };
        menuBtn?.addEventListener('click', () => {
            // 移动端：开/关抽屉；桌面端：收起/展开侧栏（折叠后此按钮是唯一的再次展开入口）
            const isMobile = window.matchMedia('(max-width: 640px)').matches;
            if (isMobile) {
                sidebar.classList.contains('mobile-open') ? close() : open();
            }
            else {
                sidebar.classList.toggle('collapsed');
            }
        });
        overlay.addEventListener('click', close);
        // 选中文件后自动关闭抽屉
        document.getElementById('file-tree')?.addEventListener('click', (e) => {
            if (e.target.closest('.file-item') && sidebar.classList.contains('mobile-open'))
                close();
        });
        // 边缘右滑打开抽屉
        let touchStartX = 0, touchStartY = 0, tracking = false;
        document.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1)
                return;
            const t = e.touches[0];
            if (t.clientX < 24) { // 仅左边缘 24px 内触发
                tracking = true;
                touchStartX = t.clientX;
                touchStartY = t.clientY;
            }
        }, { passive: true });
        document.addEventListener('touchend', (e) => {
            if (!tracking)
                return;
            tracking = false;
            const t = e.changedTouches[0];
            const dx = t.clientX - touchStartX;
            const dy = Math.abs(t.clientY - touchStartY);
            // 水平右滑 > 50px 且垂直位移小 → 打开
            if (dx > 50 && dy < 40 && !sidebar.classList.contains('mobile-open'))
                open();
        }, { passive: true });
    }
    switchTab(tab) {
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tab);
        });
        document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden'));
        document.getElementById(`panel-${tab}`).classList.remove('hidden');
    }
    applyTheme(theme) {
        document.body.classList.remove('theme-dark', 'theme-sepia');
        let resolved = theme;
        if (theme === 'auto') {
            resolved = this._mqDark.matches ? 'dark' : 'light';
        }
        if (resolved === 'dark' || resolved === 'sepia') {
            document.body.classList.add(`theme-${resolved}`);
        }
        document.querySelectorAll('.theme-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.theme === theme);
        });
        this.config.theme = theme;
    }
    applyReading(reading) {
        const r = { ...READING_DEFAULTS, ...(reading || {}) };
        document.body.setAttribute('data-font-size', r.fontSize);
        document.body.setAttribute('data-content-width', r.contentWidth);
        document.body.setAttribute('data-line-height', r.lineHeight);
        // 同步 popover 中的 active 态
        document.querySelectorAll('.reading-popover .seg').forEach(seg => {
            const key = seg.dataset.seg;
            const value = key === 'font-size' ? r.fontSize : (key === 'content-width' ? r.contentWidth : r.lineHeight);
            seg.querySelectorAll('button').forEach(b => {
                b.classList.toggle('active', b.dataset.value === String(value));
            });
        });
        this.config.reading = r;
    }
    renderContent(html) {
        const container = document.getElementById('content-source');
        try {
            // 术语高亮（在 HTML 字符串中处理，不影响代码块）
            const highlighted = glossary.loaded ? glossary.highlightHTML(html) : html;
            // XSS 防护：DOMPurify 不可用（离线/CDN 失败）时退化为纯文本，绝不注入未净化 HTML
            if (typeof DOMPurify === 'undefined') {
                const raw = String(html).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
                container.innerHTML = `<div class="markdown-body"><div class="render-fallback">安全组件未加载，已退化为原文：</div><pre class="render-raw">${raw}</pre></div>`;
                return;
            }
            const safe = DOMPurify.sanitize(highlighted, { ADD_ATTR: ['target'] });
            container.innerHTML = `<div class="markdown-body">${safe}</div>`;
            container.querySelectorAll('pre code').forEach(block => {
                try {
                    if (typeof hljs !== 'undefined')
                        hljs.highlightElement(block);
                }
                catch (e) { /* 单块高亮失败不影响整体 */ }
            });
            // 给代码块插入复制按钮
            if (typeof this.attachCodeCopyButtons === 'function')
                this.attachCodeCopyButtons(container);
            // 本地相对图片/链接重写（文件夹模式）
            if (typeof fileManager !== 'undefined' && typeof fileManager.rewriteContentAssets === 'function') {
                fileManager.rewriteContentAssets(container);
            }
        }
        catch (e) {
            console.error('[Render] 失败', e);
            if (typeof toast !== 'undefined')
                toast.error('渲染失败：' + (e.message || e));
            const raw = String(html).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
            container.innerHTML = `<div class="markdown-body"><div class="render-fallback">页面渲染失败，已退化为原文：</div><pre class="render-raw">${raw}</pre></div>`;
        }
    }
    showEmptyState() {
        document.body.classList.add('is-empty');
        document.body.classList.remove('has-file');
        const container = document.getElementById('content-source');
        if (container) {
            container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">${Icons.fileText({ size: 64 })}</div>
          <p style="font-size:18px;font-weight:500;color:var(--text-primary)">准备就绪</p>
          <p style="font-size:14px;color:var(--text-secondary);margin-top:4px">点击「打开文件夹」或「打开文件」开始阅读</p>
        </div>`;
        }
        this.updateFilename('');
        this.updateWordCount(0);
        toc.render([]);
    }
    // 大文件分块渲染：先渲染第一屏，再 idle 时追加余下
    renderContentLarge(content) {
        const container = document.getElementById('content-source');
        const FIRST = 80 * 1024;
        const cut = content.length <= FIRST ? content.length : (() => {
            // 尽量切在最近一个空行
            const idx = content.lastIndexOf('\n\n', FIRST);
            return idx > FIRST / 2 ? idx : FIRST;
        })();
        const firstSlice = content.slice(0, cut);
        const restSlice = content.slice(cut);
        this.renderContent(markdownParser.parse(firstSlice));
        if (typeof toast !== 'undefined')
            toast.info('正在加载大文件…', 1500);
        if (!restSlice)
            return;
        const append = () => {
            try {
                const tail = markdownParser.parse(restSlice);
                const body = container.querySelector('.markdown-body');
                if (!body)
                    return;
                if (typeof DOMPurify === 'undefined')
                    return; // 安全组件缺失则不追加未净化内容
                const safe = DOMPurify.sanitize(tail, { ADD_ATTR: ['target'] });
                const wrap = document.createElement('div');
                wrap.innerHTML = safe;
                // 一边 append 一边批量高亮
                Array.from(wrap.children).forEach(node => body.appendChild(node));
                body.querySelectorAll('pre code:not(.hljs)').forEach(block => {
                    try {
                        if (typeof hljs !== 'undefined')
                            hljs.highlightElement(block);
                    }
                    catch (e) { }
                });
                this.attachCodeCopyButtons(container);
                // 本地相对图片/链接重写（大文件分块追加后同样处理）
                if (typeof fileManager !== 'undefined' && typeof fileManager.rewriteContentAssets === 'function') {
                    fileManager.rewriteContentAssets(container);
                }
                // 重新从 DOM 提取标题 id（支持 setext / 重名去重），重建目录
                const domHeadings = this.collectHeadings();
                toc.render(domHeadings);
                if (typeof toast !== 'undefined')
                    toast.success('文件加载完成');
            }
            catch (e) {
                console.error('[Render] 追加失败', e);
                if (typeof toast !== 'undefined')
                    toast.error('追加渲染失败');
            }
        };
        if (window.requestIdleCallback)
            requestIdleCallback(append, { timeout: 1500 });
        else
            setTimeout(append, 50);
    }
    attachCodeCopyButtons(container) {
        container.querySelectorAll('pre').forEach(pre => {
            if (pre.querySelector('.code-copy-btn'))
                return;
            const btn = document.createElement('button');
            btn.className = 'code-copy-btn';
            btn.type = 'button';
            btn.setAttribute('aria-label', '复制代码');
            btn.innerHTML = `${Icons.copy({ size: 14 })}<span class="copy-label">复制</span>`;
            pre.appendChild(btn);
            btn.addEventListener('click', async () => {
                const code = pre.querySelector('code');
                const text = code ? code.innerText : pre.innerText;
                try {
                    const bridge = window.MdBridge;
                    if (bridge && typeof bridge.copyText === 'function') {
                        bridge.copyText(text);
                    }
                    else {
                        await navigator.clipboard.writeText(text);
                    }
                    btn.classList.add('copied');
                    btn.innerHTML = `${Icons.check({ size: 14 })}<span class="copy-label">已复制</span>`;
                    setTimeout(() => {
                        btn.classList.remove('copied');
                        btn.innerHTML = `${Icons.copy({ size: 14 })}<span class="copy-label">复制</span>`;
                    }, 1200);
                }
                catch (e) {
                    console.warn('[Copy] 失败', e);
                    if (typeof toast !== 'undefined')
                        toast.error('复制失败，请重试');
                    btn.innerHTML = `<span class="copy-label">复制失败</span>`;
                }
            });
        });
    }
    // 从渲染后的 DOM 提取标题（支持 setext 标题 / 同名标题去重），并写回 id 供目录跳转与位置恢复用
    collectHeadings() {
        const container = document.getElementById('content-source');
        const els = container
            ? container.querySelectorAll('.markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4, .markdown-body h5, .markdown-body h6')
            : [];
        const seen = {};
        const out = [];
        els.forEach(el => {
            const text = (el.textContent || '').trim();
            if (!text)
                return;
            const base = Utils.slugify(text) || 'h';
            let id = base;
            let n = 2;
            while (seen[id])
                id = `${base}-${n++}`;
            seen[id] = true;
            el.id = id;
            out.push({ level: Number(el.tagName.slice(1)), text, id });
        });
        return out;
    }
    renderMetadata(fileContent, file) {
        if (!file)
            return;
        const skill = skillParser.parse(fileContent, file);
        const docType = skill.docType || 'plain';
        // 文档类型挂在主区，CSS 用属性选择器做差异
        document.querySelector('.main-content')?.setAttribute('data-doc-type', docType);
        const metaPanel = document.getElementById('meta-panel');
        const metaContent = document.getElementById('meta-content');
        const metaTitle = metaPanel.querySelector('.meta-title');
        // 面板标题随文档类型变化，明确说明它展示的是什么
        const TITLE = {
            skill: '技能详情',
            agent: 'Agent 详情',
            hook: 'Hook 详情',
            plain: '相关文件',
        };
        if (metaTitle) {
            const label = TITLE[docType] || '详情';
            metaTitle.innerHTML = `<span data-icon="file-text"></span>${label}`;
            if (typeof Icons !== 'undefined')
                Icons.hydrate(metaTitle);
        }
        if (docType === 'plain') {
            // 普通 MD：右侧仅作"相关文件"导航，无相关文件时隐藏整面板
            const html = this.renderRelatedFiles(file);
            if (html) {
                metaContent.innerHTML = html;
                metaPanel.classList.remove('hidden');
            }
            else {
                metaPanel.classList.add('hidden');
            }
        }
        else {
            // skill / agent / hook：右侧展示结构化详情卡（文件信息 / 属性 / 工作流）
            metaContent.innerHTML = skillParser.renderSkillCard(skill);
            metaPanel.classList.remove('hidden');
        }
        // skill 顶部概览卡
        this.renderSkillOverview(skill);
    }
    renderSkillOverview(skill) {
        const wrap = document.getElementById('content-source');
        const old = wrap.querySelector('.skill-overview');
        if (old)
            old.remove();
        if (!skill || skill.docType !== 'skill')
            return;
        const fm = skill.frontmatter || {};
        const tools = Array.isArray(fm.tools) ? fm.tools : (typeof fm.tools === 'string' ? fm.tools.split(/[,\s]+/).filter(Boolean) : []);
        const triggers = Array.isArray(fm.triggers) ? fm.triggers : (fm['when-to-use'] ? [fm['when-to-use']] : []);
        const overview = document.createElement('div');
        overview.className = 'skill-overview';
        overview.innerHTML = `
      <div class="skill-overview-head">
        <span class="skill-badge">SKILL</span>
        <h2>${Utils.escapeHtml(fm.name || skill.file.name)}</h2>
      </div>
      ${fm.description ? `<p class="skill-overview-desc">${Utils.escapeHtml(String(fm.description))}</p>` : ''}
      ${tools.length ? `<div class="skill-overview-row"><span class="row-label">Tools</span><div class="chip-row">${tools.map(t => `<span class="chip">${Utils.escapeHtml(String(t))}</span>`).join('')}</div></div>` : ''}
      ${triggers.length ? `<div class="skill-overview-row"><span class="row-label">When</span><div class="trigger-row">${triggers.map(t => `<span class="trigger">${Utils.escapeHtml(String(t))}</span>`).join('')}</div></div>` : ''}
    `;
        wrap.querySelector('.markdown-body')?.before(overview);
    }
    renderRelatedFiles(currentFile) {
        const all = fileManager.files || [];
        const others = all.filter(f => f.path !== currentFile.path);
        if (!others.length)
            return '';
        // 按目录分组
        const groups = {};
        others.forEach(f => {
            const parts = f.path.split('/').filter(Boolean);
            const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '(根目录)';
            (groups[dir] = groups[dir] || []).push(f);
        });
        const sections = Object.entries(groups).map(([dir, files]) => `
      <div class="meta-section">
        <h4>${Utils.escapeHtml(dir)}</h4>
        <ul class="related-list">
          ${files.map(f => `<li><a href="#" data-related="${Utils.escapeHtml(f.path)}">${Utils.escapeHtml(f.name)}</a></li>`).join('')}
        </ul>
      </div>
    `).join('');
        // 注入 click 后再绑定（用 setTimeout 避免阻塞 innerHTML 写入）
        setTimeout(() => {
            document.querySelectorAll('[data-related]').forEach(a => {
                a.addEventListener('click', (e) => {
                    e.preventDefault();
                    const path = a.dataset.related;
                    const idx = fileManager.files.findIndex(f => f.path === path);
                    if (idx >= 0)
                        fileManager.openFile(idx);
                });
            });
        }, 0);
        return `<div class="related-files"><h3 class="related-title">相关文件</h3>${sections}</div>`;
    }
    updateFilename(name) {
        const el = document.getElementById('current-filename');
        if (name) {
            el.textContent = name;
            el.classList.remove('toolbar-hint');
            document.title = `${name} — MD Reader`;
        }
        else {
            el.textContent = (typeof window !== 'undefined' && window.MdBridge)
                ? '点击左侧菜单 ☰ 打开文件或文件夹'
                : '拖入 .md 文件 · 或点击左侧打开';
            el.classList.add('toolbar-hint');
            document.title = 'MD Reader';
        }
    }
    updateWordCount(count) {
        document.getElementById('word-count').textContent = count;
    }
    updateReadProgress(progress) {
        document.getElementById('read-progress').textContent = `${progress}%`;
        if (fileManager.currentFile)
            storage.setProgress(fileManager.currentFile.absPath || fileManager.currentFile.path, progress);
    }
    handleScroll(el) {
        this.updateReadProgress(toc.updateFromScroll(el));
        this.savePosition(el);
    }
    savePosition(pane) {
        if (!fileManager.currentFile)
            return;
        const headings = pane.querySelectorAll('#content-source h1, #content-source h2, #content-source h3, #content-source h4, #content-source h5, #content-source h6');
        if (!headings.length)
            return;
        const paneTop = pane.getBoundingClientRect().top;
        let bestId = null, bestOffset = 0;
        headings.forEach(h => {
            const top = h.getBoundingClientRect().top - paneTop;
            // 取最接近视口顶且不超过 200px 阈值的 heading
            if (top <= 200 && (bestId === null || top > bestOffset)) {
                bestId = h.id;
                bestOffset = top;
            }
        });
        if (bestId) {
            storage.setPosition(fileManager.currentFile.absPath || fileManager.currentFile.path, { headingId: bestId, offset: bestOffset, savedAt: Date.now() });
        }
    }
    restorePosition(file) {
        if (!file)
            return;
        const pos = storage.getPosition(file.absPath || file.path);
        const pane = document.getElementById('reader-source');
        if (pos && pos.headingId) {
            const target = document.getElementById(pos.headingId);
            if (target) {
                const paneRect = pane.getBoundingClientRect();
                const elRect = target.getBoundingClientRect();
                pane.scrollTop += (elRect.top - paneRect.top) - pos.offset;
                return;
            }
        }
        // 回退：按百分比
        const progress = storage.getProgress(file.absPath || file.path);
        if (progress > 0) {
            pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * (progress / 100);
        }
    }
    clearSearch() {
        const input = document.getElementById('search-input');
        if (input)
            input.value = '';
        this.handleSearch('');
    }
    // ===== 编辑（Markdown 源码）=====
    resetEditing() {
        if (!this._editing)
            return;
        this._editing = false;
        document.body.classList.remove('editing');
    }
    enterEdit() {
        const f = fileManager.currentFile;
        if (!f)
            return;
        const api = window.api;
        if (!f.absPath || !api || !api.fs || typeof api.fs.writeFile !== 'function') {
            toast.warn('当前文件不支持编辑保存');
            return;
        }
        const container = document.getElementById('content-source');
        if (!container)
            return;
        this._editing = true;
        document.body.classList.add('editing');
        container.innerHTML = `
      <div class="edit-bar">
        <span class="edit-hint">编辑：${Utils.escapeHtml(f.name)}</span>
        <button id="edit-cancel" class="btn btn-secondary">取消</button>
        <button id="edit-save" class="btn btn-primary">保存</button>
      </div>
      <textarea id="md-editor" class="md-editor" spellcheck="false"></textarea>`;
        const ta = document.getElementById('md-editor');
        ta.value = f.content || '';
        document.getElementById('edit-cancel').addEventListener('click', () => this.exitEdit());
        document.getElementById('edit-save').addEventListener('click', () => { void this.saveEdit(); });
        ta.focus();
    }
    async saveEdit() {
        const f = fileManager.currentFile;
        const ta = document.getElementById('md-editor');
        if (!f || !ta)
            return;
        const text = ta.value;
        if (text === (f.content || '')) {
            this.exitEdit();
            return;
        }
        try {
            const res = await window.api.fs.writeFile(f.absPath, text);
            if (!res || res.ok === false)
                throw new Error((res && res.error) || '写入失败');
            f.content = text;
            f.size = text.length;
            toast.success(res.synced === false ? '已保存（App 内副本）' : '已保存');
            this.exitEdit();
        }
        catch (e) {
            toast.error('保存失败：' + (e.message || e));
        }
    }
    exitEdit() {
        this.resetEditing();
        const f = fileManager.currentFile;
        if (f)
            void fileManager.openFile(f);
    }
    // ===== 书库工具（安卓端）：占用空间 / 检查原文件夹改动 / 备份 =====
    async refreshLibraryUsage() {
        const el = document.getElementById('library-usage');
        const books = window.api && window.api.books;
        if (!el || !books)
            return;
        try {
            const u = await books.usage();
            const n = (u.books || []).length;
            el.textContent = `书库 ${n} 本 · ${Utils.formatFileSize(u.totalBytes || 0)}`;
        }
        catch (e) {
            el.textContent = '书库';
        }
    }
    async checkBookUpdates() {
        const books = window.api && window.api.books;
        if (!books)
            return;
        const box = document.getElementById('library-updates');
        const res = await books.checkUpdates();
        const list = (res.books || []).filter((b) => b.hasUpdate);
        if (!list.length) {
            toast.info('原文件夹没有新改动');
            if (box) {
                box.classList.add('hidden');
                box.innerHTML = '';
            }
            return;
        }
        if (!box)
            return;
        box.classList.remove('hidden');
        box.innerHTML = list.map((b) => {
            const cnt = (b.changed || []).length + (b.added || []).length + (b.removed || []).length;
            return `<div class="lib-update-row">
        <span class="truncate">${Utils.escapeHtml(b.name || '')}：${cnt} 个文件有改动</span>
        <button class="btn-small lib-sync-btn" data-dir="${Utils.escapeHtml(b.dir)}">同步</button>
      </div>`;
        }).join('');
        box.querySelectorAll('.lib-sync-btn').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const dir = btn.getAttribute('data-dir') || '';
                const r = await books.sync(dir);
                if (r && r.ok) {
                    toast.success('已同步原文件夹的改动');
                    await fileManager.resyncBook(dir);
                    box.classList.add('hidden');
                }
                else {
                    toast.error((r && r.error) || '同步失败');
                }
            });
        });
    }
    handleSearch(query) {
        if (this._editing)
            return;
        const container = document.getElementById('content-source');
        const countEl = document.getElementById('search-count');
        if (!container)
            return;
        // 清掉旧高亮：把 mark.search-hit 替换回原文本
        container.querySelectorAll('mark.search-hit').forEach(m => {
            const parent = m.parentNode;
            parent.replaceChild(document.createTextNode(m.textContent), m);
            parent.normalize();
        });
        this._searchHits = [];
        this._searchIndex = -1;
        const q = (query || '').trim();
        if (!q) {
            countEl.classList.add('hidden');
            this._toggleSearchNav(false);
            return;
        }
        const lower = q.toLowerCase();
        const SKIP = new Set(['SCRIPT', 'STYLE', 'PRE', 'CODE', 'MARK']);
        // 收集所有可见文本节点
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                if (!node.nodeValue || !node.nodeValue.toLowerCase().includes(lower))
                    return NodeFilter.FILTER_REJECT;
                let p = node.parentNode;
                while (p && p !== container) {
                    if (SKIP.has(p.tagName))
                        return NodeFilter.FILTER_REJECT;
                    p = p.parentNode;
                }
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        const hitNodes = [];
        let n;
        while ((n = walker.nextNode()))
            hitNodes.push(n);
        const marks = [];
        hitNodes.forEach(textNode => {
            const text = textNode.nodeValue;
            const lowerText = text.toLowerCase();
            const frag = document.createDocumentFragment();
            let lastIdx = 0;
            let idx;
            while ((idx = lowerText.indexOf(lower, lastIdx)) !== -1) {
                if (idx > lastIdx)
                    frag.appendChild(document.createTextNode(text.slice(lastIdx, idx)));
                const mark = document.createElement('mark');
                mark.className = 'search-hit';
                mark.textContent = text.slice(idx, idx + q.length);
                frag.appendChild(mark);
                marks.push(mark);
                lastIdx = idx + q.length;
            }
            if (lastIdx < text.length)
                frag.appendChild(document.createTextNode(text.slice(lastIdx)));
            textNode.parentNode.replaceChild(frag, textNode);
        });
        this._searchHits = marks;
        countEl.classList.remove('hidden');
        this._toggleSearchNav(marks.length > 0);
        if (marks.length) {
            this.searchStep(1);
        }
        else {
            countEl.textContent = `0/0`;
        }
    }
    _toggleSearchNav(show) {
        const p = document.getElementById('search-prev');
        const n = document.getElementById('search-next');
        if (p)
            p.classList.toggle('hidden', !show);
        if (n)
            n.classList.toggle('hidden', !show);
    }
    searchStep(direction) {
        const hits = this._searchHits || [];
        const countEl = document.getElementById('search-count');
        if (!hits.length) {
            countEl.textContent = `0/0`;
            return;
        }
        if (this._searchIndex >= 0 && hits[this._searchIndex]) {
            hits[this._searchIndex].classList.remove('current');
        }
        this._searchIndex = (this._searchIndex + direction + hits.length) % hits.length;
        if (this._searchIndex < 0)
            this._searchIndex = hits.length - 1;
        const target = hits[this._searchIndex];
        target.classList.add('current');
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        countEl.textContent = `${this._searchIndex + 1}/${hits.length}`;
    }
    saveConfig() {
        storage.setConfig(this.config);
    }
}
const ui = new UI();
//# sourceMappingURL=ui.js.map