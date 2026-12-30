# MD Reader 安卓版（WebView 薄壳）

复用 `desktop-app` 渲染层（`dist/renderer` → `app/src/main/assets`），原生层做三件事：
SAF 选目录（复制到应用私有目录 `files/books/`）、`window.api` 桥（`MdBridge`）、朗读（系统 TTS + 云希 Edge TTS）。

## 工具链在移动硬盘上（本机不占空间）

本机已删掉 `~/Library/Android/sdk`、`~/.gradle`、`~/.android`、`~/.hermes/tools/gradle-8.11.1`。
备份（含 SDK platform-35 / build-tools 35.0.1 / Gradle 8.11.1 / Gradle 缓存）：

```
/Volumes/Seagate Bac/md-reader-工具链/android-toolchain-macos-arm64-20261230.tar.gz
```

### 需要构建时：解压回来（约 1–2 分钟）

```bash
cd ~ && tar xzf '/Volumes/Seagate Bac/md-reader-工具链/android-toolchain-macos-arm64-20261230.tar.gz'
export JAVA_HOME=$(/usr/libexec/java_home -v 21)
export ANDROID_HOME=$HOME/Library/Android/sdk
export PATH="$JAVA_HOME/bin:$PATH"
~/.hermes/tools/gradle-8.11.1/bin/gradle -p '/Users/daiba/多模态测试/md-reader/android-app' assembleDebug
```

产物：`android-app/app/build/outputs/apk/debug/app-debug.apk`（约 1MB，debug 签名）。

构建完想再把本机腾空：删掉上面四个目录即可（或让我做）。

### 工具链组合（已验证）

- AGP 8.7.3 · Kotlin 2.0.21 · Gradle 8.11.1 · compileSdk 35 · minSdk 26 · JDK 21
- 不要把 SDK 散文件直接 rsync 到 exFAT 移动硬盘：小文件多，极慢且体积膨胀 3-5 倍（717M → 3.4G）。要挪就打成单个 tar.gz（本题 1.66G → 981M，42 秒）。

## 结构

- `app/src/main/java/com/angete/mdreader/MainActivity.kt`：WebView + SAF + MdBridge
- `app/src/main/java/com/angete/mdreader/TtsManager.kt`：朗读队列（系统 TTS / 云希 Edge TTS）、事件回传 JS
- `app/src/main/java/com/angete/mdreader/TtsService.kt`：朗读期间的前台服务（切后台不中断）
- `app/src/main/assets/`：`desktop-app/dist/renderer` 副本 + `js/android-bridge.js`（window.api shim）+ `js/tts.js`（朗读控制条）
- `assets/index.html` 比源多了两行：`<script src="js/android-bridge.js"></script>`（head）和 `<script src="js/tts.js"></script>`（body 末尾）
- `local.properties` 的 `sdk.dir` 指向 `~/Library/Android/sdk`（解压工具链后即有效）

## 朗读（TTS）

- 控制条：打开文件后出现在状态栏上方 —— `▶ 朗读 / ⏸ 暂停`、引擎选择（云希·在线 / 系统·离线）、语速 `− / ＋`（0.75 / 1.0 / 1.25 / 1.5 / 2.0×）。
- 从当前章节起读：按视口位置找到所在章节最近的 `h1-h4` 开始。
- 队列播放在原生 `TtsManager` 跑（不依赖 WebView 定时器），配合 `TtsService`（`foregroundServiceType=mediaPlayback`）切后台不中断。
- 云希 Edge TTS 走自建 Cloudflare Worker（read-aloud，源码 yy4382/read-aloud，`synthesis.ts` 的两处 10000ms 超时改为 60000）：
  - `local.properties`：`edge.tts.base=https://read-aloud.selectcpt.workers.dev`、`edge.tts.token=<token>`、`edge.tts.voice=zh-CN-YunxiNeural`（**不入库**）
  - CI 用环境变量 `EDGE_TTS_BASE` / `EDGE_TTS_TOKEN`（GitHub Secrets）注入；都没配则 App 里「云希·未配置」自动灰掉，只用系统 TTS。
  - token 存在 `~/.hermes/secrets/mdreader-edge-tts.txt`（wrangler secret `TOKEN`）。
- 系统 TTS 暂停 = 停掉当前段，继续时重读该段；云希暂停 = MediaPlayer pause，继续从断点播。

## 云端模拟器 CI

`.github/workflows/android.yml`：push 触到 `android-app/**` 或 `.github/scripts/**` 自动跑 —— 构建 APK → ubuntu runner 上起 Android 15 模拟器（KVM）→ 装 APK → CDP 断言（window.api 注入 / SAF 选择器弹出 / 文件树 / 渲染 / 图片 / 朗读条与桥）→ 截图与 logcat 上传 artifacts。需要手动跑：`gh workflow run android.yml --ref <branch>`。

