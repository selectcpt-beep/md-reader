# MD Reader

> **自建演示项目，非商业客户订单 —— 展示本地 Markdown 阅读器的实现能力。**

本地 Markdown 阅读器 — 文件夹浏览 + 系统文件关联 + 多标签页

## 界面预览

| 主界面（文件树 + 预览） | 深色主题 |
|---|---|
| ![主界面](desktop-app/docs/screenshots/01-main-interface.png) | ![深色主题](desktop-app/docs/screenshots/02-theme-dark.png) |

| 护眼主题 | 命令面板（Cmd/Ctrl + K） |
|---|---|
| ![护眼主题](desktop-app/docs/screenshots/03-theme-sepia.png) | ![命令面板](desktop-app/docs/screenshots/04-command-palette.png) |

| 命令面板（搜索态） | 快捷键面板 |
|---|---|
| ![命令面板搜索](desktop-app/docs/screenshots/05-command-palette-search.png) | ![快捷键面板](desktop-app/docs/screenshots/06-shortcuts.png) |

## 功能特性

- **文件夹扫描** — 递归扫描目录，树形展示所有 .md / .txt 文件
- **系统文件关联** — 安装后双击 .md 文件直接打开
- **多标签页** — 支持拖拽排序、右键关闭、Ctrl+Tab 快捷切换
- **最近打开** — 智能排序，最近打开的文件自动置顶
- **右键菜单** — 复制路径、在文件夹中显示、从列表移除
- **四套主题** — 浅色 / 深色 / 护眼 / 跟随系统
- **大纲导航** — 自动提取标题生成目录，阅读进度同步高亮
- **本地资源解析** — 文件夹内的图片、链接自动解析为本地路径
- **大文件优化** — 200KB+ 文件分块渲染，不卡界面
- **快捷键支持** — `/` 搜索、`j/k` 滚动、`s` 侧边栏、`?` 快捷键列表

## 安装

### Windows

1. 前往 [Releases · v0.1.1](https://github.com/selectcpt-beep/md-reader/releases/tag/v0.1.1)
2. 下载安装版 [`MD.Reader.Setup.0.1.0.exe`](https://github.com/selectcpt-beep/md-reader/releases/download/v0.1.1/MD.Reader.Setup.0.1.0.exe)（NSIS 安装向导），或免安装便携版 [`MD.Reader.0.1.0.exe`](https://github.com/selectcpt-beep/md-reader/releases/download/v0.1.1/MD.Reader.0.1.0.exe)
3. 运行安装包，按向导完成安装；桌面出现 MD Reader 快捷方式，双击启动

### macOS

1. 下载 [`MD.Reader-0.1.0-universal.dmg`](https://github.com/selectcpt-beep/md-reader/releases/download/v0.1.1/MD.Reader-0.1.0-universal.dmg)（Apple Silicon + Intel 通用二进制）
2. 打开 DMG，拖入 Applications 文件夹
3. **未签名**：本项目未配置 Apple Developer 账号，DMG 未做代码签名与公证。首次打开会被 Gatekeeper 拦截，需要在「系统设置 → 隐私与安全性」中点「仍要打开」，或在访达中右键 → 打开。详见 [已知限制](#已知限制与限制说明)

> 版本号说明：Release tag 为 `v0.1.1`，安装包内 `package.json` 版本仍为 `0.1.0`，所以产物文件名里是 `0.1.0`。两者是同一个发布。

## 开发

```bash
# 安装依赖
cd desktop-app
npm install

# 开发模式（热重载）
npm run dev

# 运行测试
npm test

# 构建安装包
npm run build:win    # Windows
npm run build:mac    # macOS
```

## 技术栈

| 组件 | 技术 |
|------|------|
| 框架 | Electron 31 + TypeScript |
| Markdown | Marked + Highlight.js |
| 安全 | DOMPurify（XSS 防护） |
| 打包 | electron-builder |
| 测试 | Vitest + coverage |

**零远程依赖** — 所有资源本地加载，完全离线运行。

## 项目结构

```
desktop-app/
├── src/
│   ├── main/           # 主进程（窗口管理、IPC、文件系统）
│   ├── preload/        # 预加载脚本（安全桥接）
│   ├── renderer/       # 渲染进程（UI、Markdown 渲染、文件管理）
│   └── shared/         # 类型定义
├── resources/          # 图标、证书
├── tests/              # 单元测试
└── package.json
```

## 已知限制与限制说明

- **macOS 未签名**：未开通 Apple Developer Program，DMG 无代码签名与公证，Gatekeeper 会拦截首次启动。这不是待修复的小问题，是当前明确接受的限制。
- **Windows「打开方式」右键菜单**：文件关联已注册，双击 `.md` 可直接打开；但「打开方式」对话框列表中不显示 MD Reader（electron-builder 24.x 的已知行为，未写 `OpenWithProgids`）。需要时可手动执行：
  ```
  reg add "HKCU\Software\Classes\.md\OpenWithProgids" /v "Markdown File" /f
  ```
- **macOS Finder 双击**：v0.1.1 只从 `process.argv` 接收文件，未实现 `app.on('open-file')`，Finder 双击暂不可用。

更多验收状态与踩坑记录见 [`desktop-app/README.md`](desktop-app/README.md)。

## License

MIT
