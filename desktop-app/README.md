# MD Reader

> **自建演示项目，非商业客户订单 —— 展示本地 Markdown 阅读器的实现能力。**

本地 Markdown 阅读器桌面应用（Electron），复用 `翻译阅读器制作_v2` 前端，完全离线运行。

## 界面预览

| 主界面（文件树 + 预览） | 深色主题 |
|---|---|
| ![主界面](docs/screenshots/01-main-interface.png) | ![深色主题](docs/screenshots/02-theme-dark.png) |

| 护眼主题 | 命令面板（Cmd/Ctrl + K） |
|---|---|
| ![护眼主题](docs/screenshots/03-theme-sepia.png) | ![命令面板](docs/screenshots/04-command-palette.png) |

| 命令面板（搜索态） | 快捷键面板 |
|---|---|
| ![命令面板搜索](docs/screenshots/05-command-palette-search.png) | ![快捷键面板](docs/screenshots/06-shortcuts.png) |

截图由 `desktop-app/capture-screenshots.cjs` 在真实 Electron 渲染进程中生成（`npx electron capture-screenshots.cjs docs/screenshots`），非手工拼图。

## 功能

- 打开文件夹 → 递归扫描 → 左侧文件树 → 点击预览（支持 .md / .markdown / .txt）
- 打开单个文件（或通过系统文件关联双击 / 右键打开）
- Markdown 渲染：GFM、代码高亮、TOC、术语库、技能解析
- md 内相对图片按文件所在目录解析（限制在当前根目录内）
- 主题（浅色/深色/护眼/跟随系统）即时生效并持久化
- 命令面板 `Ctrl+K` / `Cmd+K`：文件跳转 + 命令
- 历史、阅读进度、阅读位置恢复
- Windows 文件关联：`.md/.markdown/.txt` → `MD Reader.exe "%1"`

## 技术栈

- Electron 31 + TypeScript（三进程：main / preload / renderer，`tsc` 直出）
- 渲染层沿用 v2 原版 `.js`（`allowJs`），新增/改动用 `.ts`
- 严格 CSP（`script-src 'self'` 无 unsafe-eval）、`contextIsolation` + `sandbox` + 无 `nodeIntegration`
- 全部 vendor 本地化，`connect-src 'none'`：完全离线，无 CDN、无远程探测
- 路径安全：主进程白名单根目录校验，防路径穿越
- 测试：Vitest（单测 45 例）+ `smoke.cjs`（Electron 冒烟 22 项）+ GitHub Actions 三平台矩阵

## 目录结构

```
desktop-app/
├── src/main/       主进程：窗口、单实例、IPC、路径白名单、配置持久化
├── src/preload/    contextBridge 白名单桥（window.api）
├── src/shared/     主/渲染共享类型
├── src/renderer/   index.html + css + data + js（v2 模块 + 本地 TS）+ vendor
├── resources/      打包图标与 mac 授权
├── scripts/        copy-renderer.mjs（静态资源同步到 dist）
├── tests/          Vitest 单测
└── smoke.cjs       Electron 冒烟脚本
```

## 开发

```bash
npm ci
npm run dev        # 渲染进程热更新；主进程改动需重启
npm run typecheck  # 三进程 tsc --noEmit
npm run lint       # ESLint（prettier 配合）
npm test           # Vitest 单测（45 例）
npx electron smoke.cjs   # 先 npm run build 出 dist 后跑冒烟（22 项）
```

## 构建

```bash
npm run build            # 见 package.json 分步（build:main/build:preload/build:renderer）
npm run build:win        # NSIS 安装版 + 便携版（dist/）
npm run build:mac        # 需 macOS；CI macos-latest 上执行
```

产物：`dist/MD Reader Setup <ver>.exe`（NSIS 安装版）、`dist/MD Reader <ver>.exe`（便携版）、`dist/*.dmg`（macOS，CI）。

## 发布

打 tag（如 `v0.1.0`）推送 → GitHub Actions 自动构建 Windows/macOS 产物并发布到 Release。

## 验收状态

| TC | 验收项 | 状态 |
|----|--------|------|
| TC-001 | 5000 文件树 < 2s | ✅ 实测 5000 文件/5000 树项 590ms |
| TC-002 | 特殊文件名（Emoji/长路径） | ✅ 实测 Emoji/空格/中文/`a#b%c&d`/120+字符名全部入树且可打开 |
| TC-003 | 500KB 渲染 < 300ms | ✅ 实测 760KB 127ms |
| TC-004 | 阅读位置恢复 | ✅ 实测保存 heading + 恢复 scrollTop |
| TC-005 | Windows 双击 .md 打开 | ✅ 实测：注册表 `.md`→`Markdown File`→`MD Reader.exe "%1"` + argv 链路 |
| TC-006 | 右键「打开方式」 | 🟡 关联已注册（OpenWithProgids），右键点选未真机验 |
| TC-007 | macOS 双击 .md | ⬜ S6 CI 后验 |
| TC-008 | 主题即时生效 + 持久化 | ✅ 冒烟验证 |
| TC-009 | Ctrl/Cmd+K 命令面板 | ✅ 冒烟验证 |
| TC-010 | 离线全功能 | ✅ 架构保证（vendor 本地 + connect-src 'none'） |
| TC-011 | 启动 < 1s | ✅ 实测渲染层加载 151ms |
| TC-012 | 路径穿越拦截 | ✅ 单测 + 冒烟 `PATH_TRAVERSAL_BLOCKED` |
| TC-013 | DOMPurify 防 XSS | ✅ 冒烟注入 script/iframe/onerror 全被剥离 |
| TC-014 | 便携版零残留 | ✅ 实测：数据落 exe 同级 `data/`，`%APPDATA%` 无新增 |
| TC-015 | 安装包 < 120MB | ✅ 实测 75.1MB |
| TC-016 | contextIsolation/nodeIntegration=false | ✅ 配置 + 冒烟实证 |
| TC-017 | OneDrive 占位符目录 | ⬜ 未测（手工） |

## 已知问题 / 限制

- 文件树与图片走 `file://` 直载（图片重写强制限制在当前根内）；未走 IPC base64。
- md 相对链接仅命中当前已加载文件列表时在应用内打开，否则保持原样。
- 大目录（数万文件）递归扫描为一次性读取，未做虚拟滚动；TC-001 待实测。
- 5xx/网络相关：无（完全本地）。
- macOS 签名公证需配置 CI secrets（CSC_LINK 等），见详细设计 §14。
