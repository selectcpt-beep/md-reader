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
      resolve(res || { canceled: true });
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
})();
