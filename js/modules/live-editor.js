"use strict";
// Typora 式 Milkdown 编辑器桥：打开文件时挂载，Ctrl/Cmd+S 写回磁盘
(function () {
    let session = null;
    let dirty = false;
    let saving = false;
    let saveTimer = null;
    let tocTimer = null;
    let lastTocSignature = null;
    const TOC_DEBOUNCE_MS = 200;
    function markScrollableTables(root) {
        const scope = root || document;
        scope.querySelectorAll('.tableWrapper, .milkdown-table-block').forEach((wrap) => {
            const table = wrap.querySelector('table');
            if (!table)
                return;
            const scrollable = wrap.scrollWidth > wrap.clientWidth + 2 || table.scrollWidth > wrap.clientWidth + 2;
            wrap.classList.toggle('is-scrollable', scrollable);
        });
    }
    function toastInfo(msg) {
        if (typeof toast !== 'undefined')
            toast.info(msg);
    }
    function toastOk(msg) {
        if (typeof toast !== 'undefined')
            toast.success(msg);
    }
    function toastErr(msg) {
        if (typeof toast !== 'undefined')
            toast.error(msg);
    }
    function canUse() {
        return typeof window.MdLiveEditor === 'object' && typeof window.MdLiveEditor.mount === 'function';
    }
    // 大纲签名：标题的层级和文字都没变就不重绘左侧目录
    function tocSignature(headings) {
        return headings.map(h => `${h.level}\u0000${h.text}`).join('\u0001');
    }
    function refreshToc(md) {
        if (!session)
            return;
        if (typeof markdownParser === 'undefined' || typeof toc === 'undefined')
            return;
        try {
            const headings = markdownParser.extractHeadings(md || '');
            const sig = tocSignature(headings);
            if (sig === lastTocSignature)
                return;
            lastTocSignature = sig;
            toc.render(headings);
            markScrollableTables(document.getElementById('milkdown-root') || document);
        }
        catch (e) {
            console.warn('[live-editor] 刷新大纲失败', e);
        }
    }
    function scheduleTocRefresh(md) {
        if (tocTimer)
            clearTimeout(tocTimer);
        tocTimer = setTimeout(() => {
            tocTimer = null;
            refreshToc(md);
        }, TOC_DEBOUNCE_MS);
    }
    function composeFull(body) {
        const front = (session && session.frontmatterRaw) || '';
        if (!front)
            return body || '';
        return front.endsWith('\n') ? front + (body || '') : front + '\n' + (body || '');
    }
    async function destroy() {
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        // 切换文件、清空、关闭前，把还没写回磁盘的改动先存上
        if (dirty) {
            await save({ quiet: true });
        }
        if (tocTimer) {
            clearTimeout(tocTimer);
            tocTimer = null;
        }
        lastTocSignature = null;
        if (session && session.instance) {
            try {
                await session.instance.destroy();
            }
            catch (e) {
                console.warn('[live-editor] destroy', e);
            }
        }
        session = null;
        dirty = false;
        document.body.classList.remove('is-editing', 'is-dirty', 'is-readonly');
    }
    function markDirty(md) {
        dirty = true;
        document.body.classList.add('is-dirty');
        if (session && session.file) {
            session.workingMarkdown = md;
            // 内存里的文件内容要带上开头的 frontmatter，否则切走再回来会丢掉
            session.file.content = composeFull(md);
        }
        scheduleAutosave();
        // 浏览器刷新会丢内存，编辑后立刻把会话存本地
        if (typeof fileManager !== 'undefined' && typeof fileManager.schedulePersistSession === 'function') {
            fileManager.schedulePersistSession();
        }
        if (typeof markdownParser !== 'undefined' && typeof ui !== 'undefined') {
            try {
                ui.updateWordCount(markdownParser.countWords(md));
            }
            catch (_) { }
        }
    }
    function scheduleAutosave() {
        if (saveTimer)
            clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            if (dirty)
                void save({ quiet: true });
        }, 800);
    }
    function downloadMarkdown(filename, content) {
        const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename || '未命名.md';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    async function save(opts) {
        const quiet = opts && opts.quiet;
        if (!session || !session.file) {
            if (!quiet)
                toastErr('没有可保存的文件');
            return false;
        }
        if (saving)
            return false;
        saving = true;
        try {
            const body = session.instance ? session.instance.getMarkdown() : (session.workingMarkdown || '');
            const full = composeFull(body);
            const canWriteDisk = session.file.absPath && window.api && window.api.fs && typeof window.api.fs.writeFile === 'function' && window.api.fs.canWriteDisk !== false;
            if (canWriteDisk) {
                const result = await window.api.fs.writeFile(session.file.absPath, full);
                session.file.content = full;
                session.file.size = result && result.size ? result.size : full.length;
            }
            else if (!quiet) {
                // 手机浏览器、或拖进来但没有磁盘路径的文件：下载一份改过的文件
                downloadMarkdown(session.file.name, full);
                session.file.content = full;
            }
            else {
                // quiet：浏览器写不了盘，至少把正文留在会话/历史上，刷新后还能恢复
                session.file.content = full;
                if (typeof fileManager !== 'undefined' && typeof fileManager.schedulePersistSession === 'function') {
                    fileManager.schedulePersistSession();
                }
                if (typeof storage !== 'undefined' && storage.addToHistory) {
                    storage.addToHistory(session.file);
                }
                dirty = false;
                document.body.classList.remove('is-dirty');
                saving = false;
                return true;
            }
            dirty = false;
            document.body.classList.remove('is-dirty');
            if (typeof fileManager !== 'undefined' && typeof fileManager.schedulePersistSession === 'function') {
                fileManager.schedulePersistSession();
            }
            if (!quiet) {
                toastOk(canWriteDisk ? '已保存' : '已下载修改后的文件');
                // 手动保存后回到只读，避免继续误改；quiet 自动保存保持编辑态
                if (session && session.instance && session.editing) {
                    session.editing = false;
                    session.instance.setReadonly(true);
                    document.body.classList.add('is-readonly');
                }
            }
            return true;
        }
        catch (e) {
            console.error('[live-editor] save', e);
            toastErr('保存失败：' + (e && e.message ? e.message : e));
            return false;
        }
        finally {
            saving = false;
        }
    }
    /**
     * @param {object} file LocalFile
     * @param {string} bodyMarkdown 已去掉 frontmatter 的正文
     * @param {string} [frontmatterRaw] 含 --- 的原文前缀
     */
    async function open(file, bodyMarkdown, frontmatterRaw) {
        await destroy();
        const root = document.getElementById('content-source');
        if (!root)
            return false;
        if (!canUse()) {
            toastInfo('编辑器未加载，回退为只读渲染');
            return false;
        }
        document.body.classList.add('is-editing');
        root.innerHTML = '';
        const host = document.createElement('div');
        host.id = 'milkdown-root';
        host.className = 'milkdown-root';
        root.appendChild(host);
        const instance = await window.MdLiveEditor.mount(host, bodyMarkdown || '', {
            readonly: true,
            onChange: (md) => {
                markDirty(md);
                // 编辑中左侧目录跟着正文标题变（短防抖，标题没变不重绘）
                scheduleTocRefresh(md);
            },
        });
        session = {
            file,
            instance,
            frontmatterRaw: frontmatterRaw || '',
            workingMarkdown: bodyMarkdown || '',
            editing: false,
        };
        dirty = false;
        document.body.classList.remove('is-dirty');
        document.body.classList.add('is-readonly');
        // 双击正文进入编辑；保存后可再回到只读
        if (!host._mdEditBound) {
            host._mdEditBound = true;
            host.addEventListener('dblclick', () => {
                if (!session || !session.instance)
                    return;
                if (session.editing)
                    return;
                session.editing = true;
                document.body.classList.remove('is-readonly');
                session.instance.setReadonly(false);
                try {
                    session.instance; /* focus handled by milkdown */
                }
                catch (_) { }
                if (typeof toast !== 'undefined')
                    toast.info('已进入编辑');
            });
        }
        // 外链：点一下就打开，不要被编辑器的链接浮条吃掉
        if (!host._mdLinkBound) {
            host._mdLinkBound = true;
            host.addEventListener('click', (e) => {
                const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
                if (!a)
                    return;
                const href = a.getAttribute('href') || '';
                if (!/^(https?:|mailto:|tel:)/i.test(href))
                    return;
                e.preventDefault();
                e.stopPropagation();
                if (window.api && window.api.app && typeof window.api.app.openExternal === 'function') {
                    void window.api.app.openExternal(href);
                }
                else {
                    window.open(href, '_blank', 'noopener');
                }
            }, true);
        }
        // 大纲：打开时先画一次，之后由 onChange 防抖刷新
        if (typeof markdownParser !== 'undefined' && typeof toc !== 'undefined') {
            const headings = markdownParser.extractHeadings(bodyMarkdown || '');
            lastTocSignature = tocSignature(headings);
            toc.render(headings);
        }
        requestAnimationFrame(() => markScrollableTables(host));
        setTimeout(() => markScrollableTables(host), 300);
        return true;
    }
    function isDirty() { return dirty; }
    function getSession() { return session; }
    // 快捷键保存
    document.addEventListener('keydown', (e) => {
        const mod = e.metaKey || e.ctrlKey;
        if (mod && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S')) {
            if (!session)
                return;
            e.preventDefault();
            void save();
        }
    });
    window.addEventListener('beforeunload', (e) => {
        // 先 quiet 保存到本地会话；浏览器仍可能丢未落盘内容，给一个离开提示
        if (dirty) {
            try {
                void save({ quiet: true });
            }
            catch (_) { }
            if (typeof fileManager !== 'undefined' && typeof fileManager.schedulePersistSession === 'function') {
                // 同步尽量多写一次
                try {
                    const sessionData = fileManager.buildOpenSession && fileManager.buildOpenSession();
                    if (sessionData && typeof storage !== 'undefined')
                        storage.saveSession(sessionData);
                }
                catch (_) { }
            }
            e.preventDefault();
            e.returnValue = '';
            return '';
        }
        if (typeof fileManager !== 'undefined' && fileManager.buildOpenSession && typeof storage !== 'undefined') {
            try {
                storage.saveSession(fileManager.buildOpenSession());
            }
            catch (_) { }
        }
    });
    window.liveEditor = { open, destroy, save, isDirty, getSession, canUse };
})();
//# sourceMappingURL=live-editor.js.map