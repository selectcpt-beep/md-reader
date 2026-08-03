# 更新日志

## 0.1.0（2026-08-02）

首个可交付版本：本地 Markdown 阅读器桌面应用。

### 新增
- **S1/S2 基础设施**：TypeScript 三进程工程（main/preload/renderer）、ESLint/Prettier/Vitest、GitHub Actions 三平台矩阵；Electron 主进程骨架（单实例锁、安全 webPreferences）；IPC 核心（`fs:pickFolder/readDir/readFile/watch/readAppAsset`、`app:*`、`config:*`）；路径白名单安全校验；配置持久化（userData JSON）+ 最近文件夹。
- **S3 前端接入**：`翻译阅读器制作_v2` 前端 9 个模块 + 样式 + 术语库接入；去网络层（无 CDN/远程探测）；vendor 本地化（marked@12 / dompurify@3 / js-yaml@4 / highlight.js@11）；严格 CSP；原生文件夹对话框 + 递归扫描 + IPC 读文件。
- **S4 体验补全**：md 相对图片按根目录解析为 `file://`；相对链接应用内打开；主题即时切换 + 持久化；命令面板 `Ctrl/Cmd+K`；历史/进度/位置恢复；`will-navigate` 全禁安全加固。
- **S5 Windows 集成**：electron-builder 配置修正（`--win nsis portable`、`mac.target` arch/target 修正、`files` 精简去 node_modules 冗余）；应用图标（`resources/icon.ico`）；系统文件关联打开链路（`requestOpenFile` 队列 + argv 首次启动 + `second-instance` + 渲染层 `openExternalFile`）；便携版零残留（`PORTABLE_EXECUTABLE_FILE` 检测 + `userData` 重定向到 exe 同级 `data/`）；NSIS 安装版 + 便携版产物。
- **S6 准备**：`resources/icon.icns`、`resources/entitlements.mac.plist`；mac 配置 schema 校验通过；发布链路（tag → CI 构建 → GitHub Release）。

### 验证
- Vitest 单测 45/45；ESLint 0 error；typecheck 三进程全绿。
- Electron 冒烟 22/22（preload 桥、IPC 白名单、渲染链路、主题、命令面板、文件夹扫描、外部文件打开）。
- TC-005/TC-014 实测：文件关联注册与卸载清理、便携版 `%APPDATA%` 零残留。

### 已知问题
见 `README.md`「已知问题 / 限制」。

### 待办（S6/S7 后续）
- macOS `.dmg` 真机构建、签名公证、TC-007 验收。
- TC-001/003/011 性能基准与 E2E；TC-013 XSS 专项单测；TC-017 占位符目录手工验收。
