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

  function initQuickActions() {
    addQuickActions();
    hookClear();
    try {
      new MutationObserver(function () {
        addQuickActions();
        hookClear();
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuickActions);
  } else {
    initQuickActions();
  }
})();