## 正式签名（0.2.0 起）

- keystore：`~/.hermes/secrets/mdreader-release.keystore`（PKCS12，30 年；密码同目录 `mdreader-release.pw`；指纹 `2cdc...69b` 见 `.github/workflows/android.yml` 的 Verify APK signature 步）。**本机 + 移动硬盘 `md-reader-工具链/signing/` 各存一份，丢了就再也发不出能覆盖安装的新版**。
- CI：GitHub Secrets `KEYSTORE_B64` / `KEYSTORE_PASSWORD` / `KEYSTORE_ALIAS` / `KEYSTORE_KEY_PASSWORD`；构建后 `apksigner` 校验指纹不符即失败。
- 本机构建：`app/local.properties` 里 `ks.path / ks.storePassword / ks.keyAlias / ks.keyPassword`（已 gitignore）。
- 一次性切换：0.1.x 是 debug 签名 → 不能原地升 0.2.0。路径：旧版「导出备份」→ 卸载 → 装 0.2.0 → 「导入备份」。

## 书库与备份（0.2.0 起）

- 状态存储：`files/state.json`（原生，`MdBridge.stateGetAll/stateSetAll`），替换 WebView localStorage；旧数据首次启动自动迁移。
- 书架工具（侧栏）：占用空间、检查原文件夹更新（比 mtime/size，`book_snapshots.json`）、导出/导入备份 zip（书副本 + 状态）。
- 单本删除：文件长按 →「删除这本书（含副本）」（`MdBridge.deleteBook`，清副本 + 进度/位置/历史）。

## 在线更新（免重装）

- CI 每次 `android-app` 分支推送、冒烟通过后，把 APK 覆盖上传到 GitHub Release `android-latest` 的资产 `mdreader.apk`（预发布）：`https://github.com/selectcpt-beep/md-reader/releases/download/android-latest/mdreader.apk`
- App 内：启动后自动检查 + 侧栏「检查更新」按钮。逻辑：`HEAD` 该 URL 拿 `Last-Modified`，比本机安装时间新 → 「更新到新版」；点击后原生下载到 `cacheDir/update.apk` → FileProvider 拉起系统安装器覆盖安装（首次需允许「安装未知应用」），数据保留。
- 签名固定：`build.gradle.kts` 读 `local.properties` 的 `ks.path/ks.storePassword/ks.keyAlias/ks.keyPassword` 或 CI 环境变量 `KEYSTORE_PATH/KEYSTORE_PASSWORD/KEYSTORE_ALIAS/KEYSTORE_KEY_PASSWORD`（CI 从 GitHub Secret `KEYSTORE_B64`（debug.keystore 的 base64）解出）。debug/release 都用这把 key → 与最初手动装到手机的包同签名，能直接覆盖安装。
- GitHub Secrets：`EDGE_TTS_BASE`、`EDGE_TTS_TOKEN`、`KEYSTORE_B64`。（公开 Release 的 APK 里带 edge token，等于公开；介意的话把 token 从 CI 构建里去掉，代价是更新后的包云希要重新配置。）

## 存储与卸载（避免占手机空间）

- 应用**只写自己的私有目录** `/data/user/0/com.angete.mdreader/`（`files/books/<书名>/` 书副本、`files/recent-folders.json`、`cache/edge_tts.mp3`）与 WebView 自带的 `app_webview/`；不申请外部存储权限，不往相册/下载目录写东西 → **卸载即随系统一并清空，无残留**。
- 重复选同名文件夹：直接替换旧副本（不再产生 `name-时间戳` 多份）。
- 最近列表上限 10，`setRecentFolder` 时把不在列表里的书副本清掉（`pruneBooks`）。
- 侧栏「清空」按钮：同时调用 `MdBridge.clearBooks()` 删掉所有导入副本，释放空间。
- CI（`.github/scripts/android-smoke.sh` 末尾）卸载验收：`adb uninstall` 后断言包不存在、`/data/user/0/<pkg>` 已消失、`/data/media/0/Android/data/<pkg>` 不存在。

## 修改渲染层的流程

1. 改 `desktop-app/src/renderer/...`（若改了 ts，需 `npm ci` 后 `npm run build:renderer`，或手工同步 dist）
2. 把 `desktop-app/dist/renderer/` 拷回 `android-app/app/src/main/assets/`，别忘了再补 `android-bridge.js` 引用和文件
3. 重新 `assembleDebug`
