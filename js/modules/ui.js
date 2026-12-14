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
        this.render();
    }
    addOrActivateTab(file) {
        // 只同步标签条。不要在这里再去打开文件：打开文件的流程自己会调用这里，
        // 再调 activateTab 会把文件对象当成序号，点标签就切不过去，还会互相调用。
        const existing = this.tabs.findIndex(t => t.file && fileManager.storageKey(t.file) === fileManager.storageKey(file));
        if (existing >= 0) {
            // 标签已存在：把文件对象换成新传进来的这份（重选同一文件时是新读的原文，
            // 不换的话标签还指着旧对象，点标签会把改过的版本又翻出来，盖不掉）
            this.tabs[existing].file = file;
            this.activeTab = existing;
        }
        else {
            const tab = { file, element: null };
            this.tabs.push(tab);
            this.activeTab = this.tabs.length - 1;
        }
        this.render();
    }
    activateTab(idx) {
        if (idx < 0 || idx >= this.tabs.length)
            return;
        // 切走前记住当前阅读位置，回来时恢复
        this.ui.captureTabScroll();
        this.activeTab = idx;
        const tab = this.tabs[idx];
        if (tab.isEmpty) {
            this.ui.showEmptyState();
            this.render();
            return;
        }
        // 标签里存的是文件对象。openFile 要的是列表序号，所以走 openLocalFile。
        void fileManager.openLocalFile(tab.file);
        // 切标签后清掉上一个文档的搜索命中，避免还显示「Chrome 3/13」
        this.ui.clearSearchUI();
    }
    closeTab(idx) {
        if (idx < 0 || idx >= this.tabs.length)
            return;
        const wasActive = idx === this.activeTab;
        this.tabs.splice(idx, 1);
        // 关掉当前标签左边的项时，activeTab 要跟着左移，否则下标悬空，
        // 最后一项被当成「非当前」关掉时不会进空态，正文还留在屏幕上。
        if (!wasActive && idx < this.activeTab) {
            this.activeTab -= 1;
        }
        if (this.tabs.length === 0) {
            this.activeTab = -1;
            this.hideBar();
            this.ui.showEmptyState();
            this.render();
            return;
        }
        if (wasActive) {
            const newIdx = Math.min(idx, this.tabs.length - 1);
            this.activateTab(newIdx);
        }
        this.render();
    }
    // 只开了一个文件时不显示文件标签条：顶栏左边已经是文件名，对齐预览稿的单行顶栏。
    // 打开两个及以上标签时才出现，多标签切换功能保留。
    showBar() { this.bar?.classList.toggle('hidden', this.tabs.length <= 1); }
    hideBar() { if (this.tabs.length <= 1)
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
        <span class="tab-close" data-close="${i}" role="button" aria-label="关闭" title="关闭">${Icons.x({ size: 12 })}</span>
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
        this.showBar();
        // 当前标签被挤出可视区时滚回来
        const active = this.list.querySelector('.tab-item.active');
        if (active && typeof active.scrollIntoView === 'function') {
            active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        }
    }
}
class UI {
    constructor() {
        this.config = storage.getConfig();
        if (!this.config.reading)
            this.config.reading = { ...READING_DEFAULTS };
        // 主题迁移：老配置里 'sepia'（护眼）就是现在的羊皮纸；老 'light' 是纯白，
        // 原样保留，不重置用户已有的选择。新用户日间默认羊皮纸。
        if (this.config.theme === 'sepia') {
            this.config.theme = 'light';
            this.config.dayVariant = 'parchment';
        }
        if (this.config.dayVariant !== 'parchment' && this.config.dayVariant !== 'white') {
            this.config.dayVariant = this.config.theme === 'light' ? 'white' : 'parchment';
        }
        this._dragDepth = 0;
        this._mqDark = window.matchMedia('(prefers-color-scheme: dark)');
    }
    init() {
        if (typeof Icons !== 'undefined')
            Icons.hydrate(document);
        this.applyTheme(this.config.theme);
        this.zoom = (typeof ZoomController !== 'undefined') ? new ZoomController(this) : null;
        this.applyReading(this.config.reading);
        this.zoom?.apply();
        this.zoom?.bind();
        this.tabs = new TabManager(this);
        this._tabScroll = Object.create(null);
        this.setupEventListeners();
        this.setupDropZone();
        this.updateEmptyHint();
        // auto 主题：跟随系统变化
        this._mqDark.addEventListener('change', () => {
            if (this.config.theme === 'auto')
                this.applyTheme('auto');
        });
        // 刷新后恢复上次打开的标签与正文（浏览器尤其需要）
        if (typeof fileManager !== 'undefined' && typeof fileManager.restoreOpenSession === 'function') {
            void fileManager.restoreOpenSession();
        }
    }
    setupEventListeners() {
        // 标签切换
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
        });
        // 破图占位：相对图片解析不到时，不让浏览器显示超大 alt 字。
        // error 事件不冒泡，用捕获阶段在内容区统一接住。
        document.getElementById('content-source')?.addEventListener('error', (e) => {
            const img = e.target;
            if (!img || img.tagName !== 'IMG')
                return;
            if (typeof fileManager !== 'undefined' && typeof fileManager.handleImageError === 'function') {
                fileManager.handleImageError(img);
            }
        }, true);
        // 文件打开
        document.getElementById('open-file-btn').addEventListener('click', () => document.getElementById('file-input').click());
        document.getElementById('open-folder-btn').addEventListener('click', () => { void fileManager.pickAndLoadFolder(); });
        document.getElementById('clear-files-btn')?.addEventListener('click', () => fileManager.clearFiles());
        document.getElementById('file-input').addEventListener('change', async (e) => {
            if (!e.target.files.length)
                return;
            // 打开刚选中的文件，不要落到列表第 0 项（列表里可能已有更早打开的文档）
            const loaded = await fileManager.loadFiles(e.target.files);
            if (loaded.length) {
                // 一次选多个文件：每个都进标签栏（之前只给第一个建标签，其余只进最近打开）
                // 先把标签都建好，再打开第一个；openLocalFile 会把当前标签切回第一个
                loaded.forEach((f) => this.tabs.addOrActivateTab(f));
                await fileManager.openLocalFile(loaded[0]);
                // 手机：从抽屉里「打开文件」选完后收起抽屉，否则抽屉还盖着刚打开的正文
                if (window.matchMedia('(max-width: 640px)').matches)
                    this.closeMobileDrawer();
            }
            e.target.value = '';
        });
        document.getElementById('folder-input')?.addEventListener('change', async (e) => {
            if (!e.target.files.length)
                return;
            // 文件夹是用来浏览文件树的，只打开第一个；整文件夹每个文件都建标签会淹没标签栏
            const loaded = await fileManager.loadFiles(e.target.files);
            if (loaded.length)
                await fileManager.openLocalFile(loaded[0]);
            e.target.value = '';
        });
        // 远程模式：上传
        document.getElementById('upload-btn')?.addEventListener('click', () => {
            document.getElementById('file-input').click();
        });
        // 放弃更改：回到打开时的原文（⋯ 菜单里）
        document.getElementById('revert-file-btn')?.addEventListener('click', () => {
            document.getElementById('toolbar-more-menu')?.classList.add('hidden');
            if (typeof liveEditor !== 'undefined' && liveEditor.revertToOriginal) {
                void liveEditor.revertToOriginal();
            }
        });
        // 缩放：顶栏按钮开菜单；百分比 / 适应宽度 / 适应页面 / 加减档
        const zoomBtn = document.getElementById('zoom-label-btn');
        const zoomMenu = document.getElementById('zoom-menu');
        zoomBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            zoomMenu?.classList.toggle('hidden');
        });
        document.addEventListener('click', (e) => {
            if (!zoomMenu || zoomMenu.classList.contains('hidden'))
                return;
            if (zoomMenu.contains(e.target) || e.target === zoomBtn)
                return;
            zoomMenu.classList.add('hidden');
        });
        document.querySelectorAll('[data-zoom-percent]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.zoom?.setPercent(Number(btn.dataset.zoomPercent));
                zoomMenu?.classList.add('hidden');
                document.getElementById('toolbar-more-menu')?.classList.add('hidden');
            });
        });
        document.querySelectorAll('[data-zoom-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.zoom?.setMode(btn.dataset.zoomMode);
                zoomMenu?.classList.add('hidden');
                document.getElementById('toolbar-more-menu')?.classList.add('hidden');
            });
        });
        document.querySelectorAll('[data-zoom-step]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.zoom?.step(Number(btn.dataset.zoomStep) || 1);
            });
        });
        // 主题：顶栏一个太阳/月亮按钮点一下换昼夜；跟随系统、日间底色在「⋯」里
        document.querySelectorAll('.theme-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                this.applyTheme(btn.dataset.theme);
                this.saveConfig();
            });
        });
        document.querySelectorAll('[data-day-variant]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.applyDayVariant(btn.dataset.dayVariant);
            });
        });
        document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
            const stored = this.config.theme;
            const resolved = stored === 'auto'
                ? (this._mqDark.matches ? 'dark' : 'light')
                : stored;
            this.applyTheme(resolved === 'dark' ? 'light' : 'dark');
            this.saveConfig();
        });
        const moreBtn = document.getElementById('toolbar-more-btn');
        const moreMenu = document.getElementById('toolbar-more-menu');
        moreBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = moreMenu.classList.toggle('hidden') === false;
            moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
        document.addEventListener('click', (e) => {
            if (!moreMenu || moreMenu.classList.contains('hidden'))
                return;
            if (moreMenu.contains(e.target) || e.target === moreBtn)
                return;
            if (document.getElementById('reading-popover')?.contains(e.target))
                return;
            moreMenu.classList.add('hidden');
            moreBtn?.setAttribute('aria-expanded', 'false');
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
        document.getElementById('shortcuts-toolbar-btn')?.addEventListener('click', () => {
            shortcutsModal.classList.remove('hidden');
            document.getElementById('reading-popover')?.classList.add('hidden');
        });
        document.getElementById('reading-toolbar-btn')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const pop = document.getElementById('reading-popover');
            const menu = document.getElementById('toolbar-more-menu');
            menu?.classList.add('hidden');
            pop?.classList.toggle('hidden');
        });
        shortcutsModal?.querySelectorAll('[data-close-modal]').forEach(el => {
            el.addEventListener('click', () => shortcutsModal.classList.add('hidden'));
        });
        // 侧边栏/元数据
        document.getElementById('toggle-sidebar').addEventListener('click', () => {
            const sidebar = document.getElementById('sidebar');
            // 手机抽屉开着时，「折叠侧栏」应关掉抽屉，而不是只 toggling collapsed（collapsed+mobile-open 仍显示）
            if (window.matchMedia('(max-width: 640px)').matches && sidebar.classList.contains('mobile-open')) {
                this.closeMobileDrawer();
                return;
            }
            sidebar.classList.toggle('collapsed');
        });
        document.getElementById('toggle-meta').addEventListener('click', () => {
            const panel = document.getElementById('meta-panel');
            if (window.matchMedia('(max-width: 640px)').matches) {
                panel.classList.remove('hidden');
                panel.classList.toggle('mobile-sheet-open');
                this.metaPanelClosedByUser = !panel.classList.contains('mobile-sheet-open');
                return;
            }
            panel.classList.toggle('hidden');
            this.metaPanelClosedByUser = panel.classList.contains('hidden');
        });
        document.getElementById('mobile-meta-btn')?.addEventListener('click', () => {
            const panel = document.getElementById('meta-panel');
            panel.classList.remove('hidden');
            panel.classList.toggle('mobile-sheet-open');
        });
        const doSave = () => {
            if (typeof liveEditor !== 'undefined' && liveEditor.save)
                void liveEditor.save();
        };
        document.getElementById('save-file-btn')?.addEventListener('click', doSave);
        document.getElementById('mobile-save-btn')?.addEventListener('click', doSave);
        const doEnterEdit = () => {
            if (typeof liveEditor !== 'undefined' && liveEditor.enterEditMode)
                liveEditor.enterEditMode();
        };
        const doLeaveEdit = () => {
            if (typeof liveEditor !== 'undefined' && liveEditor.leaveEditMode)
                void liveEditor.leaveEditMode();
            document.getElementById('toolbar-more-menu')?.classList.add('hidden');
            document.getElementById('toolbar-more-btn')?.setAttribute('aria-expanded', 'false');
        };
        document.getElementById('edit-file-btn')?.addEventListener('click', doEnterEdit);
        document.getElementById('done-edit-btn')?.addEventListener('click', doLeaveEdit);
        document.getElementById('done-edit-menu-btn')?.addEventListener('click', doLeaveEdit);
        const openSearch = () => {
            document.body.classList.add('search-open');
            const btn = document.getElementById('search-toggle-btn');
            if (btn)
                btn.setAttribute('aria-expanded', 'true');
            const input = document.getElementById('search-input');
            if (input) {
                input.focus();
                input.select?.();
            }
        };
        const closeSearch = () => {
            document.body.classList.remove('search-open');
            const btn = document.getElementById('search-toggle-btn');
            if (btn)
                btn.setAttribute('aria-expanded', 'false');
            const input = document.getElementById('search-input');
            if (input) {
                // 收起时清掉高亮，避免阅读时还留着搜索痕迹
                input.value = '';
                this.handleSearch('');
                input.blur();
            }
        };
        document.getElementById('search-toggle-btn')?.addEventListener('click', () => {
            if (document.body.classList.contains('search-open'))
                closeSearch();
            else
                openSearch();
        });
        document.getElementById('search-close-btn')?.addEventListener('click', closeSearch);
        this._openSearch = openSearch;
        this._closeSearch = closeSearch;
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
                if (typeof this._closeSearch === 'function')
                    this._closeSearch();
            }
        });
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
        // 缩放：Ctrl/Cmd+加减号按档缩放，Ctrl/Cmd+0 回 100%（编辑态也能用）
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0')) {
            e.preventDefault();
            if (e.key === '0')
                this.zoom?.setPercent(100);
            else
                this.zoom?.step(e.key === '-' ? -1 : 1);
            return;
        }
        if (e.key === 'F3') {
            e.preventDefault();
            this.searchStep(e.shiftKey ? -1 : 1);
            return;
        }
        // ? 打开快捷键：阅读区是 contenteditable，不能等 inEditable 放行
        if (e.key === '?' || (e.shiftKey && e.key === '/')) {
            if (!(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'))) {
                e.preventDefault();
                shortcutsModal?.classList.toggle('hidden');
                return;
            }
        }
        // Esc 关弹窗 / 关手机抽屉
        if (e.key === 'Escape') {
            if (typeof cmdPalette !== 'undefined' && cmdPalette.isOpen()) {
                cmdPalette.close();
                return;
            }
            if (shortcutsModal && !shortcutsModal.classList.contains('hidden')) {
                shortcutsModal.classList.add('hidden');
                return;
            }
            const sidebar = document.getElementById('sidebar');
            if (sidebar && sidebar.classList.contains('mobile-open')) {
                this.closeMobileDrawer();
                return;
            }
            const meta = document.getElementById('meta-panel');
            if (meta && meta.classList.contains('mobile-sheet-open')) {
                meta.classList.remove('mobile-sheet-open');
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
                {
                    const panel = document.getElementById('meta-panel');
                    panel.classList.toggle('hidden');
                    this.metaPanelClosedByUser = panel.classList.contains('hidden');
                }
                break;
            case '1':
            case '2':
            case '3':
            case '4': {
                e.preventDefault();
                // 1 日间 / 2 夜间 / 3 换日间底色（羊皮纸↔纯白）/ 4 跟随系统
                if (e.key === '1')
                    this.applyTheme('light');
                else if (e.key === '2')
                    this.applyTheme('dark');
                else if (e.key === '3')
                    this.applyDayVariant(this.config.dayVariant === 'parchment' ? 'white' : 'parchment');
                else
                    this.applyTheme('auto');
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
            // 拖进来的文件也打开这一批里的第一份，而不是总打开列表第 0 项
            const loaded = await fileManager.loadFiles(e.dataTransfer.files);
            if (loaded.length) {
                // 一次拖多个文件：每个都进标签栏，再打开第一个
                loaded.forEach((f) => this.tabs.addOrActivateTab(f));
                await fileManager.openLocalFile(loaded[0]);
            }
        });
    }
    setupMobileDrawer() {
        const sidebar = document.getElementById('sidebar');
        const overlay = document.getElementById('sidebar-overlay');
        const menuBtn = document.getElementById('mobile-menu-btn');
        if (!sidebar || !overlay)
            return;
        const mobileMq = window.matchMedia('(max-width: 640px)');
        const isMobile = () => mobileMq.matches;
        const open = () => {
            // 桌面端左右栏是布局列，不允许用遮罩抽屉盖住正文
            if (!isMobile())
                return;
            sidebar.classList.add('mobile-open');
            overlay.classList.add('visible');
        };
        const close = () => {
            sidebar.classList.remove('mobile-open');
            overlay.classList.remove('visible');
        };
        this._openMobileDrawer = open;
        this._closeMobileDrawer = close;
        menuBtn?.addEventListener('click', () => {
            // 移动端：开/关抽屉；桌面端：收起/展开侧栏（折叠后此按钮是唯一的再次展开入口）
            if (isMobile()) {
                sidebar.classList.contains('mobile-open') ? close() : open();
            }
            else {
                close();
                sidebar.classList.toggle('collapsed');
            }
        });
        overlay.addEventListener('click', close);
        // 选中文件后自动关闭抽屉
        document.getElementById('file-tree')?.addEventListener('click', (e) => {
            if (e.target.closest('.file-item') && sidebar.classList.contains('mobile-open'))
                close();
        });
        // 边缘右滑打开抽屉：仅窄屏
        let touchStartX = 0, touchStartY = 0, tracking = false;
        document.addEventListener('touchstart', (e) => {
            if (!isMobile() || e.touches.length !== 1)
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
            if (!isMobile())
                return;
            const t = e.changedTouches[0];
            const dx = t.clientX - touchStartX;
            const dy = Math.abs(t.clientY - touchStartY);
            // 水平右滑 > 50px 且垂直位移小 → 打开
            if (dx > 50 && dy < 40 && !sidebar.classList.contains('mobile-open'))
                open();
        }, { passive: true });
        // 从窄屏回到宽屏时清掉抽屉状态，避免遮罩残留
        const onViewportChange = (e) => {
            if (!e.matches)
                close();
        };
        if (typeof mobileMq.addEventListener === 'function') {
            mobileMq.addEventListener('change', onViewportChange);
        }
        else if (typeof mobileMq.addListener === 'function') {
            mobileMq.addListener(onViewportChange);
        }
    }
    switchTab(tab) {
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tab);
        });
        document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden'));
        document.getElementById(`panel-${tab}`).classList.remove('hidden');
    }
    // 主题三档：light（日间）/ dark（夜间）/ auto（跟随系统）。
    // 日间底色另由 dayVariant 定：'parchment'（羊皮纸，默认）/ 'white'（纯白）。
    // 老的 'sepia'（护眼）就是羊皮纸，见构造函数里的迁移。
    applyTheme(theme) {
        if (theme)
            this.config.theme = theme;
        const stored = this.config.theme || 'dark';
        const resolved = stored === 'auto' ? (this._mqDark.matches ? 'dark' : 'light') : stored;
        document.body.classList.remove('theme-dark', 'theme-sepia', 'theme-parchment');
        document.documentElement.classList.remove('theme-dark', 'theme-sepia', 'theme-parchment');
        if (resolved === 'dark') {
            document.body.classList.add('theme-dark');
            document.documentElement.classList.add('theme-dark');
        }
        else if (this.config.dayVariant === 'parchment') {
            document.body.classList.add('theme-parchment');
            document.documentElement.classList.add('theme-parchment');
        }
        // 跟随系统按钮的高亮
        document.querySelectorAll('.theme-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.theme === stored);
        });
        // 日间底色小色块的高亮（⋯ 菜单和阅读样式里各有一份）
        document.querySelectorAll('[data-day-variant]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.dayVariant === this.config.dayVariant);
        });
        // 太阳/月亮一键切换的提示
        const toggle = document.getElementById('theme-toggle-btn');
        if (toggle) {
            toggle.setAttribute('aria-label', resolved === 'dark' ? '切换到日间' : '切换到夜间');
            toggle.setAttribute('title', resolved === 'dark' ? '切换到日间' : '切换到夜间');
        }
        document.body.style.colorScheme = resolved === 'dark' ? 'dark' : 'light';
    }
    // 日间底色：羊皮纸 / 纯白（只在日间生效，夜间不用它）
    applyDayVariant(variant) {
        if (variant !== 'parchment' && variant !== 'white')
            return;
        this.config.dayVariant = variant;
        this.applyTheme();
        this.saveConfig();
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
        // 行宽档变了，缩放的基准栏宽跟着变，适应模式要重算
        this.zoom?.apply();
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
            // 只读渲染的后处理：标题 {#id} 藏起、::: 容器转提示块（大文件不走 Milkdown 插件）
            if (typeof markdownParser !== 'undefined' && typeof markdownParser.postProcessRendered === 'function') {
                try {
                    markdownParser.postProcessRendered(container.querySelector('.markdown-body') || container);
                }
                catch (e) {
                    console.warn('[Render] 后处理失败', e);
                }
            }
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
        if (typeof liveEditor !== 'undefined' && liveEditor.destroy) {
            void liveEditor.destroy();
        }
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
                // 重新注入 heading id（toc 用）
                const headings = markdownParser.extractHeadings(content);
                container.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((el, i) => {
                    if (headings[i])
                        el.id = headings[i].id;
                });
                // 只读渲染的后处理：标题 {#id} 藏起、::: 容器转提示块
                if (typeof markdownParser !== 'undefined' && typeof markdownParser.postProcessRendered === 'function') {
                    try {
                        markdownParser.postProcessRendered(body);
                    }
                    catch (e) {
                        console.warn('[Render] 后处理失败', e);
                    }
                }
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
                    await navigator.clipboard.writeText(text);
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
                        toast.error('复制失败，浏览器拒绝写入剪贴板');
                    btn.innerHTML = `<span class="copy-label">复制失败</span>`;
                }
            });
        });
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
            metaTitle.textContent = label;
        }
        if (docType === 'plain') {
            // 普通 MD：右侧是三块浮板里的「相关文件」。没有其他文件时也留着这一栏，保持预览稿的三栏。
            const html = this.renderRelatedFiles(file);
            metaContent.innerHTML = html || `<div class="related-files"><p class="related-empty">没有其他文件</p></div>`;
            if (!this.metaPanelClosedByUser)
                metaPanel.classList.remove('hidden');
        }
        else {
            // skill / agent / hook：右侧展示结构化详情卡（文件信息 / 属性 / 工作流）
            metaContent.innerHTML = skillParser.renderSkillCard(skill);
            if (!this.metaPanelClosedByUser)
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
        return `<div class="related-files">${sections}</div>`;
    }
    updateFilename(name) {
        const el = document.getElementById('current-filename');
        if (name) {
            el.textContent = name;
            el.title = name;
            el.classList.remove('toolbar-hint');
            document.title = `${name} — MD Reader`;
        }
        else {
            el.textContent = this.emptyHintText();
            el.title = '';
            el.classList.add('toolbar-hint');
            document.title = 'MD Reader';
        }
    }
    emptyHintText() {
        if (window.matchMedia('(max-width: 640px)').matches) {
            return '点左上角菜单 → 打开文件';
        }
        return '打开左侧文件，或拖入 .md';
    }
    updateEmptyHint() {
        const el = document.getElementById('current-filename');
        if (el && el.classList.contains('toolbar-hint')) {
            el.textContent = this.emptyHintText();
        }
    }
    updateWordCount(count) {
        document.getElementById('word-count').textContent = count;
    }
    updateReadProgress(progress) {
        document.getElementById('read-progress').textContent = `${progress}%`;
        if (fileManager.currentFile) {
            const key = fileManager.currentFile.absPath || fileManager.currentFile.path;
            fileManager.currentFile.readProgress = progress;
            storage.setProgress(key, progress);
        }
    }
    handleScroll(el) {
        // 恢复期间不重算进度：内容可能还没排完版，算出的 0 会盖掉已存的好进度；
        // 位置保存、会话保存照常跑
        if (!this._restoring)
            this.updateReadProgress(toc.updateFromScroll(el));
        this.savePosition(el);
        this.captureTabScroll();
        if (typeof fileManager !== 'undefined' && typeof fileManager.schedulePersistSession === 'function') {
            fileManager.schedulePersistSession();
        }
    }
    captureTabScroll() {
        if (!fileManager.currentFile)
            return;
        // 刷新后按顺序重开各个标签时，阅读区还停在顶部、位置也还没恢复；
        // 这时记下来会把会话里存好的位置和锚点盖成 0。恢复期间不记。
        if (fileManager._restoringSession)
            return;
        // 切到另一个标签后、它的位置还没恢复前，不记（见 file-manager openFile）
        if (this._suspendTabScrollCapture)
            return;
        const key = fileManager.storageKey(fileManager.currentFile);
        const pane = document.getElementById('reader-source');
        if (!pane)
            return;
        if (!this._tabScroll)
            this._tabScroll = Object.create(null);
        this._tabScroll[key] = pane.scrollTop;
        if (!this._tabAnchor)
            this._tabAnchor = Object.create(null);
        const anchor = this.captureAnchor(pane);
        if (anchor)
            this._tabAnchor[key] = anchor;
    }
    // 视口顶部落在哪个正文块上、离那块顶部多少像素。
    // 刷新后屏幕外的代码块先是较矮的占位，按像素恢复会偏；按“第几块 + 偏移”恢复不受上面高度变化影响。
    proseChildren(pane) {
        const pm = pane.querySelector('.ProseMirror');
        if (!pm)
            return null;
        // 开头的虚拟光标是装饰节点，不是正文块：编辑过后它会有高度，刷新后没点过正文时高度为 0。
        // 按高度决定算不算，会让“第几块”在编辑前后差 1，刷新恢复就落到下一块。装饰节点一律不算。
        return [...pm.children].filter((el) => !el.classList.contains('ProseMirror-widget') && !el.classList.contains('prosemirror-virtual-cursor'));
    }
    captureAnchor(pane) {
        const kids = this.proseChildren(pane);
        if (!kids || !kids.length)
            return null;
        const paneTop = pane.getBoundingClientRect().top;
        for (let i = 0; i < kids.length; i++) {
            const r = kids[i].getBoundingClientRect();
            if (r.bottom > paneTop + 1)
                return { i, off: Math.round(r.top - paneTop), h: Math.round(r.height) };
        }
        return null;
    }
    applyAnchor(pane, anchor) {
        if (!anchor || typeof anchor.i !== 'number')
            return false;
        const kids = this.proseChildren(pane);
        const el = kids && kids[anchor.i];
        if (!el)
            return false;
        const paneTop = pane.getBoundingClientRect().top;
        let off = anchor.off || 0;
        // 视口顶部落在代码块中间时，刷新后这块若还是较矮的占位（或反过来），
        // 按记下的块高把偏移换成块内比例，等它换成真实高度后再换回来。
        // 只对代码块按比例换算：代码块的占位和真实内容是整块一起变高变矮。
        // 表格块高度变了多半是底下多出或少了「左右滑动看更多列」提示，行本身没变，按比例换算反而会偏。
        if (off < 0 && anchor.h > 0 && el.classList.contains('milkdown-code-block')) {
            const h = Math.round(el.getBoundingClientRect().height);
            if (h > 0 && Math.abs(h - anchor.h) > 2)
                off = Math.round(off * h / anchor.h);
        }
        const delta = (el.getBoundingClientRect().top - paneTop) - off;
        if (Math.abs(delta) > 1)
            pane.scrollTop += delta;
        return true;
    }
    restoreTabScroll(file) {
        if (!file)
            return;
        const key = fileManager.storageKey(file);
        const pane = document.getElementById('reader-source');
        if (!pane || !this._tabScroll)
            return;
        if (typeof this._tabScroll[key] === 'number') {
            pane.scrollTop = this._tabScroll[key];
            return true;
        }
        return false;
    }
    // 刷新恢复后的一小段时间里，编辑器还会继续排版（代码块工具条、字体等），
    // 浏览器的滚动锚定会把阅读区再往下带几十像素。这里盯住恢复的位置，
    // 期间只要不是用户自己滚（滚轮、触摸、按键、按下），被带走就拉回来。
    holdRestoredScroll(file, pane, target, anchor) {
        if (typeof target !== 'number' && !anchor)
            return;
        if (this._holdScrollCancel)
            this._holdScrollCancel();
        const key = fileManager.storageKey(file);
        let stopped = false;
        const stop = () => {
            if (stopped)
                return;
            stopped = true;
            clearInterval(timer);
            clearTimeout(endTimer);
            for (const ev of ['wheel', 'touchstart', 'touchmove', 'keydown', 'mousedown', 'pointerdown']) {
                window.removeEventListener(ev, stop, true);
            }
            pane.removeEventListener('scroll', onScroll);
            this._holdScrollCancel = null;
        };
        const onScroll = () => {
            if (stopped)
                return;
            if (!fileManager.currentFile || fileManager.storageKey(fileManager.currentFile) !== key) {
                stop();
                return;
            }
            if (anchor && this.proseChildren(pane)) {
                const before = pane.scrollTop;
                this.applyAnchor(pane, anchor);
                if (Math.abs(pane.scrollTop - before) > 1) {
                    this._restoring = true;
                    setTimeout(() => { this._restoring = false; }, 150);
                }
                return;
            }
            if (typeof target === 'number' && Math.abs(pane.scrollTop - target) > 1) {
                // 拉回时触发的滚动事件不算用户滚动，不拿它重算进度
                this._restoring = true;
                pane.scrollTop = target;
                setTimeout(() => { this._restoring = false; }, 150);
            }
        };
        const timer = setInterval(onScroll, 100);
        const endTimer = setTimeout(stop, 3000);
        for (const ev of ['wheel', 'touchstart', 'touchmove', 'keydown', 'mousedown', 'pointerdown']) {
            window.addEventListener(ev, stop, true);
        }
        pane.addEventListener('scroll', onScroll);
        this._holdScrollCancel = stop;
    }
    clearSearchUI() {
        const searchInput = document.getElementById('search-input');
        if (searchInput)
            searchInput.value = '';
        this.handleSearch('');
    }
    closeMobileDrawer() {
        if (typeof this._closeMobileDrawer === 'function')
            this._closeMobileDrawer();
        else {
            document.getElementById('sidebar')?.classList.remove('mobile-open');
            document.getElementById('sidebar-overlay')?.classList.remove('visible');
        }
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
        // 会话恢复时多个 openFile 会排队 rAF；轮到旧文件时当前文件已换了，跳过，
        // 否则会把上一篇的位置套到当前正文上，还把算错的进度存到当前文件
        if (fileManager.currentFile && fileManager.storageKey(fileManager.currentFile) !== fileManager.storageKey(file))
            return;
        const pane = document.getElementById('reader-source');
        if (!pane)
            return;
        // 从带 #锚点 的相对链接点进来的：不回到上次读到的位置，直接停在链接指的那一节
        if (typeof fileManager.applyPendingLinkFragment === 'function' && fileManager.applyPendingLinkFragment(file)) {
            if (this._holdScrollCancel)
                this._holdScrollCancel();
            return;
        }
        // 恢复时只显示已存进度、不重算存盘：内容还没排完版时 scrollHeight≈clientHeight，
        // updateFromScroll 会算出 0，存回去就把好进度盖掉了；等用户滚动时再正常重算
        const savedProgress = storage.getProgress(file.absPath || file.path) || file.readProgress || 0;
        const showSaved = () => {
            document.getElementById('read-progress').textContent = `${savedProgress}%`;
            if (fileManager.currentFile)
                fileManager.currentFile.readProgress = savedProgress;
        };
        // 恢复动作本身会触发滚动事件，600ms 内忽略进度重算
        this._restoring = true;
        setTimeout(() => { this._restoring = false; }, 600);
        // 优先用本标签记下的滚动位置，避免新开文档继承上一篇的文末空白
        if (this.restoreTabScroll(file)) {
            const anchor = this._tabAnchor ? this._tabAnchor[fileManager.storageKey(file)] : null;
            if (anchor)
                this.applyAnchor(pane, anchor);
            showSaved();
            this.holdRestoredScroll(file, pane, pane.scrollTop, anchor);
            return;
        }
        const pos = storage.getPosition(file.absPath || file.path);
        if (pos && pos.headingId) {
            const target = document.getElementById(pos.headingId) ||
                document.querySelector(`#content-source [id="${CSS.escape(pos.headingId)}"]`);
            if (target) {
                const paneRect = pane.getBoundingClientRect();
                const elRect = target.getBoundingClientRect();
                pane.scrollTop += (elRect.top - paneRect.top) - (pos.offset || 0);
                showSaved();
                return;
            }
        }
        // 回退：按百分比
        const progress = savedProgress;
        if (progress > 0) {
            const scrollable = pane.scrollHeight - pane.clientHeight;
            if (scrollable > 0)
                pane.scrollTop = Math.round(scrollable * progress / 100);
        }
        else {
            pane.scrollTop = 0;
        }
        showSaved();
    }
    handleSearch(query) {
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
        if (marks.length) {
            this.searchStep(1);
        }
        else {
            countEl.textContent = `0/0`;
        }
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