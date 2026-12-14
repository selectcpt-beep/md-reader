"use strict";
// 本地文件管理（S3）：原生目录选择 + IPC 读取，无远程
// path = 相对路径（文件树/展示）；absPath = 绝对路径（进度/历史/读取的唯一键）
class FileManager {
    files = [];
    currentFile = null;
    rootPath = null;
    // 网页端文件夹里图片文件的 blob 地址表：webkitRelativePath 全路径 → blob URL。
    // 网页没有磁盘路径，md 里的相对图片只能靠它解析。
    assetBlobs = new Map();
    // 点了带 #锚点 的相对链接后，要跳到的那一节。新文件位置恢复完时取走，改成跳到这一节。
    pendingLinkFragment = null;
    storageKey(file) {
        return file.absPath || file.path;
    }
    // 原生对话框选择文件夹 → 递归扫描 → 生成文件树
    async pickAndLoadFolder() {
        // 浏览器（手机）没有桌面的选文件夹对话框，改用网页自己的文件夹选择
        if (!window.api || !window.api.fs || window.api.browser) {
            const input = document.getElementById('folder-input');
            if (input) {
                toast.info('请选择包含 .md 的文件夹');
                input.click();
            }
            else {
                toast.error('这个浏览器不能选文件夹，请用「打开文件」');
            }
            return;
        }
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
    // 先按 UTF-8 严格解码；解不开时按 GB18030（兼容 GBK）再试。UTF-8 能解开就一定用 UTF-8。
    decodeText(buffer) {
        let bytes = new Uint8Array(buffer);
        if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
            bytes = bytes.subarray(3);
        }
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        }
        catch {
            // 继续按 GB18030 试
        }
        try {
            return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
        }
        catch {
            return new TextDecoder('utf-8').decode(bytes);
        }
    }
    // File 对象（拖拽 / 文件选择）→ FileReader 读取
    loadFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const result = e.target?.result;
                const content = result instanceof ArrayBuffer ? this.decodeText(result) : String(result ?? '');
                resolve({
                    name: file.name,
                    path: file.webkitRelativePath || file.name,
                    size: file.size,
                    lastModified: file.lastModified,
                    content,
                    originalContent: content,
                    readProgress: storage.getProgress(file.webkitRelativePath || file.name),
                    lastOpened: 0,
                });
            };
            reader.onerror = () => reject(new Error('文件读取失败'));
            reader.readAsArrayBuffer(file);
        });
    }
    async loadFiles(files) {
        const loaded = [];
        // 先把文件夹里的图片收进 blob 表，供 md 里的相对图片解析（网页端没有磁盘路径）
        this.registerFolderAssets(files);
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
        if (!files.length)
            return;
        const first = files[0];
        const parts = (first.path || first.name).split('/').filter(Boolean);
        const rootName = parts.length > 1 ? parts[0] : '(单文件)';
        storage.set('last_workspace', {
            rootName,
            fileCount: files.length,
            paths: files.slice(0, 200).map((f) => f.path),
            openedAt: Date.now(),
        });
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
            ${Icons.fileText()}<span class="truncate">${Utils.escapeHtml(node.name)}</span>
          </button>
          ${removeBtn}
        </div>`;
            }
            const open = expanded[node.path] !== false;
            const chevron = open ? Icons.chevronDown() : Icons.chevronRight();
            const childHtml = open ? (node.children || []).map((c) => renderNode(c, depth + 1)).join('') : '';
            const isRecentGroup = node.path === '__recent__';
            if (isRecentGroup) {
                // 最近打开的子项不再额外缩进，避免左缘被裁、看起来像错位
                return `<div class="dir-node recent-group" data-dir-path="${Utils.escapeHtml(node.path)}">
        <div class="recent-group-label">${Utils.escapeHtml(node.name)}</div>
        <div class="dir-children">${(node.children || []).map((c) => renderNode(c, 0)).join('')}</div>
      </div>`;
            }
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
            btn.addEventListener('click', () => {
                void this.openFile(Number(btn.dataset.index));
            });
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
        if (typeof liveEditor !== 'undefined' && liveEditor.destroy) {
            void liveEditor.destroy();
        }
        storage.set('last_workspace', null);
        storage.clearSession();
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
        menu.innerHTML = `
      <button class="ctx-item" data-act="open">打开</button>
      <button class="ctx-item" data-act="copy-path" ${hasAbsPath ? '' : 'disabled'}>复制完整路径</button>
      <button class="ctx-item" data-act="show-in-folder" ${hasAbsPath ? '' : 'disabled'}>在文件夹中显示</button>
      <div class="ctx-sep"></div>
      <button class="ctx-item ctx-danger" data-act="remove">从列表移除</button>
    `;
        document.body.appendChild(menu);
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
                    try {
                        await navigator.clipboard.writeText(file.absPath);
                        toast.success('已复制完整路径');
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
        }
    }
    _buildTree(files) {
        const root = { type: 'dir', name: '', path: '', children: [] };
        // 虚拟「最近打开」分组（取最近 15 个有 lastOpened 的文件）
        const recentFiles = [...files]
            .filter((f) => f.lastOpened && f.lastOpened > 0)
            .sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0))
            .slice(0, 8);
        const recentKeys = new Set(recentFiles.map((f) => this.storageKey(f)));
        // 同名文件在列表上带相对路径，避免「最近打开」里分不清
        const nameCount = {};
        files.forEach((f) => { nameCount[f.name] = (nameCount[f.name] || 0) + 1; });
        if (recentFiles.length) {
            const recentDir = { type: 'dir', name: '最近打开', path: '__recent__', children: [] };
            recentFiles.forEach((f) => {
                const label = nameCount[f.name] > 1 && f.path !== f.name ? `${f.name} · ${f.path}` : f.name;
                recentDir.children.push({ type: 'file', name: label, path: f.path, index: files.indexOf(f), isRecent: true });
            });
            root.children.unshift(recentDir);
        }
        files.forEach((f, index) => {
            // 已在「最近打开」里的，下面不再重复一条，避免同一文件出现两次
            if (recentKeys.has(this.storageKey(f)))
                return;
            const parts = f.path.split('/').filter(Boolean);
            let node = root;
            parts.forEach((part, i) => {
                const isLast = i === parts.length - 1;
                if (isLast) {
                    const label = nameCount[f.name] > 1 && f.path !== f.name ? `${part} · ${f.path}` : part;
                    node.children.push({ type: 'file', name: label, path: f.path, index });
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
    async openFile(index) {
        const file = this.files[index];
        if (!file)
            return;
        // 重新打开当前这份文件、且有未保存的更改：先问一句。点了“确定”就放弃更改、
        // 回到打开时的原文（destroy 时不会再把改动悄悄存回去）；点了“取消”就停住。
        // 切到别的文件不走这里（切走时 destroy 会先悄悄保存，不丢改动）。
        if (this.currentFile &&
            this.storageKey(this.currentFile) === this.storageKey(file) &&
            typeof liveEditor !== 'undefined' &&
            typeof liveEditor.canDiscardChanges === 'function' &&
            liveEditor.canDiscardChanges()) {
            const ok = confirm('这份文件有未保存的更改。重新打开会放弃更改、回到打开时的原文，继续吗？');
            if (!ok)
                return;
            if (typeof liveEditor.discardUnsavedChanges === 'function') {
                liveEditor.discardUnsavedChanges();
            }
        }
        // 切文件前先记下上一篇滚动位置，避免新文档落到文末空白
        if (typeof ui !== 'undefined' && typeof ui.captureTabScroll === 'function') {
            ui.captureTabScroll();
        }
        // 从这里到新文件位置恢复完之前，阅读区换成新正文时可能先跳到别处（例如上次光标在文末，
        // 挂载时被带到文末）并触发滚动事件。这时记下的是还没恢复的位置，会把这个标签存好的位置盖掉，
        // 切回来就停在文末。这段时间不记。
        if (typeof ui !== 'undefined')
            ui._suspendTabScrollCapture = true;
        // 文件夹文件：按需经 IPC 读取
        if (file.content == null) {
            if (!file.absPath) {
                if (typeof ui !== 'undefined')
                    ui._suspendTabScrollCapture = false;
                return;
            }
            try {
                const { content, size } = await window.api.fs.readFile(file.absPath);
                file.content = content;
                if (file.originalContent == null)
                    file.originalContent = content;
                file.size = size;
            }
            catch (e) {
                console.error('[FileManager] 读取文件失败', e);
                toast.error('读取文件失败：' + e.message);
                if (typeof ui !== 'undefined')
                    ui._suspendTabScrollCapture = false;
                return;
            }
        }
        file.lastOpened = Date.now();
        this.currentFile = file;
        document.body.classList.remove('is-empty');
        document.body.classList.add('has-file');
        if (typeof ui !== 'undefined' && ui.tabs)
            ui.tabs.addOrActivateTab(file);
        const raw = file.content || '';
        const fmMatch = raw.match(/^---\n[\s\S]*?\n---\n?/);
        const frontmatterRaw = fmMatch ? fmMatch[0] : '';
        const content = markdownParser.removeFrontmatter(raw);
        const headings = markdownParser.extractHeadings(content);
        const wordCount = markdownParser.countWords(content);
        // 优先 Milkdown 边打边渲染；超大文件仍走只读分块，避免编辑器卡死
        const LARGE = 200 * 1024;
        let usedLiveEditor = false;
        if (content.length <= LARGE &&
            typeof liveEditor !== 'undefined' &&
            liveEditor.canUse &&
            liveEditor.canUse()) {
            try {
                usedLiveEditor = await liveEditor.open(file, content, frontmatterRaw);
            }
            catch (e) {
                console.warn('[FileManager] Milkdown 挂载失败，回退只读', e);
                usedLiveEditor = false;
            }
        }
        if (!usedLiveEditor) {
            if (typeof liveEditor !== 'undefined' && liveEditor.destroy) {
                try {
                    await liveEditor.destroy();
                }
                catch (_) { /* ignore */ }
            }
            if (content.length > LARGE && typeof ui.renderContentLarge === 'function') {
                ui.renderContentLarge(content);
            }
            else {
                const html = markdownParser.parse(content);
                ui.renderContent(html);
            }
            // 注入标题 ID（只读渲染）
            const contentSource = document.getElementById('content-source');
            contentSource?.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((el, i) => {
                if (headings[i])
                    el.id = headings[i].id;
            });
            toc.render(headings);
        }
        // 编辑态 / 只读态都恢复滚动；新开文档不要继承上一篇的文末位置
        requestAnimationFrame(() => {
            try {
                ui.restorePosition(file);
            }
            catch (err) {
                console.warn('[restorePosition] 失败', err);
            }
            finally {
                if (typeof ui !== 'undefined' && (!this.currentFile || this.storageKey(this.currentFile) === this.storageKey(file))) {
                    ui._suspendTabScrollCapture = false;
                }
            }
        });
        ui.updateFilename(file.name);
        ui.updateWordCount(wordCount);
        ui.renderMetadata(file.content || '', file);
        // 写入历史时带上当前进度
        file.readProgress = storage.getProgress(this.storageKey(file)) || file.readProgress || 0;
        storage.addToHistory(file);
        this.renderHistory();
        this.renderFileTree();
        this.schedulePersistSession();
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
            const prog = storage.getProgress(item.path) || item.readProgress || 0;
            const pathHint = item.relPath && item.relPath !== item.name ? ` · ${Utils.escapeHtml(item.relPath)}` : '';
            return `<button class="history-item" data-path="${Utils.escapeHtml(item.path)}" ${item.content ? '' : 'data-no-cache="1"'}>
        <div class="history-item-main">
          <div class="truncate">${Icons.fileText()} ${Utils.escapeHtml(item.name)}${pathHint}</div>
          <div class="item-meta">${dateStr} · ${prog}% ${cached}</div>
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
            toast.warn('该文件内容未缓存（>200KB），请重新使用"打开文件"加载。');
            return;
        }
        const file = {
            name: item.name,
            path: item.relPath || item.name,
            absPath: item.absPath,
            size: item.size || item.content.length,
            content: item.content,
            originalContent: item.originalContent ?? item.content,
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
        return await this.openFile(idx);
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
                originalContent: content,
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
    // Electron：当前文件来自文件夹扫描（有 absPath）时生效，结果始终限制在当前根目录内，
    //   相对图片改成 file:/// 绝对路径。
    // 相对链接的点击不在这里处理，见 bindRelativeLinkClicks。
    // 网页端：没有磁盘路径，相对图片按打开文件夹时收的 blob 表解析；解析不到的留给
    //   破图占位处理（handleImageError），不让浏览器显示超大 alt 字。
    rewriteContentAssets(container) {
        const file = this.currentFile;
        if (!file)
            return;
        if (file.absPath && this.rootPath) {
            const baseDir = file.absPath.replace(/\\/g, '/').replace(/\/[^/]*$/, '');
            const rootNorm = this.rootPath.replace(/\\/g, '/');
            container.querySelectorAll('img').forEach((img) => {
                if (img.dataset.localDone)
                    return;
                img.dataset.localDone = '1';
                const src = img.getAttribute('src') || '';
                if (!src || /^(https?:|data:|file:|\/\/|#)/i.test(src))
                    return;
                // 路径里的空格、中文常写成 %20 这类编码，先解码再找文件
                const decodedSrc = this.decodeRel(src);
                // 以 / 开头的按打开的文件夹根目录算，和网页端的规则一致
                const abs = decodedSrc.startsWith('/') ? this.resolveAbs(rootNorm, decodedSrc) : this.resolveAbs(baseDir, decodedSrc);
                if (!abs.startsWith(rootNorm + '/'))
                    return;
                img.src = 'file:///' + abs.split('/').map((seg) => encodeURIComponent(seg)).join('/');
            });
            return;
        }
        // ---- 网页端：按 blob 表解析相对图片 ----
        const baseDir = (file.path || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
        container.querySelectorAll('img').forEach((img) => {
            if (img.dataset.localDone)
                return;
            const src = img.getAttribute('src') || '';
            if (!src || /^(https?:|data:|blob:|file:|\/\/|#)/i.test(src))
                return;
            const resolved = this.resolveImageSrc(src);
            if (resolved) {
                img.dataset.localDone = '1';
                img.src = resolved;
                img.dataset.assetResolved = '1';
                return;
            }
            // 解析不到：如果已经加载失败了，直接换占位；还在加载中的等 error 事件兜底
            if (img.complete && img.naturalWidth === 0)
                this.handleImageError(img);
        });
    }
    // 相对路径里的百分号编码解码；解不开就按原样
    decodeRel(rel) {
        try {
            return decodeURIComponent(rel);
        }
        catch (_) {
            return rel;
        }
    }
    // baseDir + rel 归一化合并（支持 ../ ./，去掉空段）
    resolveAbs(baseDir, rel) {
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
        // baseDir 是绝对路径（以 / 开头）时，开头的空段不能丢，否则 /tmp/a 会变成 tmp/a，
        // 和根目录、文件列表里的绝对路径都对不上，相对图片和相对链接就解析不到。
        const joined = out.join('/');
        return baseDir.startsWith('/') ? '/' + joined : joined;
    }
    // 相对路径 → blob 表里的键。以 / 开头的按文件夹根目录算（GitHub 文档常见写法），
    // 其余按当前 md 所在目录算。键就是 webkitRelativePath 全路径（含首段文件夹名）。
    resolveAssetKey(baseDir, rel) {
        if (rel.startsWith('/')) {
            const root = baseDir.split('/')[0] || '';
            return this.resolveAbs(root, rel);
        }
        return this.resolveAbs(baseDir, rel);
    }
    // 当前打开文件的相对图片 → blob 地址（解析不到返回 null）
    resolveImageSrc(src) {
        if (!src || /^(https?:|data:|blob:|file:|\/\/|#)/i.test(src))
            return null;
        const file = this.currentFile;
        if (!file)
            return null;
        const baseDir = (file.path || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
        // 网页端也要先把 %20 这类编码解码，blob 表的键是真实文件名（空格、中文原样）
        const decoded = this.decodeRel(src);
        const key = this.resolveAssetKey(baseDir, decoded);
        const hit = this.assetBlobs.get(key);
        if (hit)
            return hit;
        // 文件名本身带 % 时，按原样再查一次
        if (decoded !== src)
            return this.assetBlobs.get(this.resolveAssetKey(baseDir, src)) || null;
        return null;
    }
    // 图片加载失败时的兜底：先按 blob 表再解析一次（编辑器重渲染可能把 src 打回相对路径），
    // 实在没有就换成小占位图，不让浏览器显示超大 alt 字。
    handleImageError(img) {
        if (img.dataset.brokenDone)
            return;
        const src = img.getAttribute('src') || '';
        const resolved = this.resolveImageSrc(src);
        if (resolved && img.src !== resolved) {
            img.src = resolved;
            return;
        }
        img.dataset.brokenDone = '1';
        const name = src.split('/').pop() || '图片';
        img.alt = name.length > 40 ? name.slice(0, 40) + '…' : name;
        img.title = '图片无法加载：' + src;
        img.src = this.brokenImagePlaceholder(name);
        img.classList.add('img-broken');
    }
    // 破图小占位：220x64 灰色盒子（“图片无法加载” + 文件名）
    brokenImagePlaceholder(name) {
        const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const label = esc(name.length > 24 ? name.slice(0, 24) + '…' : name);
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="64"><rect width="220" height="64" rx="8" fill="#e5e7eb"/><text x="110" y="26" font-size="12" text-anchor="middle" fill="#6b7280">图片无法加载</text><text x="110" y="46" font-size="11" text-anchor="middle" fill="#9ca3af">${label}</text></svg>`;
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
    // 正文里的相对链接：用事件代理处理点击。Milkdown 渲染链接后会把那一段重新画一遍，
    // 直接绑在 <a> 上的点击处理和标记都会跟着丢掉，绑在容器上的不会。
    bindRelativeLinkClicks() {
        const container = document.getElementById('content-source');
        if (!container || container._mdRelLinkBound)
            return;
        container._mdRelLinkBound = true;
        container.addEventListener('click', (e) => {
            const a = e.target?.closest?.('a[href]');
            if (!a || !container.contains(a))
                return;
            const href = a.getAttribute('href') || '';
            if (!href || /^(https?:|mailto:|tel:|file:|blob:|data:|\/\/)/i.test(href))
                return;
            const file = this.currentFile;
            if (!file)
                return;
            // 本篇内的 #锚点：不让浏览器去改地址、滚整页，改为在阅读区里滚到那一节
            if (href.startsWith('#')) {
                let frag = href.slice(1);
                try {
                    frag = decodeURIComponent(frag);
                }
                catch (_) { /* 按原样 */ }
                if (!frag)
                    return;
                e.preventDefault();
                e.stopPropagation();
                this.scrollToLinkFragment(frag);
                return;
            }
            const hashAt = href.indexOf('#');
            let fragment = hashAt >= 0 ? href.slice(hashAt + 1) : '';
            try {
                fragment = decodeURIComponent(fragment);
            }
            catch (_) { /* 按原样 */ }
            const clean = href.split('#')[0].split('?')[0];
            if (!clean)
                return;
            let decoded = clean;
            try {
                decoded = decodeURIComponent(clean);
            }
            catch (_) {
                decoded = clean;
            }
            // VitePress 常见写法不带 .md，如 site-config#vite，找不到时再补扩展名试
            const candidates = /\.(md|markdown|txt)$/i.test(decoded)
                ? [decoded]
                : [decoded, decoded.replace(/\/$/, '') + '.md', decoded.replace(/\/$/, '') + '.markdown'];
            let target;
            if (file.absPath && this.rootPath) {
                const baseDir = file.absPath.replace(/\\/g, '/').replace(/\/[^/]*$/, '');
                for (const cand of candidates) {
                    const abs = cand.startsWith('/')
                        ? this.resolveAbs(this.rootPath.replace(/\\/g, '/'), cand)
                        : this.resolveAbs(baseDir, cand);
                    target = this.files.find((f) => f.absPath && f.absPath.replace(/\\/g, '/') === abs);
                    if (target)
                        break;
                }
            }
            else {
                const baseDir = (file.path || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
                for (const cand of candidates) {
                    const key = this.resolveAssetKey(baseDir, cand);
                    target = this.files.find((f) => (f.path || '').replace(/\\/g, '/') === key);
                    if (target)
                        break;
                }
            }
            if (!target)
                return;
            e.preventDefault();
            e.stopPropagation();
            // 链接指向当前这篇：不用重新打开（重新打开会问要不要放弃未保存的更改），直接跳到那一节
            if (this.currentFile && this.storageKey(this.currentFile) === this.storageKey(target)) {
                if (fragment)
                    this.scrollToLinkFragment(fragment);
                return;
            }
            const pending = fragment ? { key: this.storageKey(target), fragment } : null;
            this.pendingLinkFragment = pending;
            // 目标文件没打开成（读取失败、放弃未保存更改时点了取消等），就把这次记下的锚点清掉，
            // 否则之后手动打开同一文件会莫名跳到这个锚点
            this.openLocalFile(target).then((opened) => { if (!opened && pending && this.pendingLinkFragment === pending)
                this.pendingLinkFragment = null; }, () => { if (pending && this.pendingLinkFragment === pending)
                this.pendingLinkFragment = null; });
        }, true);
    }
    // 新文件打开、位置恢复完时调用：这次打开是从带 #锚点 的链接来的，就改成跳到那一节，返回 true
    applyPendingLinkFragment(file) {
        const pending = this.pendingLinkFragment;
        if (!pending)
            return false;
        this.pendingLinkFragment = null;
        if (!file || this.storageKey(file) !== pending.key)
            return false;
        this.scrollToLinkFragment(pending.fragment);
        return true;
    }
    // 跳到锚点对应的标题。Milkdown 的标题 id 是文字小写、空格换 -；GitHub 链接的锚点还会去掉标点；
    // 标题末尾写了 {#自定义id} 的，按自定义 id 找。都对不上时按标题文字本身比一次。
    scrollToLinkFragment(fragment) {
        if (!fragment)
            return;
        const root = document.getElementById('content-source');
        if (!root)
            return;
        const scope = root.querySelector('.ProseMirror') || root;
        const headings = Array.from(scope.querySelectorAll('h1, h2, h3, h4, h5, h6'));
        const want = fragment.trim().toLowerCase();
        const githubSlug = (t) => t.toLowerCase().trim()
            .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
            .replace(/\s/g, '-');
        const milkSlug = (t) => t.toLowerCase().trim().replace(/\s+/g, '-');
        const explicit = new Map();
        const raw = (this.currentFile && this.currentFile.content) || '';
        const customIds = [];
        // 只收标题行（代码块里的 # 行不算），这样 customIds 的顺序和画面上的标题一一对应
        // 代码块围栏要记长度：外层用四个反引号、里面嵌三个反引号时，内层那行不算结束
        let fence = null;
        for (const line of raw.split('\n')) {
            const f = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
            if (f) {
                const mark = f[1];
                const rest = f[2];
                if (!fence) {
                    // 反引号开头的围栏，后面的说明文字里不能再有反引号
                    if (!(mark[0] === '`' && rest.includes('`'))) {
                        fence = { ch: mark[0], len: mark.length };
                        continue;
                    }
                }
                else {
                    // 结束围栏：同一种字符、长度不小于开始围栏、后面只能有空白
                    if (mark[0] === fence.ch && mark.length >= fence.len && rest.trim() === '')
                        fence = null;
                    continue;
                }
            }
            if (fence)
                continue;
            if (!/^\s{0,3}#{1,6}(\s+|$)/.test(line))
                continue;
            const m = line.match(/\s\{#([^}\s]+)\}\s*#*\s*$/);
            customIds.push(m ? m[1].toLowerCase() : '');
        }
        // 源码里的标题和画面上的标题按先后顺序对应（只在数量一致时用自定义 id）
        if (customIds.length === headings.length)
            headings.forEach((h, i) => { if (customIds[i])
                explicit.set(h, customIds[i]); });
        // 编辑器里标题末尾的 {#自定义id} 可能还显示着，直接从标题文字里取
        headings.forEach((h) => {
            const m = (h.textContent || '').match(/\s\{#([^}\s]+)\}\s*$/);
            if (m)
                explicit.set(h, m[1].toLowerCase());
        });
        const textOf = (h) => (h.textContent || '').replace(/\s*\{#[^}]+\}\s*$/, '');
        const found = headings.find((h) => (h.id || '').toLowerCase() === want) ||
            headings.find((h) => explicit.get(h) === want) ||
            headings.find((h) => githubSlug(textOf(h)) === want) ||
            headings.find((h) => milkSlug(textOf(h)) === want) ||
            null;
        const pane = document.getElementById('reader-source');
        if (!found) {
            if (pane)
                pane.scrollTop = 0;
            return;
        }
        if (typeof toc !== 'undefined' && toc && typeof toc.scrollToHeading === 'function') {
            const idx = headings.filter((h) => (h.textContent || '').trim().length > 0).indexOf(found);
            toc.scrollToHeading(found.id, idx >= 0 ? idx : undefined);
        }
        else if (pane) {
            pane.scrollTop += found.getBoundingClientRect().top - pane.getBoundingClientRect().top;
        }
        else {
            found.scrollIntoView({ block: 'start' });
        }
    }
    // 文件夹选择/拖拽时，把里面的图片文件收进 blob 表（键是 webkitRelativePath 全路径）。
    // 只收图片；md/txt 照常走 loadFile。单个文件上传时没有图片，不影响。
    registerFolderAssets(files) {
        const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.ico', '.avif'];
        for (const f of Array.from(files)) {
            const name = (f.name || '').toLowerCase();
            if (!IMAGE_EXTS.some((ext) => name.endsWith(ext)))
                continue;
            const key = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
            if (!key || this.assetBlobs.has(key))
                continue;
            try {
                this.assetBlobs.set(key, URL.createObjectURL(f));
            }
            catch (_) { /* 忽略 */ }
        }
    }
    // ---- 刷新恢复：把打开的文件正文、标签、当前文件、进度存进本地 ----
    schedulePersistSession() {
        storage.scheduleSaveSession(() => this.buildOpenSession(), 450);
    }
    buildOpenSession() {
        const pane = document.getElementById('reader-source');
        const scrollTop = pane ? pane.scrollTop : 0;
        const tabsSrc = (typeof ui !== 'undefined' && ui.tabs && Array.isArray(ui.tabs.tabs))
            ? ui.tabs.tabs.filter((t) => t && t.file).map((t) => t.file)
            : (this.currentFile ? [this.currentFile] : []);
        const pack = (f) => {
            const key = this.storageKey(f);
            return {
                key,
                name: f.name,
                path: f.path,
                absPath: f.absPath || null,
                size: f.size || (f.content ? f.content.length : 0),
                content: f.content ?? null,
                // 原文快照一起存：刷新后“放弃更改”还能回到原文；老会话没有这项时
                // toLocal 会用 content 兜底（可能是改过的，见 toLocal 注释）
                originalContent: f.originalContent ?? null,
                readProgress: storage.getProgress(key) || f.readProgress || 0,
                lastOpened: f.lastOpened || 0,
                scrollTop: (this.currentFile && this.storageKey(this.currentFile) === key) ? scrollTop : (ui?._tabScroll?.[key] || 0),
                anchor: (this.currentFile && this.storageKey(this.currentFile) === key)
                    ? ((typeof ui !== 'undefined' && ui.captureAnchor && pane ? ui.captureAnchor(pane) : null) || ui?._tabAnchor?.[key] || null)
                    : (ui?._tabAnchor?.[key] || null),
            };
        };
        // files：工作区列表；没有正文的（文件夹扫描占位）保留元数据
        const files = this.files.map(pack);
        const tabs = tabsSrc.map(pack);
        const activeKey = this.currentFile ? this.storageKey(this.currentFile) : null;
        return {
            version: 1,
            savedAt: Date.now(),
            activeKey,
            rootPath: this.rootPath,
            files,
            tabs,
        };
    }
    async restoreOpenSession() {
        this._restoringSession = true;
        try {
            await this.restoreOpenSessionInner();
        }
        finally {
            // 各文件的位置恢复排在 rAF 里，稍后再放开记录
            setTimeout(() => { this._restoringSession = false; }, 800);
        }
    }
    _restoringSession = false;
    async restoreOpenSessionInner() {
        const session = storage.getSession();
        if (!session || !session.version)
            return;
        const tabItems = Array.isArray(session.tabs) ? session.tabs : [];
        const fileItems = Array.isArray(session.files) ? session.files : [];
        if (!tabItems.length && !fileItems.length)
            return;
        const toLocal = (item) => ({
            name: item.name,
            path: item.path || item.name,
            absPath: item.absPath || undefined,
            size: item.size || (item.content ? item.content.length : 0),
            content: item.content ?? null,
            // 老会话里没有 originalContent 时用 content 兜底：刷新前没改过就是原文，
            // 改过的话兜底的是改过的版本（“放弃更改”在这种会话里回不到真正的原文，
            // 但新会话一律有快照，不会再有这个问题）
            originalContent: item.originalContent ?? item.content ?? null,
            readProgress: item.readProgress || storage.getProgress(item.absPath || item.path || item.key) || 0,
            lastOpened: item.lastOpened || Date.now(),
        });
        // 先恢复工作区列表
        const restoredFiles = (fileItems.length ? fileItems : tabItems).map(toLocal);
        this.files = restoredFiles;
        this.rootPath = session.rootPath || null;
        // 预填标签滚动
        if (typeof ui !== 'undefined') {
            if (!ui._tabScroll)
                ui._tabScroll = Object.create(null);
            [...tabItems, ...fileItems].forEach((item) => {
                const key = item.key || item.absPath || item.path;
                if (key && typeof item.scrollTop === 'number')
                    ui._tabScroll[key] = item.scrollTop;
                if (key && item.anchor && typeof item.anchor.i === 'number') {
                    if (!ui._tabAnchor)
                        ui._tabAnchor = Object.create(null);
                    ui._tabAnchor[key] = item.anchor;
                }
            });
        }
        this.renderFileTree();
        this.renderHistory();
        // 恢复标签：按 tabs 顺序打开；没有正文的跳过并提示
        const openList = tabItems.length ? tabItems : fileItems.filter((t) => (t.key || t.path) === session.activeKey);
        let opened = 0;
        let skipped = 0;
        for (const item of openList) {
            if (item.content == null && !item.absPath) {
                skipped += 1;
                continue;
            }
            const file = toLocal(item);
            // 有 absPath 但没正文时，尝试读盘
            if (file.content == null && file.absPath && window.api && window.api.fs && !window.api.browser) {
                try {
                    const { content, size } = await window.api.fs.readFile(file.absPath);
                    file.content = content;
                    file.size = size;
                }
                catch (e) {
                    skipped += 1;
                    continue;
                }
            }
            if (file.content == null) {
                skipped += 1;
                continue;
            }
            await this.openLocalFile(file);
            opened += 1;
        }
        // 激活原先那一个
        if (session.activeKey && typeof ui !== 'undefined' && ui.tabs) {
            const idx = ui.tabs.tabs.findIndex((t) => t.file && this.storageKey(t.file) === session.activeKey);
            if (idx >= 0 && idx !== ui.tabs.activeTab)
                ui.tabs.activateTab(idx);
        }
        if (opened > 0) {
            document.body.classList.remove('is-empty');
            toast.info(skipped ? `已恢复 ${opened} 个标签（${skipped} 个因未缓存正文跳过）` : `已恢复上次打开的 ${opened} 个标签`);
        }
        else if (skipped > 0) {
            toast.warn('上次打开的文件正文未缓存，请重新选择文件');
        }
    }
}
const fileManager = new FileManager();
//# sourceMappingURL=file-manager.js.map