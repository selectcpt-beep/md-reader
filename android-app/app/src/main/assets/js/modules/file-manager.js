"use strict";
// 本地文件管理（S3）：原生目录选择 + IPC 读取，无远程
// path = 相对路径（文件树/展示）；absPath = 绝对路径（进度/历史/读取的唯一键）
class FileManager {
    files = [];
    currentFile = null;
    rootPath = null;
    storageKey(file) {
        return file.absPath || file.path;
    }
    // 原生对话框选择文件夹 → 递归扫描 → 生成文件树
    async pickAndLoadFolder() {
        try {
            const { canceled, folderPath } = await window.api.fs.pickFolder();
            if (canceled || !folderPath)
                return;
            this.rootPath = folderPath;
            toast.info('扫描文件夹中…', 3000);
            await window.api.app.setRecentFolder(folderPath);
            const scanned = await this.scanDir(folderPath, folderPath, 0);
            const added = scanned.filter((f) => !this.files.some((ef) => ef.absPath === f.absPath));
            this.files.push(...added);
            this._saveWorkspace(this.files);
            this.renderFileTree();
            toast.success(`已加载 ${this.files.length} 个可预览文件`);
            try {
                if (typeof ui !== 'undefined' && ui.refreshLibraryUsage)
                    void ui.refreshLibraryUsage();
            }
            catch (e) { /* ignore */ }
        }
        catch (e) {
            console.error('[FileManager] 打开文件夹失败', e);
            toast.error('打开文件夹失败：' + e.message);
        }
    }
    // 递归扫描（限制深度防死循环），只收可预览文件
    async scanDir(root, current, depth) {
        if (depth > 50)
            return [];
        const out = [];
        const { nodes } = await window.api.fs.readDir(current);
        for (const node of nodes) {
            if (node.isDir) {
                out.push(...(await this.scanDir(root, node.absPath, depth + 1)));
            }
            else if (node.previewable) {
                const rel = this.relPath(root, node.absPath);
                out.push({
                    name: node.name,
                    path: rel,
                    absPath: node.absPath,
                    size: node.size,
                    content: null,
                    readProgress: storage.getProgress(node.absPath),
                    lastOpened: 0,
                });
            }
        }
        return out;
    }
    relPath(root, abs) {
        const r = root.replace(/\\/g, '/');
        const a = abs.replace(/\\/g, '/');
        return a.startsWith(r + '/') ? a.slice(r.length + 1) : a;
    }
    // File 对象（拖拽 / 文件选择）→ FileReader 读取
    loadFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const content = String(e.target?.result ?? '');
                resolve({
                    name: file.name,
                    path: file.webkitRelativePath || file.name,
                    size: file.size,
                    lastModified: file.lastModified,
                    content,
                    readProgress: storage.getProgress(file.webkitRelativePath || file.name),
                    lastOpened: 0,
                });
            };
            reader.onerror = () => reject(new Error('文件读取失败'));
            reader.readAsText(file);
        });
    }
    async loadFiles(files) {
        const loaded = [];
        for (const f of Array.from(files)) {
            if (f.name.endsWith('.md') || f.name.endsWith('.markdown') || f.name.endsWith('.txt')) {
                try {
                    loaded.push(await this.loadFile(f));
                }
                catch (err) {
                    console.error('Failed:', f.name, err);
                }
            }
        }
        for (const f of loaded) {
            const key = this.storageKey(f);
            const idx = this.files.findIndex((ef) => this.storageKey(ef) === key);
            if (idx < 0)
                this.files.push(f);
            else
                this.files[idx] = f;
        }
        this._saveWorkspace(this.files);
        this.renderFileTree();
        return loaded;
    }
    _saveWorkspace(files) {
        if (!files.length) {
            storage.set('workspace_files', []);
            return;
        }
        const first = files[0];
        const parts = (first.path || first.name).split('/').filter(Boolean);
        const rootName = parts.length > 1 ? parts[0] : '(单文件)';
        storage.set('last_workspace', {
            rootName,
            fileCount: files.length,
            paths: files.slice(0, 200).map((f) => f.path),
            openedAt: Date.now(),
        });
        // 文件清单落盘：重启后自动恢复（手机端不用每次重新选文件夹）
        storage.set('workspace_files', files.slice(0, 500).map((f) => ({
            name: f.name,
            path: f.path,
            absPath: f.absPath || null,
            size: f.size,
            lastOpened: f.lastOpened || 0,
        })));
    }
    /** 重启后恢复上次的文件清单并打开上次那篇（文件还在磁盘上才恢复，否则清空） */
    async restoreLastWorkspace() {
        if (this.files.length)
            return;
        const saved = storage.get('workspace_files', null);
        if (!Array.isArray(saved) || !saved.length)
            return;
        const files = saved
            .filter((f) => f && f.absPath)
            .map((f) => ({
            name: f.name || String(f.path || '').split('/').pop() || String(f.absPath).split('/').pop() || '未命名',
            path: f.path || f.name || String(f.absPath).split('/').pop() || '',
            absPath: f.absPath,
            size: f.size || 0,
            content: null,
            readProgress: storage.getProgress(f.absPath),
            lastOpened: f.lastOpened || 0,
        }));
        if (!files.length)
            return;
        // 先确认副本还在（被清掉/系统清了缓存就不恢复这一摊）
        try {
            await window.api.fs.readFile(files[0].absPath);
        }
        catch (e) {
            this.files = [];
            storage.set('workspace_files', []);
            this.renderFileTree();
            return;
        }
        this.files = files;
        this.rootPath = files[0].absPath.replace(/\\/g, '/').replace(/\/[^/]*$/, '');
        this.renderFileTree();
        const lastKey = storage.get('last_file', null);
        let target = files.find((f) => (f.absPath || f.path) === lastKey) || null;
        if (!target) {
            const sorted = [...files].sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0));
            target = sorted[0] || null;
        }
        if (target) {
            try {
                await this.openFile(target);
            }
            catch (err) {
                console.warn('[restoreLastWorkspace] 打开失败', err);
            }
        }
    }
    renderFileTree() {
        const container = document.getElementById('file-tree');
        if (!container)
            return;
        const clearBtn = document.getElementById('clear-files-btn');
        if (clearBtn)
            clearBtn.classList.toggle('hidden', this.files.length === 0);
        if (!this.files.length) {
            const last = storage.get('last_workspace', null);
            const recall = last
                ? `
        <div class="workspace-recall">
          <div class="workspace-recall-title">上次打开</div>
          <div class="workspace-recall-name">${Utils.escapeHtml(last.rootName)} · ${last.fileCount} 个文件</div>
          <button class="btn-small" id="workspace-reopen">${Icons.folderOpen({ size: 14 })}重新选择以加载</button>
          <button class="btn-small btn-clear-workspace" id="workspace-clear">${Icons.x({ size: 14 })}忽略</button>
        </div>`
                : '';
            container.innerHTML =
                recall +
                    `<div class="empty-state"><div class="empty-icon">${Icons.folderOpen({ size: 40 })}</div><p>打开文件夹或文件开始</p></div>`;
            container
                .querySelector('#workspace-reopen')
                ?.addEventListener('click', () => void this.pickAndLoadFolder());
            container
                .querySelector('#workspace-clear')
                ?.addEventListener('click', () => {
                storage.set('last_workspace', null);
                this.renderFileTree();
            });
            return;
        }
        const tree = this._buildTree(this.files);
        const expanded = storage.get('tree_expanded', {}) || {};
        const currentPath = this.currentFile?.path;
        const renderNode = (node, depth) => {
            if (node.type === 'file') {
                const active = node.path === currentPath ? ' active' : '';
                const isRecent = node.isRecent === true;
                const removeBtn = isRecent
                    ? ''
                    : `<button class="file-remove" data-remove="${node.index}" title="从列表移除" aria-label="从列表移除">${Icons.x({ size: 14 })}</button>`;
                return `<div class="file-row${active}${isRecent ? ' is-recent' : ''}" style="padding-left:${depth * 14 + 6}px">
          <button class="file-item${active}" data-index="${node.index}">
            ${Icons.fileText()}<span class="truncate">${Utils.escapeHtml(node.name)}${isRecent ? ' <span class="recent-badge">🕒</span>' : ''}</span>
          </button>
          ${removeBtn}
        </div>`;
            }
            const open = expanded[node.path] !== false;
            const chevron = open ? Icons.chevronDown() : Icons.chevronRight();
            const childHtml = open ? (node.children || []).map((c) => renderNode(c, depth + 1)).join('') : '';
            return `<div class="dir-node" data-dir-path="${Utils.escapeHtml(node.path)}">
        <button class="dir-item" data-dir="${Utils.escapeHtml(node.path)}" style="padding-left:${depth * 14 + 6}px">
          <span class="dir-chevron">${chevron}</span>
          ${open ? Icons.folderOpen() : Icons.folder()}
          <span class="truncate">${Utils.escapeHtml(node.name)}</span>
        </button>
        <div class="dir-children" ${open ? '' : 'hidden'}>${childHtml}</div>
      </div>`;
        };
        container.innerHTML = tree.children.map((c) => renderNode(c, 0)).join('');
        container.querySelectorAll('.file-item').forEach((btn) => {
            const el = btn;
            btn.addEventListener('click', () => {
                if (el.dataset.lpHit === '1') {
                    delete el.dataset.lpHit;
                    return;
                }
                void this.openFile(Number(el.dataset.index));
            });
            // 触屏长按 = 桌面右键菜单（不依赖 contextmenu 事件）
            let lpTimer = null;
            btn.addEventListener('touchstart', (evt) => {
                const t = evt.touches[0];
                lpTimer = window.setTimeout(() => {
                    lpTimer = null;
                    el.dataset.lpHit = '1';
                    window.setTimeout(() => { delete el.dataset.lpHit; }, 800);
                    this.showFileContextMenu(Number(el.dataset.index), t.clientX, t.clientY);
                }, 480);
            }, { passive: true });
            const cancelLp = () => { if (lpTimer !== null) {
                window.clearTimeout(lpTimer);
                lpTimer = null;
            } };
            btn.addEventListener('touchmove', cancelLp, { passive: true });
            btn.addEventListener('touchend', cancelLp);
            btn.addEventListener('touchcancel', cancelLp);
        });
        container.querySelectorAll('.file-remove').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.removeFile(Number(btn.dataset.remove));
            });
        });
        container.querySelectorAll('.file-item').forEach((btn) => {
            btn.addEventListener('contextmenu', (evt) => {
                evt.preventDefault();
                const me = evt;
                this.showFileContextMenu(Number(btn.dataset.index), me.clientX, me.clientY);
            });
        });
        container.querySelectorAll('.dir-item').forEach((btn) => {
            btn.addEventListener('click', () => {
                const path = btn.dataset.dir || '';
                const exp = storage.get('tree_expanded', {}) || {};
                exp[path] = exp[path] === false ? true : false;
                storage.set('tree_expanded', exp);
                this.renderFileTree();
            });
        });
    }
    removeFile(index) {
        const file = this.files[index];
        if (!file)
            return;
        const key = this.storageKey(file);
        this.files.splice(index, 1);
        if (this.currentFile && this.storageKey(this.currentFile) === key) {
            this.currentFile = null;
            document.body.classList.remove('has-file');
            document.body.classList.add('is-empty');
        }
        this._saveWorkspace(this.files);
        this.renderFileTree();
    }
    clearFiles() {
        this.files = [];
        this.currentFile = null;
        this.rootPath = null;
        document.body.classList.remove('has-file');
        document.body.classList.add('is-empty');
        storage.set('last_workspace', null);
        storage.set('workspace_files', []);
        storage.set('last_file', null);
        this.renderFileTree();
    }
    // 文件项右键菜单
    showFileContextMenu(index, x, y) {
        const file = this.files[index];
        if (!file)
            return;
        const menu = document.createElement('div');
        menu.className = 'ctx-menu';
        menu.style.cssText = `position:fixed;left:${x}px;top:${y}px;background:var(--bg-secondary);border:1px solid var(--border-color);border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,0.2);z-index:1000;min-width:160px;padding:4px;`;
        const hasAbsPath = Boolean(file.absPath);
        const isAndroid = typeof window !== 'undefined' && Boolean(window.MdBridge);
        const inBooks = Boolean(file.absPath && file.absPath.indexOf('/files/books/') >= 0);
        const canDeleteBook = isAndroid && inBooks && Boolean(window.api.books);
        menu.innerHTML = `
      <button class="ctx-item" data-act="open">打开</button>
      <button class="ctx-item" data-act="copy-path" ${hasAbsPath ? '' : 'disabled'}>复制完整路径</button>
      ${isAndroid ? '' : `<button class="ctx-item" data-act="show-in-folder" ${hasAbsPath ? '' : 'disabled'}>在文件夹中显示</button>`}
      <div class="ctx-sep"></div>
      <button class="ctx-item ctx-danger" data-act="remove">从列表移除</button>
      ${canDeleteBook ? `<button class="ctx-item ctx-danger" data-act="delete-book">删除这本书（含副本）</button>` : ''}
    `;
        document.body.appendChild(menu);
        // 贴边修正：长按位置靠屏幕边缘时别把菜单挤出去
        const mw = menu.offsetWidth || 160;
        const mh = menu.offsetHeight || 140;
        menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - mw - 8))}px`;
        menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - mh - 8))}px`;
        const closeMenu = () => { menu.remove(); document.removeEventListener('click', closeMenu); };
        menu.querySelectorAll('.ctx-item').forEach((btn) => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.act;
                void this.handleContextAction(act || '', file);
                closeMenu();
            });
        });
        setTimeout(() => document.addEventListener('click', closeMenu), 0);
    }
    async handleContextAction(act, file) {
        switch (act) {
            case 'open':
                await this.openLocalFile(file);
                break;
            case 'copy-path':
                if (file.absPath) {
                    const bridge = window.MdBridge;
                    try {
                        if (bridge && typeof bridge.copyText === 'function') {
                            bridge.copyText(file.absPath);
                            toast.success('已复制完整路径');
                        }
                        else {
                            await navigator.clipboard.writeText(file.absPath);
                            toast.success('已复制完整路径');
                        }
                    }
                    catch {
                        toast.error('复制失败');
                    }
                }
                break;
            case 'show-in-folder':
                if (file.absPath) {
                    try {
                        await window.api.app.showInFolder(file.absPath);
                    }
                    catch (e) {
                        toast.error('打开文件夹失败：' + String(e));
                    }
                }
                break;
            case 'remove': {
                const idx = this.files.indexOf(file);
                if (idx >= 0)
                    this.removeFile(idx);
                break;
            }
            case 'delete-book':
                await this.deleteBookOfFile(file);
                break;
        }
    }
    /** 删除这本书：副本目录 + 该书的进度/位置/历史 一起清（安卓书库） */
    async deleteBookOfFile(file) {
        const books = window.api.books;
        const abs = file.absPath || '';
        const marker = '/files/books/';
        const idx = abs.indexOf(marker);
        if (!books || idx < 0) {
            toast.warn('只能删除书库里的书');
            return;
        }
        const rest = abs.slice(idx + marker.length);
        const bookName = rest.split('/')[0];
        const bookDir = abs.slice(0, idx + marker.length + bookName.length);
        const bookFileCount = this.files.filter((f) => (f.absPath || '').indexOf(bookDir + '/') === 0).length;
        if (!window.confirm(`删除「${bookName}」？会删掉 App 内的副本（${bookFileCount} 个文件）和这本书的进度。`))
            return;
        const res = await books.remove(bookDir);
        if (!res || !res.ok) {
            toast.error((res && res.error) || '删除失败');
            return;
        }
        storage.purgeBook(bookDir);
        this.files = this.files.filter((f) => (f.absPath || '') !== bookDir && (f.absPath || '').indexOf(bookDir + '/') !== 0);
        if (this.currentFile && ((this.currentFile.absPath || '') === bookDir || (this.currentFile.absPath || '').indexOf(bookDir + '/') === 0)) {
            this.currentFile = null;
            if (this.files.length) {
                await this.openFile(this.files[0]);
            }
            else {
                document.body.classList.remove('has-file');
                document.body.classList.add('is-empty');
                ui.showEmptyState();
            }
        }
        this._saveWorkspace(this.files);
        this.renderFileTree();
        this.renderHistory();
        const freed = res.freedBytes ? Utils.formatFileSize(res.freedBytes) : '';
        toast.success(`已删除「${bookName}」${freed ? '，释放 ' + freed : ''}`);
        try {
            ui.refreshLibraryUsage && ui.refreshLibraryUsage();
        }
        catch (e) { /* ignore */ }
    }
    /** 原文件夹改动同步过来后：重扫这本书的副本目录、重建文件树、若正读该书则重开 */
    async resyncBook(bookDir) {
        const others = this.files.filter((f) => (f.absPath || '').indexOf(bookDir + '/') !== 0);
        try {
            const scanned = await this.scanDir(bookDir, bookDir, 0);
            this.files = [...others, ...scanned];
            this._saveWorkspace(this.files);
            this.renderFileTree();
            if (this.currentFile && (this.currentFile.absPath || '').indexOf(bookDir + '/') === 0) {
                const again = this.files.find((f) => f.absPath === this.currentFile.absPath);
                if (again) {
                    again.content = null;
                    await this.openFile(again);
                }
            }
        }
        catch (e) {
            console.warn('[resyncBook] 失败', e);
        }
        try {
            ui.refreshLibraryUsage && ui.refreshLibraryUsage();
        }
        catch (e) { /* ignore */ }
    }
    _buildTree(files) {
        const root = { type: 'dir', name: '', path: '', children: [] };
        // 虚拟「最近打开」分组（取最近 15 个有 lastOpened 的文件）
        const recentFiles = [...files]
            .filter((f) => f.lastOpened && f.lastOpened > 0)
            .sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0))
            .slice(0, 15);
        if (recentFiles.length) {
            const recentDir = { type: 'dir', name: '🕒 最近打开', path: '__recent__', children: [] };
            recentFiles.forEach((f, i) => {
                recentDir.children.push({ type: 'file', name: f.name, path: f.path, index: files.indexOf(f), isRecent: true });
            });
            root.children.unshift(recentDir);
        }
        files.forEach((f, index) => {
            const parts = f.path.split('/').filter(Boolean);
            let node = root;
            parts.forEach((part, i) => {
                const isLast = i === parts.length - 1;
                if (isLast) {
                    node.children.push({ type: 'file', name: part, path: f.path, index });
                    return;
                }
                const dirPath = parts.slice(0, i + 1).join('/');
                let dir = node.children.find((c) => c.type === 'dir' && c.name === part);
                if (!dir) {
                    dir = { type: 'dir', name: part, path: dirPath, children: [] };
                    node.children.push(dir);
                }
                node = dir;
            });
        });
        const sortRecursive = (n) => {
            if (!n.children)
                return;
            n.children.sort((a, b) => {
                if (a.type !== b.type)
                    return a.type === 'dir' ? -1 : 1;
                if (a.type === 'file' && b.type === 'file') {
                    const fa = this.files[a.index];
                    const fb = this.files[b.index];
                    const ta = fa?.lastOpened || 0;
                    const tb = fb?.lastOpened || 0;
                    if (ta !== tb)
                        return tb - ta; // 最近打开在前
                }
                return a.name.localeCompare(b.name);
            });
            n.children.forEach(sortRecursive);
        };
        sortRecursive(root);
        return root;
    }
    async openFile(ref) {
        const file = typeof ref === 'number' ? this.files[ref] : ref;
        if (!file)
            return;
        if (typeof ui !== 'undefined' && ui.resetEditing)
            ui.resetEditing();
        // 文件夹文件：按需经 IPC 读取
        if (file.content == null) {
            if (!file.absPath)
                return;
            try {
                const { content, size } = await window.api.fs.readFile(file.absPath);
                file.content = content;
                file.size = size;
            }
            catch (e) {
                console.error('[FileManager] 读取文件失败', e);
                toast.error('读取文件失败：' + e.message);
                return;
            }
        }
        file.lastOpened = Date.now();
        this.currentFile = file;
        document.body.classList.remove('is-empty');
        document.body.classList.add('has-file');
        if (typeof ui !== 'undefined' && ui.tabs)
            ui.tabs.addOrActivateTab(file);
        if (typeof ui !== 'undefined' && ui.clearSearch)
            ui.clearSearch();
        const content = markdownParser.removeFrontmatter(file.content || '');
        const wordCount = markdownParser.countWords(content);
        // 大文件分块渲染
        const LARGE = 200 * 1024;
        if (content.length > LARGE && typeof ui.renderContentLarge === 'function') {
            ui.renderContentLarge(content);
        }
        else {
            const html = markdownParser.parse(content);
            ui.renderContent(html);
        }
        ui.updateFilename(file.name);
        ui.updateWordCount(wordCount);
        ui.renderMetadata(file.content || '', file);
        // 标题 id 直接从渲染后的 DOM 提取（setext 标题/同名标题去重），目录与位置恢复都用它
        const headings = ui.collectHeadings ? ui.collectHeadings() : markdownParser.extractHeadings(content);
        toc.render(headings);
        const startProgress = Math.round(storage.getProgress(file.absPath || file.path) || 0);
        ui.updateReadProgress(startProgress);
        // 阅读位置精确恢复（布局稳定后再校；图片/字体加载会推移内容）
        const restorePos = () => {
            try {
                ui.restorePosition(file);
            }
            catch (err) {
                console.warn('[restorePosition] 失败', err);
            }
        };
        requestAnimationFrame(() => {
            restorePos();
            requestAnimationFrame(restorePos);
            setTimeout(restorePos, 300);
        });
        storage.addToHistory(file);
        storage.set('last_file', file.absPath || file.path);
        this.renderHistory();
        this.renderFileTree();
        return file;
    }
    renderHistory() {
        const container = document.getElementById('history-list');
        if (!container)
            return;
        const history = storage.getHistory();
        if (!history.length) {
            container.innerHTML = `<div class="empty-state"><div class="empty-icon">${Icons.clock({ size: 40 })}</div><p>暂无历史记录</p></div>`;
            return;
        }
        const headerHtml = `<div class="history-toolbar">
      <button class="btn btn-small btn-clear-history">${Icons.trash()}清空历史</button>
    </div>`;
        const itemsHtml = history
            .map((item) => {
            const d = new Date(item.lastRead);
            const dateStr = `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
            const cached = item.content ? '' : '<span class="history-tag" title="未缓存内容，点击需重新打开文件">未缓存</span>';
            return `<button class="history-item" data-path="${Utils.escapeHtml(item.path)}" ${item.content ? '' : 'data-no-cache="1"'}>
        <div class="history-item-main">
          <div class="truncate">${Icons.fileText()} ${Utils.escapeHtml(item.name)}</div>
          <div class="item-meta">${dateStr} · ${item.readProgress || 0}% ${cached}</div>
        </div>
        <span class="history-remove" data-remove="${Utils.escapeHtml(item.path)}" title="删除" aria-label="删除">${Icons.x({ size: 14 })}</span>
      </button>`;
        })
            .join('');
        container.innerHTML = headerHtml + itemsHtml;
        container
            .querySelector('.btn-clear-history')
            ?.addEventListener('click', () => {
            if (confirm('确定清空所有阅读历史？')) {
                storage.clearHistory();
                this.renderHistory();
            }
        });
        container.querySelectorAll('.history-item').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                if (e.target.closest('[data-remove]'))
                    return;
                void this.openFromHistory(btn.dataset.path || '');
            });
        });
        container.querySelectorAll('[data-remove]').forEach((span) => {
            span.addEventListener('click', (e) => {
                e.stopPropagation();
                storage.removeFromHistory(span.dataset.remove || '');
                this.renderHistory();
            });
        });
    }
    async openFromHistory(path) {
        const history = storage.getHistory();
        const item = history.find((h) => h.path === path);
        if (!item)
            return;
        // 未缓存内容：文件夹文件可尝试重新读取
        if (!item.content) {
            if (item.absPath) {
                try {
                    const { content, size } = await window.api.fs.readFile(item.absPath);
                    const file = {
                        name: item.name,
                        path: item.relPath || item.name,
                        absPath: item.absPath,
                        size,
                        content,
                        readProgress: item.readProgress || 0,
                        lastOpened: 0,
                    };
                    await this.openLocalFile(file);
                    return;
                }
                catch (e) {
                    console.warn('[openFromHistory] 重读失败', e);
                    toast.warn('该文件已无法读取（可能已移动或删除）。');
                    return;
                }
            }
            toast.warn('该文件内容未缓存（文件较大），请重新用"打开文件"加载。');
            return;
        }
        const file = {
            name: item.name,
            path: item.relPath || item.name,
            absPath: item.absPath,
            size: item.size || item.content.length,
            content: item.content,
            readProgress: item.readProgress || 0,
            lastOpened: 0,
        };
        await this.openLocalFile(file);
    }
    // 把文件并入 files 列表（替换或新增）后打开
    async openLocalFile(file) {
        const key = this.storageKey(file);
        let idx = this.files.findIndex((f) => this.storageKey(f) === key);
        if (idx < 0) {
            this.files.push(file);
            idx = this.files.length - 1;
        }
        else {
            this.files[idx] = file;
        }
        this.renderFileTree();
        await this.openFile(idx);
    }
    // 系统文件关联双击打开（S5）：读取文件并以所在目录为根，扫描同目录全部可预览文件
    async openExternalFile(absPath) {
        try {
            const { content, size } = await window.api.fs.readFile(absPath);
            const norm = absPath.replace(/\\/g, '/');
            const name = norm.split('/').pop() || absPath;
            const dirPath = norm.replace(/\/[^/]*$/, '');
            // 目录切换时重新扫描；同目录时保持现有列表
            if (dirPath !== this.rootPath) {
                this.rootPath = dirPath;
                this.files = [];
                const scanned = await this.scanDir(dirPath, dirPath, 0);
                this.files = scanned;
                this._saveWorkspace(this.files);
            }
            const file = {
                name,
                path: name,
                absPath,
                size,
                content,
                readProgress: storage.getProgress(absPath),
                lastOpened: 0,
            };
            await this.openLocalFile(file);
        }
        catch (err) {
            console.error('[openExternalFile]', err);
            void toast.error('无法打开文件：' + String(err));
        }
    }
    // ===== 本地资源重写（S4）：md 内相对图片/链接 → 解析为当前文件夹内绝对路径 =====
    // 仅当 currentFile 来自文件夹扫描（有 absPath）时生效；结果始终限制在当前根目录内。
    rewriteContentAssets(container) {
        const file = this.currentFile;
        if (!file?.absPath || !this.rootPath)
            return;
        const baseDir = file.absPath.replace(/\\/g, '/').replace(/\/[^/]*$/, '');
        const rootNorm = this.rootPath.replace(/\\/g, '/');
        container.querySelectorAll('img').forEach((img) => {
            if (img.dataset.localDone)
                return;
            img.dataset.localDone = '1';
            const src = img.getAttribute('src') || '';
            if (!src || /^(https?:|data:|file:|\/\/|#)/i.test(src))
                return;
            const abs = this.resolveAbs(baseDir, src);
            if (!abs.startsWith(rootNorm + '/'))
                return;
            img.src = 'file:///' + abs.split('/').map((seg) => encodeURIComponent(seg)).join('/');
        });
        container.querySelectorAll('a[href]').forEach((a) => {
            if (a.dataset.localDone)
                return;
            a.dataset.localDone = '1';
            const href = a.getAttribute('href') || '';
            if (!href || /^(https?:|mailto:|tel:|file:|\/\/|#)/i.test(href))
                return;
            const abs = this.resolveAbs(baseDir, href);
            const target = this.files.find((f) => f.absPath && f.absPath.replace(/\\/g, '/') === abs);
            if (target) {
                a.href = '#';
                a.addEventListener('click', (e) => {
                    e.preventDefault();
                    void this.openLocalFile(target);
                });
            }
        });
    }
    // baseDir + rel 归一化合并（支持 ../ ./，去掉空段）；保留 POSIX 前导斜杠
    resolveAbs(baseDir, rel) {
        const prefix = baseDir.startsWith('/') ? '/' : '';
        const segs = [...baseDir.split('/'), ...rel.split('/')];
        const out = [];
        for (const s of segs) {
            if (s === '' || s === '.')
                continue;
            if (s === '..') {
                out.pop();
                continue;
            }
            out.push(s);
        }
        return prefix + out.join('/');
    }
}
const fileManager = new FileManager();
//# sourceMappingURL=file-manager.js.map