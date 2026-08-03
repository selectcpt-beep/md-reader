# MD Reader

本地 Markdown 阅读器 — 文件夹浏览 + 系统文件关联 + 多标签页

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

1. 下载 [最新 Release](https://github.com/selectcpt-beep/md-reader/releases) 中的 `MD Reader Setup x.x.x.exe`
2. 运行安装包，按向导完成安装
3. 桌面出现 MD Reader 快捷方式，双击启动

### macOS

1. 下载 `MD Reader-x.x.x-universal.dmg`
2. 打开 DMG，拖入 Applications 文件夹
3. 首次打开需在「系统偏好设置 → 安全性」中允许运行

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

## License

MIT
