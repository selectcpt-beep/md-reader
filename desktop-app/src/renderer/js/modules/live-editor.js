// Typora 式 Milkdown 编辑器桥：打开文件时挂载，Ctrl/Cmd+S 写回磁盘
(function () {
  let session = null;
  let dirty = false;
  let saving = false;
  let saveTimer = null;

  function toastInfo(msg) {
    if (typeof toast !== 'undefined') toast.info(msg);
  }
  function toastOk(msg) {
    if (typeof toast !== 'undefined') toast.success(msg);
  }
  function toastErr(msg) {
    if (typeof toast !== 'undefined') toast.error(msg);
  }

  function canUse() {
    return typeof window.MdLiveEditor === 'object' && typeof window.MdLiveEditor.mount === 'function';
  }

  async function destroy() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (session && session.instance) {
      try { await session.instance.destroy(); } catch (e) { console.warn('[live-editor] destroy', e); }
    }
    session = null;
    dirty = false;
    document.body.classList.remove('is-editing', 'is-dirty');
  }

  function markDirty(md) {
    dirty = true;
    document.body.classList.add('is-dirty');
    if (session && session.file) {
      session.file.content = md;
      // 若正文前面去掉过 frontmatter，保存时要拼回去
      session.workingMarkdown = md;
    }
    if (typeof markdownParser !== 'undefined' && typeof ui !== 'undefined') {
      try { ui.updateWordCount(markdownParser.countWords(md)); } catch (_) {}
    }
  }

  async function save() {
    if (!session || !session.file) {
      toastErr('没有可保存的文件');
      return false;
    }
    if (!session.file.absPath) {
      toastErr('当前文件没有磁盘路径，无法写回（拖入的临时文件请先放到文件夹里再打开）');
      return false;
    }
    if (saving) return false;
    saving = true;
    try {
      const body = session.instance ? session.instance.getMarkdown() : (session.workingMarkdown || '');
      const front = session.frontmatterRaw || '';
      const full = front ? (front.endsWith('\n') ? front + body : front + '\n' + body) : body;
      const result = await window.api.fs.writeFile(session.file.absPath, full);
      session.file.content = full;
      session.file.size = result.size;
      dirty = false;
      document.body.classList.remove('is-dirty');
      toastOk('已保存');
      return true;
    } catch (e) {
      console.error('[live-editor] save', e);
      toastErr('保存失败：' + (e && e.message ? e.message : e));
      return false;
    } finally {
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
    if (!root) return false;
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
      onChange: (md) => markDirty(md),
    });

    session = {
      file,
      instance,
      frontmatterRaw: frontmatterRaw || '',
      workingMarkdown: bodyMarkdown || '',
    };
    dirty = false;
    document.body.classList.remove('is-dirty');

    // 大纲：用正文标题（编辑态首版；后续可接 ProseMirror 更新）
    if (typeof markdownParser !== 'undefined' && typeof toc !== 'undefined') {
      toc.render(markdownParser.extractHeadings(bodyMarkdown || ''));
    }
    return true;
  }

  function isDirty() { return dirty; }
  function getSession() { return session; }

  // 快捷键保存
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S')) {
      if (!session) return;
      e.preventDefault();
      void save();
    }
  });

  window.liveEditor = { open, destroy, save, isDirty, getSession, canUse };
})();
