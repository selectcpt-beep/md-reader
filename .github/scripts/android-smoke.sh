#!/usr/bin/env bash
# 云模拟器冒烟：装 APK → 启动 → WebView CDP 断言（桥接 / 文件树 / 渲染 / 图片）→ 截图 + logcat 检查
set -uo pipefail

OUT=artifacts
mkdir -p "$OUT"
APK=android-app/app/build/outputs/apk/debug/app-debug.apk
PKG=com.angete.mdreader
ACT=$PKG/.MainActivity

echo "=== adb devices ==="
adb devices
# 模拟器冷启动时系统桌面常 ANR，弹窗会盖住操作/截图 —— 直接隐藏系统错误弹窗
adb shell settings put global hide_error_dialogs 1 || true

echo "=== install ==="
adb install -r "$APK" || exit 1
adb shell pm clear "$PKG" || true

echo "=== push test book into app private storage ==="
adb push .github/test-book /data/local/tmp/test-book
adb shell "run-as $PKG mkdir -p files/books"
adb shell "run-as $PKG cp -r /data/local/tmp/test-book files/books/test-book"
adb shell "run-as $PKG ls -la files/books/test-book"

echo "=== launch ==="
adb shell am start -W -n "$ACT"
sleep 5
adb exec-out screencap -p > "$OUT/01-launch.png"

echo "=== find webview devtools socket ==="
SOCK=$(adb shell cat /proc/net/unix | grep -o 'webview_devtools_remote_[0-9]*' | head -1 | tr -d '\r')
echo "socket: $SOCK"
if [ -z "$SOCK" ]; then
  echo "FAIL: no webview devtools socket (WebView 没起来？)"
  adb logcat -d > "$OUT/logcat.txt"
  exit 1
fi
adb forward tcp:9223 "localabstract:$SOCK"

python3 -c "import websocket" 2>/dev/null || python3 -m pip install -q --break-system-packages websocket-client
python3 .github/scripts/smoke_cdp.py 9223 "$OUT"
RC=$?
echo "smoke_cdp exit: $RC"

echo "=== logcat crash check ==="
adb logcat -d > "$OUT/logcat.txt"
if grep -E 'FATAL EXCEPTION|E AndroidRuntime' "$OUT/logcat.txt" | head -20; then
  echo "FAIL: crash found in logcat"
  exit 1
fi
echo "no crash in logcat"

echo "=== uninstall cleanliness ==="
adb shell "run-as $PKG du -sk files 2>/dev/null" || true
adb shell "run-as $PKG ls files/books 2>/dev/null" || true
adb uninstall "$PKG" || true
if adb shell pm list packages | tr -d '\r' | grep -qx "package:$PKG"; then
  echo "FAIL: package still installed after uninstall"
  exit 1
fi
echo "OK: package uninstalled"
adb root >/dev/null 2>&1 || true
sleep 2
if adb shell "test -e /data/user/0/$PKG && echo exists" 2>/dev/null | tr -d '\r' | grep -qx exists; then
  echo "FAIL: app private data dir still exists"
  exit 1
fi
echo "OK: app private data dir gone"
if adb shell "test -e /data/media/0/Android/data/$PKG && echo exists" 2>/dev/null | tr -d '\r' | grep -qx exists; then
  echo "FAIL: external app dir still exists"
  exit 1
fi
echo "OK: no external leftovers"

exit $RC
