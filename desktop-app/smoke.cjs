// 冒烟验证：加载 dist/renderer/index.html，校验 preload 桥 / IPC / 全局模块 / 空态渲染
const { app, BrowserWindow } = require('electron');
const path = require('path');

const root = __dirname;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`);
}

app.whenReady().then(async () => {
  // 强制退出保险：90s 无结果直接退出
  const killer = setTimeout(() => { console.log('\n[smoke] 超时强制退出'); app.exit(2); }, 90000);

  let closeAllWatchers = null;
  try {
    const { registerFsIpc, closeAllWatchers: caw } = require(path.join(root, 'dist/main/ipc/fs.js'));
    const { registerAppIpc } = require(path.join(root, 'dist/main/ipc/app.js'));
    const { registerConfigIpc } = require(path.join(root, 'dist/main/ipc/config.js'));
    closeAllWatchers = caw;
    registerFsIpc();
    registerAppIpc();
    registerConfigIpc();
  } catch (e) {
    console.log('IPC 注册失败（若仅冒烟可忽略）:', e.message);
  }

  const win = new BrowserWindow({
    show: false,
    width: 1000,
    height: 700,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(root, 'dist/preload/preload.js'),
    },
  });

  win.webContents.on('console-message', (_e, level, message) => {
    console.log(`[renderer:${level}] ${message}`);
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.log(`[renderer] did-fail-load ${code} ${desc}`);
  });

  await win.loadFile(path.join(root, 'dist/renderer/index.html'));
  await new Promise((r) => setTimeout(r, 1500));

  const probe = await win.webContents.executeJavaScript(`(async () => {
    const out = {};
    out.hasApi = typeof window.api === 'object';
    out.hasFsBridge = out.hasApi && typeof window.api.fs === 'object';
    out.globals = [
      'CONFIG=' + typeof CONFIG, 'Utils=' + typeof Utils, 'Icons=' + typeof Icons,
      'toast=' + typeof toast, 'storage=' + typeof storage, 'markdownParser=' + typeof markdownParser,
      'toc=' + typeof toc, 'glossary=' + typeof glossary, 'skillParser=' + typeof skillParser,
      'cmdPalette=' + typeof cmdPalette, 'fileManager=' + typeof fileManager, 'ui=' + typeof ui,
    ].join(', ');
    out.bodyClass = document.body.className;
    out.emptyState = (document.getElementById('content-source')?.innerHTML || '').indexOf('准备就绪') >= 0;
    out.title = document.title;
    out.scriptCount = document.scripts.length;
    try {
      const t = await window.api.fs.readAppAsset('data/tech-terms.json');
      out.asset = 'ok:' + (t.length > 10 ? t.length + 'chars' : '?');
    } catch (e) { out.asset = 'ERR:' + e.message; }
    try {
      const r = await window.api.fs.readFile('C:/Windows/win.ini');
      out.readFile = 'blocked?' + r; // 不应成功（win.ini 不在白名单）
    } catch (e) { out.readFile = 'rejected:' + e.message; }
    return out;
  })()`);

  check('preload 桥 window.api 存在', probe.hasApi);
  check('window.api.fs 桥存在', probe.hasFsBridge);
  check('全局模块全部加载', !/=\s*undefined/.test(probe.globals), probe.globals);
  check('空态渲染（准备就绪）', probe.emptyState);
  check('标题 MD Reader', probe.title.indexOf('MD Reader') >= 0, probe.title);
  check('asset 经 IPC 读取', probe.asset.startsWith('ok:'), probe.asset);
  check('白名单外路径被拒绝', probe.readFile.startsWith('rejected:'), probe.readFile);

  // 白名单成功路径：预注册项目根 → readDir 应返回节点
  const scanRoot = path.join(root, '..');
  try {
    const { addAllowedRoot } = require(path.join(root, 'dist/main/utils/path.js'));
    addAllowedRoot(scanRoot);
  } catch (e) {
    console.log('addAllowedRoot 失败:', e.message);
  }
  const dir = await win.webContents.executeJavaScript(`(async () => {
    const r = await window.api.fs.readDir(${JSON.stringify(scanRoot)});
    const pv = (r.nodes || []).filter(n => n.previewable);
    return { count: (r.nodes || []).length, previewableCount: pv.length, previewableNames: pv.slice(0,5).map(n => n.name).join(',') };
  })()`);
  check('readDir 白名单内成功', dir.count > 0, 'nodes=' + dir.count);
  check('readDir 含 previewable 节点', dir.previewableCount > 0, dir.previewableNames);

  // 渲染链路：File 对象 → loadFiles → markdown 解析 → 渲染 HTML
  const render = await win.webContents.executeJavaScript(`(async () => {
    const f = new File(['# 标题测试\\n\\n**加粗**\\n\\n\`\`\`js\\nconst a = 1;\\n\`\`\`\\n'], 'demo.md', { type: 'text/markdown' });
    const loaded = await fileManager.loadFiles([f]);
    const file = await fileManager.openFile(0);
    const html = document.getElementById('content-source').innerHTML;
    const filename = document.getElementById('current-filename').textContent;
    return {
      loaded: loaded.length,
      hasH1: html.indexOf('<h1') >= 0,
      hasBold: html.indexOf('<strong>') >= 0,
      hasCode: html.indexOf('<code') >= 0 && html.indexOf('hljs') >= 0,
      sanitized: html.indexOf('准备就绪') < 0,
      filename,
    };
  })()`);
  check('渲染：文件已加载', render.loaded === 1, 'files=' + render.loaded);
  check('渲染：h1 生成', render.hasH1);
  check('渲染：加粗生成', render.hasBold);
  check('渲染：代码高亮', render.hasCode);
  check('渲染：文件名更新', render.filename === 'demo.md', render.filename);

  // S4：主题持久化 + 命令面板（Ctrl/Cmd+K）
  const ux = await win.webContents.executeJavaScript(`(async () => {
    ui.applyTheme('dark');
    ui.saveConfig();
    await new Promise(r => setTimeout(r, 50));
    const bodyDark = document.body.classList.contains('theme-dark');
    const cfg = JSON.parse(localStorage.getItem('mdreader_config') || '{}');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    await new Promise(r => setTimeout(r, 50));
    const cmdkOpen = !document.getElementById('cmdk').classList.contains('hidden');
    ui.applyTheme('light');
    ui.saveConfig();
    return { bodyDark, savedTheme: cfg.theme, cmdkOpen };
  })()`);
  check('主题：applyTheme dark 生效', ux.bodyDark);
  check('主题：持久化到 localStorage', ux.savedTheme === 'dark', 'theme=' + ux.savedTheme);
  check('命令面板：Ctrl+K 打开', ux.cmdkOpen);

  // S4：文件夹真实扫描（IPC readFile）+ 相对图片/链接重写
  const tmpFs = require('fs');
  const os = require('os');
  const tmpDir = tmpFs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-smoke-'));
  tmpFs.writeFileSync(path.join(tmpDir, 'img.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  tmpFs.writeFileSync(path.join(tmpDir, 'doc2.md'), '# 第二个文件\\n');
  tmpFs.writeFileSync(
    path.join(tmpDir, 'doc.md'),
    '# 主文件\\n\\n![图](img.png)\\n\\n[跳转](doc2.md)\\n'
  );
  try {
    const { addAllowedRoot: allowRoot } = require(path.join(root, 'dist/main/utils/path.js'));
    allowRoot(tmpDir);
  } catch (e) {}
  const folder = await win.webContents.executeJavaScript(`(async () => {
    const files = await fileManager['scanDir'](${JSON.stringify(tmpDir)}, ${JSON.stringify(tmpDir)}, 0);
    fileManager.files = files;
    fileManager.renderFileTree();
    fileManager.rootPath = ${JSON.stringify(tmpDir)};
    await fileManager.openFile(0);
    const container = document.getElementById('content-source');
    const img = container.querySelector('img');
    const link = container.querySelector('a[href]');
    const treeItems = document.querySelectorAll('#file-tree .file-item').length;
    const treeNames = Array.from(document.querySelectorAll('#file-tree .file-item')).map(b => b.textContent.trim());
    let linkResult = 'no-link';
    if (link) {
      link.click();
      await new Promise(r => setTimeout(r, 120));
      const filename = document.getElementById('current-filename').textContent;
      linkResult = (filename === 'doc2.md') ? 'opened:' + filename : 'not-opened:' + filename;
    }
    return { treeItems, treeNames, imgSrc: img ? img.getAttribute('src') : 'no-img', linkHref: link ? link.getAttribute('href') : 'no-link', linkResult };
  })()`);
  check('文件夹扫描：树节点生成', folder.treeItems >= 2, folder.treeNames.join(','));
  check('文件夹扫描：相对图片重写为 file://', /^file:\/\/\/.*img\.png$/.test(folder.imgSrc || ''), folder.imgSrc);
  check('文件夹扫描：相对链接拦截', folder.linkHref === '#' && folder.linkResult.startsWith('opened:'), folder.linkResult);
  tmpFs.rmSync(tmpDir, { recursive: true, force: true });

  // S5：外部文件打开链路（模拟文件关联：main 白名单放行 → open-file-external → 渲染）
  const extDir = tmpFs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-ext-'));
  tmpFs.writeFileSync(path.join(extDir, '外部.md'), '# 外部文件\\n\\n内容内容\\n');
  try {
    const { addAllowedRoot: allowRoot } = require(path.join(root, 'dist/main/utils/path.js'));
    allowRoot(extDir);
  } catch (e) {}
  const extFile = path.join(extDir, '外部.md');
  win.webContents.send('open-file-external', extFile);
  await new Promise((r) => setTimeout(r, 250));
  const ext = await win.webContents.executeJavaScript(`(() => ({
    filename: document.getElementById('current-filename').textContent,
    hasH1: (document.getElementById('content-source').innerHTML || '').indexOf('<h1') >= 0,
    notEmpty: !document.body.classList.contains('is-empty'),
  }))()`);
  check('外部文件：open-file-external 后打开', ext.filename === '外部.md' && ext.hasH1, 'file=' + ext.filename);
  check('外部文件：退出空态', ext.notEmpty);
  tmpFs.rmSync(extDir, { recursive: true, force: true });

  // S7：TC-013 XSS 净化（script/iframe/onerror 注入经真实渲染链路）
  const xss = await win.webContents.executeJavaScript(`(async () => {
    const evil = new File(['# XSS\\n\\n<script>window.__xss=1<\\/script>\\n\\n<iframe src="javascript:alert(1)"></iframe>\\n\\n<img src=x onerror="window.__xss=2">'], 'xss.md', { type: 'text/markdown' });
    await fileManager.loadFiles([evil]);
    await fileManager.openFile(0);
    const html = document.getElementById('content-source').innerHTML;
    return {
      hasScriptTag: html.indexOf('<script') >= 0,
      hasIframe: html.indexOf('<iframe') >= 0,
      hasOnError: html.indexOf('onerror=') >= 0,
      xssTriggered: typeof window.__xss !== 'undefined',
    };
  })()`);
  check('XSS：script 标签被净化', !xss.hasScriptTag && !xss.xssTriggered, 'xss=' + xss.xssTriggered);
  check('XSS：iframe 被移除', !xss.hasIframe);
  check('XSS：onerror 事件剥离', !xss.hasOnError);

  // S7：TC-003 500KB 大文件渲染 ≤ 300ms
  const bigPerf = await win.webContents.executeJavaScript(`(async () => {
    const big = '# 大文件基准\\n\\n' + ('段落' + ' 测试内容 '.repeat(50) + '\\n\\n').repeat(2500);
    const f = new File([big], 'big.md', { type: 'text/markdown' });
    await fileManager.loadFiles([f]);
    const t0 = performance.now();
    await fileManager.openFile(0);
    const ms = performance.now() - t0;
    return { ms, len: big.length };
  })()`);
  check('TC-003：500KB 渲染 ≤ 300ms', bigPerf.len >= 500000 && bigPerf.ms < 300, bigPerf.len + 'B in ' + bigPerf.ms.toFixed(1) + 'ms');

  // S7：TC-001 5000 文件扫描 + 树渲染 ≤ 2s
  const bigDir = tmpFs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-big-'));
  for (let i = 0; i < 5000; i++) tmpFs.writeFileSync(path.join(bigDir, 'f' + i + '.md'), '# f' + i + '\\n');
  try {
    const { addAllowedRoot: allowRoot } = require(path.join(root, 'dist/main/utils/path.js'));
    allowRoot(bigDir);
  } catch (e) {}
  const bigScan = await win.webContents.executeJavaScript(`(async () => {
    const t0 = performance.now();
    const files = await fileManager['scanDir'](${JSON.stringify(bigDir)}, ${JSON.stringify(bigDir)}, 0);
    fileManager.files = files;
    fileManager.renderFileTree();
    const ms = performance.now() - t0;
    return { ms, count: files.length, treeItems: document.querySelectorAll('#file-tree .file-item').length };
  })()`);
  check('TC-001：5000 文件扫描+树 ≤ 2s', bigScan.count === 5000 && bigScan.treeItems === 5000 && bigScan.ms < 2000, bigScan.count + ' files / ' + bigScan.treeItems + ' items in ' + bigScan.ms.toFixed(0) + 'ms');
  tmpFs.rmSync(bigDir, { recursive: true, force: true });

  // S7：TC-002 特殊文件名（Emoji/空格/中文/特殊字符/超长名）入树 + 可打开
  const spDir = tmpFs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-special-'));
  const specialNames = ['emoji😀.md', '空格 名称.md', '中文标题.md', 'a#b%c&d.md', 'very' + 'x'.repeat(120) + '.md'];
  specialNames.forEach((n) => tmpFs.writeFileSync(path.join(spDir, n), '# ' + n + '\n'));
  try {
    const { addAllowedRoot: allowRoot } = require(path.join(root, 'dist/main/utils/path.js'));
    allowRoot(spDir);
  } catch (e) {}
  const special = await win.webContents.executeJavaScript(`(async () => {
    const files = await fileManager['scanDir'](${JSON.stringify(spDir)}, ${JSON.stringify(spDir)}, 0);
    fileManager.files = files;
    fileManager.renderFileTree();
    const names = Array.from(document.querySelectorAll('#file-tree .file-item')).map((b) => b.textContent.trim());
    let opened = null;
    try { await fileManager.openFile(0); opened = document.getElementById('current-filename').textContent; } catch (e) { opened = 'ERR:' + e.message; }
    return { count: files.length, names, opened };
  })()`);
  check('TC-002：特殊文件名全部入树', special.count === 5 && specialNames.every((n) => special.names.includes(n)), special.names.join('|'));
  check('TC-002：特殊文件名可打开', !!special.opened && !String(special.opened).startsWith('ERR'), special.opened);
  tmpFs.rmSync(spDir, { recursive: true, force: true });

  // S7：TC-004 阅读位置保存 + 恢复
  const posDir = tmpFs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-pos-'));
  const posContent = Array.from({ length: 12 }, (_, i) => '## 章节 ' + (i + 1) + '\n\n内容段落 ' + (i + 1) + ' 的正文。\n\n').join('');
  tmpFs.writeFileSync(path.join(posDir, 'pos.md'), posContent);
  try {
    const { addAllowedRoot: allowRoot } = require(path.join(root, 'dist/main/utils/path.js'));
    allowRoot(posDir);
  } catch (e) {}
  const pos = await win.webContents.executeJavaScript(`(async () => {
    const files = await fileManager['scanDir'](${JSON.stringify(posDir)}, ${JSON.stringify(posDir)}, 0);
    fileManager.files = files;
    fileManager.rootPath = ${JSON.stringify(posDir)};
    await fileManager.openFile(0);
    const pane = document.getElementById('reader-source');
    const hs = Array.from(pane.querySelectorAll('#content-source h1, #content-source h2, #content-source h3'));
    if (hs.length < 6) return { error: 'headings=' + hs.length };
    hs[5].scrollIntoView({ block: 'start' });
    ui.savePosition(pane);
    const key = fileManager.currentFile.absPath || fileManager.currentFile.path;
    const saved = storage.getPosition(key);
    pane.scrollTop = 0;
    ui.restorePosition(fileManager.currentFile);
    return { saved, scrollTop: pane.scrollTop };
  })()`);
  check('TC-004：阅读位置保存', !!pos.saved && !!pos.saved.headingId, 'id=' + (pos.saved && pos.saved.headingId));
  check('TC-004：阅读位置恢复', !pos.error && pos.scrollTop > 0, 'scrollTop=' + pos.scrollTop);
  tmpFs.rmSync(posDir, { recursive: true, force: true });

  // S7：TC-011 渲染层加载 ≤ 1s
  const tStart = Date.now();
  await win.loadFile(path.join(root, 'dist/renderer/index.html'));
  const loadMs = Date.now() - tStart;
  check('TC-011：渲染层加载 ≤ 1s', loadMs < 1000, loadMs + 'ms');

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n冒烟结果: ${results.length - failed}/${results.length} 通过`);
  closeAllWatchers && closeAllWatchers();
  clearTimeout(killer);
  app.exit(failed ? 1 : 0);
});
