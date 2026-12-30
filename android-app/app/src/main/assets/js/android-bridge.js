// 安卓 WebView 适配层：把桌面版 Electron preload 暴露的 window.api 映射到原生 MdBridge。
// 只有存在 MdBridge 时才生效（桌面 Electron 走原 preload，不受影响）。
(function () {
  if (typeof window.MdBridge === 'undefined') return;

  function parse(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  var pickFolderResolver = null;
  window.__nativePickFolder = function (res) {
    if (pickFolderResolver) {
      var resolve = pickFolderResolver;
      pickFolderResolver = null;
      res = res || { canceled: true };
      if (res.error) {
        try {
          toast.error('打开选择器失败：' + res.error);
        } catch (e) {
          console.warn('[Bridge]', res.error);
        }
      }
      resolve(res);
    }
  };

  window.api = {
    fs: {
      pickFolder: function () {
        return new Promise(function (resolve) {
          pickFolderResolver = resolve;
          try {
            window.MdBridge.pickFolder();
          } catch (e) {
            pickFolderResolver = null;
            resolve({ canceled: true });
          }
        });
      },
      readDir: function (absPath) {
        return Promise.resolve(parse(window.MdBridge.readDir(absPath)) || { nodes: [] });
      },
      readFile: function (absPath) {
        return Promise.resolve(parse(window.MdBridge.readFile(absPath)) || { content: '', size: 0 });
      },
      writeFile: function (absPath, content) {
        try {
          var res = parse(window.MdBridge.writeFile(absPath, content));
          return Promise.resolve(res || { ok: false, error: '写入失败' });
        } catch (e) {
          return Promise.resolve({ ok: false, error: '写入失败' });
        }
      },
      watch: function () {
        return Promise.resolve({ watchId: 0 });
      },
      unwatch: function () {
        return Promise.resolve();
      },
      readAppAsset: function (relPath) {
        try {
          return Promise.resolve(window.MdBridge.readAppAsset(relPath));
        } catch (e) {
          return Promise.resolve('');
        }
      },
      onWatchEvent: function () {
        return function () {};
      },
    },
    app: {
      getRecentFolders: function () {
        return Promise.resolve(parse(window.MdBridge.getRecentFolders()) || []);
      },
      setRecentFolder: function (folderPath) {
        return Promise.resolve(parse(window.MdBridge.setRecentFolder(folderPath)) || []);
      },
      openExternal: function (url) {
        window.MdBridge.openExternal(url);
        return Promise.resolve();
      },
      getVersion: function () {
        return Promise.resolve(window.MdBridge.getVersion());
      },
      quit: function () {
        window.MdBridge.quit();
        return Promise.resolve();
      },
      showInFolder: function () {
        return Promise.resolve();
      },
      onOpenFile: function () {
        return function () {};
      },
    },
    config: {
      get: function () {
        return Promise.resolve({});
      },
      set: function () {
        return Promise.resolve();
      },
    },
  };

  // ===== 书库工具（占用空间 / 单本删除 / 检查更新 / 备份）=====
  window.api.books = {
    usage: function () {
      return Promise.resolve(parse(window.MdBridge.booksUsage()) || { totalBytes: 0, books: [] });
    },
    remove: function (dir) {
      try {
        return Promise.resolve(parse(window.MdBridge.deleteBook(dir)) || { ok: false, error: '删除失败' });
      } catch (e) {
        return Promise.resolve({ ok: false, error: '删除失败' });
      }
    },
    checkUpdates: function () {
      try {
        return Promise.resolve(parse(window.MdBridge.checkBookUpdates()) || { books: [] });
      } catch (e) {
        return Promise.resolve({ books: [] });
      }
    },
    sync: function (dir) {
      try {
        return Promise.resolve(parse(window.MdBridge.syncBook(dir)) || { ok: false, error: '同步失败' });
      } catch (e) {
        return Promise.resolve({ ok: false, error: '同步失败' });
      }
    },
    exportBackup: function () {
      try { window.MdBridge.exportBackup(); } catch (e) {}
    },
    importBackup: function () {
      try { window.MdBridge.importBackup(); } catch (e) {}
    },
    makeBackupZip: function () {
      try {
        return Promise.resolve(parse(window.MdBridge.makeBackupZip()) || { ok: false });
      } catch (e) {
        return Promise.resolve({ ok: false });
      }
    },
    restoreBackupZip: function (p) {
      try {
        var res = parse(window.MdBridge.restoreBackupZip(p)) || { ok: false };
        if (res && res.ok) {
          try {
            if (typeof storage !== 'undefined' && storage.reloadFromNative) storage.reloadFromNative();
          } catch (e) {}
        }
        return Promise.resolve(res);
      } catch (e) {
        return Promise.resolve({ ok: false });
      }
    },
  };

  // 备份事件回传（原生 emitBackup → 这里）
  window.__backupEvent = function (ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'exported') {
      try {
        var kb = Math.max(1, Math.round((ev.size || 0) / 1024));
        toast.success('已导出备份（' + kb + ' KB）');
      } catch (e) {}
    } else if (ev.type === 'imported') {
      try {
        if (typeof storage !== 'undefined' && storage.reloadFromNative) storage.reloadFromNative();
      } catch (e) {}
      try { toast.info('导入完成，正在重新载入…'); } catch (e) {}
      setTimeout(function () { location.reload(); }, 500);
    } else if (ev.type === 'error') {
      try { toast.error(ev.message || '备份操作失败'); } catch (e) {}
    }
  };

  // 手机端空状态加两个直达按钮（侧边栏里的「打开文件夹/打开文件」藏在抽屉里，不好找）
  function addQuickActions() {
    if (!window.matchMedia || !window.matchMedia('(max-width: 640px)').matches) return;
    var empty = document.querySelector('.empty-state');
    if (!empty || empty.querySelector('.md-quick-actions')) return;
    var wrap = document.createElement('div');
    wrap.className = 'md-quick-actions';
    wrap.style.cssText = 'display:flex;gap:10px;margin-top:16px;justify-content:center;';
    var b1 = document.createElement('button');
    b1.className = 'btn btn-primary';
    b1.textContent = '打开文件夹';
    b1.addEventListener('click', function () {
      var b = document.getElementById('open-folder-btn');
      if (b) b.click();
    });
    var b2 = document.createElement('button');
    b2.className = 'btn btn-secondary';
    b2.textContent = '打开文件';
    b2.addEventListener('click', function () {
      var b = document.getElementById('open-file-btn');
      if (b) b.click();
    });
    wrap.appendChild(b1);
    wrap.appendChild(b2);
    empty.appendChild(wrap);
  }

  // 点「清空」时顺手删掉导入的书籍副本（释放手机空间）
  function hookClear() {
    var btn = document.getElementById('clear-files-btn');
    if (!btn || btn.dataset.mdClearHooked) return;
    btn.dataset.mdClearHooked = '1';
    btn.addEventListener('click', function () {
      try {
        window.MdBridge.clearBooks();
      } catch (e) {}
    });
  }

  // ===== 在线更新（GitHub Release 滚动包 android-latest/mdreader.apk）=====
  var upd = { latest: null, busy: false, manual: false, started: false };

  function setUpdateBtn(text) {
    var b = document.getElementById('md-update-btn');
    if (b) b.textContent = text;
  }

  function ensureUpdateBtn() {
    var actions = document.querySelector('.panel-actions');
    if (!actions || document.getElementById('md-update-btn')) return;
    var b = document.createElement('button');
    b.id = 'md-update-btn';
    b.className = 'btn btn-secondary';
    b.textContent = '检查更新';
    b.addEventListener('click', function () {
      if (upd.busy) return;
      if (upd.latest) {
        upd.busy = true;
        setUpdateBtn('下载中…');
        try {
          window.MdBridge.downloadUpdate(upd.latest.url);
        } catch (e) {}
      } else {
        upd.manual = true;
        setUpdateBtn('检查中…');
        try {
          window.MdBridge.checkUpdate();
        } catch (e) {}
      }
    });
    actions.appendChild(b);
  }

  window.__updateEvent = function (ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'available') {
      upd.latest = ev;
      setUpdateBtn('更新到新版');
      try {
        toast.info('发现新版本：侧栏点「更新到新版」可直接更新');
      } catch (e) {}
    } else if (ev.type === 'none') {
      setUpdateBtn('已是最新');
      if (upd.manual) {
        try {
          toast.info('已是最新版本');
        } catch (e) {}
      }
    } else if (ev.type === 'downloading') {
      setUpdateBtn('下载中…');
    } else if (ev.type === 'ready') {
      upd.busy = false;
      setUpdateBtn('更新到新版');
      try {
        toast.info('下载完成：请在系统弹窗点「更新」');
      } catch (e) {}
    } else if (ev.type === 'error') {
      upd.busy = false;
      setUpdateBtn(upd.latest ? '更新到新版' : '检查更新');
      if (upd.manual) {
        try {
          toast.error(ev.message || '检查更新失败，请检查网络');
        } catch (e) {}
      }
    }
    upd.manual = false;
  };

  function autoCheckUpdate() {
    setTimeout(function () {
      try {
        window.MdBridge.checkUpdate();
      } catch (e) {}
    }, 2500);
  }

  // 原生 onStop 时调用：把阅读进度/位置立刻写盘
  window.__mdFlushState = function () {
    try {
      if (typeof storage !== 'undefined' && storage.flush) storage.flush();
    } catch (e) {}
  };

  // 系统返回键：先关浮层（抽屉/面板/弹层），都没开才退出 App；返回 true 表示已处理
  window.__mdHandleBack = function () {
    var sidebar = document.getElementById('sidebar');
    if (sidebar && sidebar.classList.contains('mobile-open')) {
      sidebar.classList.remove('mobile-open');
      var ov = document.getElementById('sidebar-overlay');
      if (ov) ov.classList.remove('visible');
      return true;
    }
    var closables = ['meta-panel', 'reading-popover', 'shortcuts-modal', 'cmdk'];
    for (var i = 0; i < closables.length; i++) {
      var el = document.getElementById(closables[i]);
      if (el && !el.classList.contains('hidden')) {
        el.classList.add('hidden');
        return true;
      }
    }
    return false;
  };

  // 状态栏图标颜色跟随页面主题（深色主题下用浅色图标）
  function syncStatusBarIcons() {
    try {
      var dark = document.body.classList.contains('theme-dark');
      if (window.MdBridge && typeof window.MdBridge.setDarkTheme === 'function') {
        window.MdBridge.setDarkTheme(dark);
      }
    } catch (e) {}
  }

  function initStatusBarSync() {
    syncStatusBarIcons();
    try {
      new MutationObserver(syncStatusBarIcons).observe(document.body, {
        attributes: true,
        attributeFilter: ['class']
      });
    } catch (e) {}
  }

  // 首屏静态提示还是桌面版「拖入…」文案，移动端替换掉
  function fixHintText() {
    var el = document.getElementById('current-filename');
    if (el && el.classList.contains('toolbar-hint') && el.textContent.indexOf('拖入') >= 0) {
      el.textContent = '点击左侧菜单 ☰ 打开文件或文件夹';
    }
  }

  function initQuickActions() {
    addQuickActions();
    hookClear();
    ensureUpdateBtn();
    fixHintText();
    if (!upd.started) {
      upd.started = true;
      initStatusBarSync();
      autoCheckUpdate();
    }
    try {
      new MutationObserver(function () {
        addQuickActions();
        hookClear();
        ensureUpdateBtn();
        fixHintText();
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuickActions);
  } else {
    initQuickActions();
  }
})();
