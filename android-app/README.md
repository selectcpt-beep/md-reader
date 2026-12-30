# MD Reader 安卓版（WebView 薄壳）

复用 `desktop-app` 渲染层（`dist/renderer` → `app/src/main/assets`），原生层做三件事：
SAF 选目录（复制到应用私有目录 `files/books/`）、`window.api` 桥（`MdBridge`）、后续 TTS。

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
- `app/src/main/assets/`：`desktop-app/dist/renderer` 副本 + `js/android-bridge.js`（window.api shim）
- `assets/index.html` 比源多了 `<script src="js/android-bridge.js"></script>` 一行
- `local.properties` 的 `sdk.dir` 指向 `~/Library/Android/sdk`（解压工具链后即有效）

## 修改渲染层的流程

1. 改 `desktop-app/src/renderer/...`（若改了 ts，需 `npm ci` 后 `npm run build:renderer`，或手工同步 dist）
2. 把 `desktop-app/dist/renderer/` 拷回 `android-app/app/src/main/assets/`，别忘了再补 `android-bridge.js` 引用和文件
3. 重新 `assembleDebug`
