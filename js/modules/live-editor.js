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
    // 表格横滚提示的重算监听（窗口尺寸/滚动时都重算），切换文件时清理
    let tableRecalcRaf = null;
    let tableRecalcHandlers = null;
    function markScrollableTables(root) {
        const scope = root || document;
        scope.querySelectorAll('.tableWrapper, .milkdown-table-block').forEach((wrap) => {
            const table = wrap.querySelector('table');
            if (!table)
                return;
            const scrollable = wrap.scrollWidth > wrap.clientWidth + 2 || table.scrollWidth > wrap.clientWidth + 2;
            wrap.classList.toggle('is-scrollable', scrollable);
            // 滑到最右就没更多列了，提示可以收起（滚动时重算才有意义）
            const atEnd = wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2;
            wrap.classList.toggle('is-at-end', scrollable && atEnd);
        });
    }
    // 节流重算：resize/scroll 很频繁，一帧里最多算一次
    function scheduleTableRecalc() {
        if (tableRecalcRaf)
            return;
        tableRecalcRaf = requestAnimationFrame(() => {
            tableRecalcRaf = null;
            const root = document.getElementById('milkdown-root');
            if (root)
                markScrollableTables(root);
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
        // 表格重算监听先撤掉
        if (tableRecalcHandlers) {
            window.removeEventListener('resize', tableRecalcHandlers.onTableResize);
            if (tableRecalcHandlers.host) {
                tableRecalcHandlers.host.removeEventListener('scroll', tableRecalcHandlers.onTableScroll, true);
            }
            tableRecalcHandlers = null;
        }
        if (tableRecalcRaf) {
            cancelAnimationFrame(tableRecalcRaf);
            tableRecalcRaf = null;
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
        document.body.classList.remove('is-editing', 'is-dirty', 'is-readonly', 'is-edit-mode');
        syncModeUi();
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
                // quiet：浏览器写不了盘，至少把正文留在会话/历史上，刷新后还能恢复。
                // 注意：这里不要清 dirty——草稿只是存进了本地会话，没写回磁盘，
                // 改动仍是“未保存”的；清掉 dirty 会让放弃更改误判“没有未保存的更改”
                // （见 canDiscardChanges），已编辑标记也会提前消失。
                session.file.content = full;
                if (typeof fileManager !== 'undefined' && typeof fileManager.schedulePersistSession === 'function') {
                    fileManager.schedulePersistSession();
                }
                if (typeof storage !== 'undefined' && storage.addToHistory) {
                    storage.addToHistory(session.file);
                }
                saving = false;
                return true;
            }
            dirty = false;
            document.body.classList.remove('is-dirty');
            // 保存完立刻把会话和历史里的副本也换成保存后的版本，别留防抖窗口期
            // （之前只走 450ms 防抖保存，立刻刷新/重开会读到保存前的旧副本）
            persistSessionNow();
            if (typeof storage !== 'undefined' && storage.addToHistory)
                storage.addToHistory(session.file);
            if (!quiet) {
                // 手动保存后留在编辑态：之前会悄悄切回只读，用户再按退格/Delete/Ctrl+Z
                // 全没反应，还以为“改的字符删不掉”。现在明确告诉用户保存结果和之后能干什么。
                const leaving = opts && opts.leaving;
                if (canWriteDisk) {
                    toastOk(leaving ? `已保存到原文件 ${session.file.name}` : `已保存到原文件 ${session.file.name}，可继续编辑`, 5000);
                }
                else if (leaving) {
                    toastOk(`已保存：下载了 ${session.file.name}（浏览器不能直接写回原文件）`, 6000);
                }
                else {
                    toastOk(`已保存：下载了 ${session.file.name}（浏览器不能直接写回原文件）。可继续编辑；不要了点 ⋯ 菜单里的“放弃更改”`, 6000);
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
    function syncModeUi() {
        const reading = !session || !session.editing;
        const chip = document.getElementById('mode-chip');
        if (chip) {
            chip.textContent = reading ? '阅读' : '编辑中';
            chip.hidden = !session;
            chip.dataset.mode = reading ? 'reading' : 'editing';
        }
        const editBtn = document.getElementById('edit-file-btn');
        if (editBtn) {
            editBtn.setAttribute('aria-pressed', reading ? 'false' : 'true');
        }
    }
    function enterEditMode(opts) {
        const focusAt = opts && opts.focusAt;
        if (!session || !session.instance)
            return false;
        if (session.editing) {
            if (focusAt && typeof session.instance.focusAt === 'function') {
                try {
                    session.instance.focusAt(focusAt.x, focusAt.y);
                }
                catch (_) { }
            }
            return true;
        }
        const sidebar = document.getElementById('sidebar');
        const sidebarCls = sidebar ? sidebar.className : '';
        session.editing = true;
        document.body.classList.remove('is-readonly');
        document.body.classList.add('is-edit-mode');
        session.instance.setReadonly(false);
        if (focusAt && typeof session.instance.focusAt === 'function') {
            try {
                session.instance.focusAt(focusAt.x, focusAt.y);
            }
            catch (_) { }
        }
        if (sidebar && sidebar.className !== sidebarCls)
            sidebar.className = sidebarCls;
        syncModeUi();
        if (typeof toast !== 'undefined')
            toast.info('已进入编辑');
        return true;
    }
    async function leaveEditMode() {
        if (!session || !session.instance)
            return false;
        if (!session.editing) {
            syncModeUi();
            return true;
        }
        // 离开编辑前先处理未保存改动。网页版要真正下载一份，不能只静默留在会话里，
        // 否则回到阅读后保存按钮被藏起，用户会以为已经存好。
        // 保存失败或仍是未保存时，留在编辑态，保存入口还在。
        if (dirty) {
            let ok = false;
            try {
                ok = await save({ leaving: true });
            }
            catch (_) {
                ok = false;
            }
            if (!ok || dirty) {
                if (typeof toast !== 'undefined')
                    toast.info('还没保存成功，仍停在编辑，可以再点保存');
                return false;
            }
        }
        session.editing = false;
        document.body.classList.add('is-readonly');
        document.body.classList.remove('is-edit-mode');
        session.instance.setReadonly(true);
        try {
            const ae = document.activeElement;
            if (ae && typeof ae.blur === 'function')
                ae.blur();
        }
        catch (_) { }
        syncModeUi();
        if (typeof toast !== 'undefined')
            toast.info('已回到阅读');
        return true;
    }
    function isEditMode() {
        return !!(session && session.editing);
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
        // 打开默认阅读（只读）：手机滑动不易误改；点「编辑」才进入可改
        document.body.classList.add('is-editing', 'is-readonly');
        document.body.classList.remove('is-edit-mode');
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
                // 编辑会重画表格容器，上面的 is-scrollable 跟着丢了，「左右滑动看更多列」消失、表格块变矮；
                // 标题没变时目录刷新会直接返回，不会顺带重算，所以这里单独重算一次。
                scheduleTableRecalc();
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
        syncModeUi();
        // 相对图片重写（文件夹模式）：编辑器挂载后统一处理一次。
        // 只读渲染路径在 ui.js 里也会调；编辑器路径是 ProseMirror 节点，这里不调就漏了。
        if (typeof fileManager !== 'undefined' && typeof fileManager.rewriteContentAssets === 'function') {
            try {
                fileManager.rewriteContentAssets(host);
            }
            catch (_) { }
        }
        // 单击落在表格外、但光标被探进表头时，把光标拉回表格外（单击也会漏，见探针）。
        // 只纠正折叠光标：拖选出来的选区非空，不动它，免得把拖出来的选区打散。
        if (!host._mdClickBound) {
            host._mdClickBound = true;
            host.addEventListener('click', (e) => {
                if (!session || !session.instance)
                    return;
                try {
                    if (typeof session.instance.fixTableLeak === 'function') {
                        session.instance.fixTableLeak(e.clientX, e.clientY, true);
                    }
                }
                catch (_) { }
            });
        }
        // 双击正文进入编辑（默认已是编辑态，这里是兜底：万一哪条路又切回只读，
        // 双击还能进编辑；进编辑不该动侧栏，先记下侧栏状态，进完编辑如果变了就恢复。
        // 2026-12-11 实测：双击进编辑侧栏自己收起来了；代码里三处折叠入口
        // 都不是双击直接触发的，无头复现也没复现出来，先加这道防线兜底）
        if (!host._mdEditBound) {
            host._mdEditBound = true;
            host.addEventListener('dblclick', (e) => {
                if (!session || !session.instance)
                    return;
                // 双击落在表格外、但光标被 ProseMirror 探进表头时，把光标拉回表格外。
                // 默认已是编辑态，ProseMirror 自己的双击选词先跑，跑完这里再纠正；
                // 点在单元格里、光标本来就不在表里时它什么都不做，正常选词不受影响。
                // 双击传 allowInsert=true：点在表上缝隙里时按上下位置选落点，离表近
                // 就在表前插一个空段落（不缀标题、不进表头），离上一块近才落上一块末尾。
                // 注意：双击选词会在 dblclick 事件派发完之后才最终落稳（浏览器默认
                // 选词动作），同步纠正会被事后落稳的选词盖回去（探针 debug11/debug12
                // 已证实：同步纠正后选区又回到“说明”词选上）。所以同步纠正一次，再约
                // 一个 0ms 延迟纠正，等选区落稳后再拉回；同时 preventDefault 拦掉
                // 浏览器原生的双击选词（ProseMirror 自己已在 mousedown 时选过词）。
                // 第五轮改成 0/30/100ms 三次复查：无头探针里主线程空闲，0ms 够；
                // 真浏览器主线程忙，选词可能在 0ms 之后才落稳。延迟复查走
                // recheckTableLeak（只在选区确实还落在表里时才纠正），不用
                // fixTableLeak——后者每次都重跑插段落逻辑，用户 100ms 内打了字
                // 会多插一个段落、光标被挪走。
                e.preventDefault();
                try {
                    if (typeof session.instance.fixTableLeak === 'function') {
                        session.instance.fixTableLeak(e.clientX, e.clientY, false, true);
                    }
                }
                catch (_) { }
                // 第七轮晚落稳守卫：双击选词可能在 100ms 守卫收工后才落回表头
                // （探针 probe-gap7-late.cjs 已证实：300ms/700ms 再把选区设回表头词，
                // 打字就进表头；50ms 内的守卫能拦住）。真浏览器主线程忙、选词落稳
                // 晚，100ms 根本不够。所以：
                // ① 延迟复查从 [0,30,100] 延长到 [0,30,100,200,400,700,1000]；
                // ② 再加一道 selectionchange 快守卫：双击后 1000ms 内，选区一落回
                //    表里就立刻拉回来，不用等到下一个定时点——用户 1 秒内打字也
                //    不会进表头。
                // 两道守卫都只在“点不在真单元格上、选区确实在表里”时才纠正
                // （recheckTableLeak 里判）；用户一旦自己点了鼠标（接管），待复查
                // 立刻撤，不跟用户抢光标；按了键也撤快守卫（定时复查仍留作后备，
                // 打字后选区在新段落里、复查是空操作）；换了文件（session 变了）
                // 也撤，不拿旧坐标去碰新文档。
                const dblSession = session;
                const gx = e.clientX, gy = e.clientY;
                const guardUntil = Date.now() + 1000;
                if (host._mdRecheckTimers)
                    host._mdRecheckTimers.forEach(clearTimeout);
                host._mdRecheckTimers = [];
                [0, 30, 100, 200, 400, 700, 1000].forEach((ms) => {
                    host._mdRecheckTimers.push(setTimeout(() => {
                        try {
                            if (session === dblSession && session && session.instance && typeof session.instance.recheckTableLeak === 'function') {
                                session.instance.recheckTableLeak(gx, gy);
                            }
                        }
                        catch (_) { }
                    }, ms));
                });
                const disarmRecheckTimers = () => {
                    if (host._mdRecheckTimers) {
                        host._mdRecheckTimers.forEach(clearTimeout);
                        host._mdRecheckTimers = [];
                    }
                    document.removeEventListener('mousedown', disarmRecheckTimers, true);
                };
                document.addEventListener('mousedown', disarmRecheckTimers, true);
                setTimeout(disarmRecheckTimers, 1000);
                let selGuardOff = false;
                let selGuardTimer = null;
                const disarmSelGuard = () => {
                    if (selGuardOff)
                        return;
                    selGuardOff = true;
                    if (selGuardTimer)
                        clearTimeout(selGuardTimer);
                    document.removeEventListener('selectionchange', onGuardSelChange);
                    document.removeEventListener('mousedown', disarmSelGuard, true);
                    document.removeEventListener('keydown', disarmSelGuard, true);
                };
                const onGuardSelChange = () => {
                    if (selGuardOff)
                        return;
                    if (!dblSession || session !== dblSession || !session.instance) {
                        disarmSelGuard();
                        return;
                    }
                    if (Date.now() > guardUntil) {
                        disarmSelGuard();
                        return;
                    }
                    try {
                        if (typeof session.instance.recheckTableLeak === 'function') {
                            session.instance.recheckTableLeak(gx, gy);
                        }
                    }
                    catch (_) { }
                };
                selGuardTimer = setTimeout(disarmSelGuard, 1000);
                document.addEventListener('selectionchange', onGuardSelChange);
                document.addEventListener('mousedown', disarmSelGuard, true);
                document.addEventListener('keydown', disarmSelGuard, true);
                // 双击仍可进编辑（桌面兜底）；手机主入口是顶栏「编辑」按钮
                enterEditMode({ focusAt: { x: e.clientX, y: e.clientY } });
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
        // 打开时也刷新字数：不然右下角留的是上个文件的残留数
        // （2026-12-11 实测打开就显示 44 字），要打字才变回来。
        if (typeof markdownParser !== 'undefined' && typeof ui !== 'undefined') {
            try {
                ui.updateWordCount(markdownParser.countWords(bodyMarkdown || ''));
            }
            catch (_) { }
        }
        requestAnimationFrame(() => markScrollableTables(host));
        setTimeout(() => markScrollableTables(host), 300);
        // 表格横滚提示：窗口尺寸变了、内容滚动了都重算（之前只在打开/标题变时算一次）
        const onTableResize = () => scheduleTableRecalc();
        const onTableScroll = () => scheduleTableRecalc();
        window.addEventListener('resize', onTableResize);
        host.addEventListener('scroll', onTableScroll, true);
        tableRecalcHandlers = { onTableResize, onTableScroll, host };
        return true;
    }
    function isDirty() { return dirty; }
    function getSession() { return session; }
    // 立刻把会话（localStorage）写成当前这份，避免 450ms 防抖窗口期内刷新/重开
    // 读到保存前的旧副本。保存、放弃更改后都走这里。
    function persistSessionNow() {
        try {
            if (typeof fileManager !== 'undefined' && fileManager.buildOpenSession && typeof storage !== 'undefined') {
                storage.saveSession(fileManager.buildOpenSession());
            }
        }
        catch (_) { }
    }
    // 能不能放弃更改：有原文快照、且当前内容和原文不一样。
    // 注意：不能拿 dirty 当门——800ms 静默自动保存会把改过的内容写进
    // file.content 并清掉 dirty（草稿只存进了本地会话，没写回磁盘），那时
    // dirty 是 false、内容却和原文不一样，门一关就弹出“没有未保存的更改”，
    // 内容也回不去（2026-12-11 实测）。所以只按内容比对。
    function canDiscardChanges() {
        if (!session || !session.file)
            return false;
        const orig = session.file.originalContent;
        if (orig == null)
            return false;
        return session.file.content !== orig;
    }
    // 只清内存里的改动、不重挂编辑器：正文换回原文、清掉脏标记。
    // 调用方随后重新打开文件（重挂时 destroy 看到 dirty 已清，不会把旧改动存回去）。
    function discardUnsavedChanges() {
        if (!canDiscardChanges())
            return false;
        const orig = session.file.originalContent;
        session.file.content = orig;
        session.workingMarkdown =
            typeof markdownParser !== 'undefined' && markdownParser.removeFrontmatter
                ? markdownParser.removeFrontmatter(orig)
                : orig;
        dirty = false;
        document.body.classList.remove('is-dirty');
        return true;
    }
    // 放弃更改，回到打开时的原文：换回原文、重挂、把会话和历史里的副本也同步换成原文
    async function revertToOriginal() {
        if (!session || !session.file) {
            toastInfo('没有打开的文件');
            return false;
        }
        if (!canDiscardChanges()) {
            toastInfo('没有未保存的更改');
            return false;
        }
        const file = session.file;
        const raw = file.originalContent;
        const fmMatch = raw.match(/^---\n[\s\S]*?\n---\n?/);
        const frontmatterRaw = fmMatch ? fmMatch[0] : '';
        const body = typeof markdownParser !== 'undefined' ? markdownParser.removeFrontmatter(raw) : raw;
        discardUnsavedChanges();
        const ok = await open(file, body, frontmatterRaw);
        if (!ok)
            return false;
        // 放弃后立刻刷新字数：恢复内容、重挂文件全程没调 updateWordCount，
        // 字数只在打字时的 markDirty() 里刷新，放弃后右下角还停在改过的数字上。
        // open() 里已经刷过一次（打开时刷新），这里再按原文刷一次是双保险，
        // 直接用当时算好的 body，不重算。
        if (typeof markdownParser !== 'undefined' && typeof ui !== 'undefined') {
            try {
                ui.updateWordCount(markdownParser.countWords(body));
            }
            catch (_) { }
        }
        persistSessionNow();
        if (typeof storage !== 'undefined' && storage.addToHistory)
            storage.addToHistory(file);
        toastOk('已放弃更改，回到打开时的原文');
        return true;
    }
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
    window.liveEditor = { open, destroy, save, isDirty, getSession, canUse, canDiscardChanges, discardUnsavedChanges, revertToOriginal, enterEditMode, leaveEditMode, isEditMode, syncModeUi };
})();
//# sourceMappingURL=live-editor.js.map