#!/usr/bin/env python3
"""通过 WebView 的 CDP 端口在真 Android 模拟器里做冒烟断言。

用法: smoke_cdp.py <cdp_port> <artifacts_dir>
"""
import json
import subprocess
import sys
import time
import urllib.request

import websocket  # websocket-client


def adb_screencap(path: str) -> None:
    p = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True)
    with open(path, "wb") as f:
        f.write(p.stdout)


def adb(*args: str) -> str:
    return subprocess.run(["adb", *args], capture_output=True, text=True).stdout


def get_ws_url(port: int) -> str:
    for _ in range(40):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=3) as r:
                pages = json.loads(r.read().decode())
            for p in pages:
                if p.get("type") == "page" and p.get("webSocketDebuggerUrl"):
                    return p["webSocketDebuggerUrl"]
        except Exception:
            pass
        time.sleep(1)
    raise SystemExit("FAIL: no CDP page found")


class CDP:
    def __init__(self, url: str):
        # WebView 的 CDP 会拒绝带 Origin 的 WebSocket 握手（403），去掉 Origin 头即可
        self.ws = websocket.create_connection(url, timeout=30, suppress_origin=True)
        self.seq = 0

    def call(self, method: str, **params):
        self.seq += 1
        my = self.seq
        self.ws.send(json.dumps({"id": my, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == my:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})

    def eval(self, expr: str):
        r = self.call("Runtime.evaluate", expression=expr, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in r:
            raise RuntimeError("JS exception: " + json.dumps(r["exceptionDetails"], ensure_ascii=False)[:600])
        return r.get("result", {}).get("value")


def main() -> int:
    port = int(sys.argv[1])
    out = sys.argv[2].rstrip("/")
    ws_url = get_ws_url(port)
    print("CDP:", ws_url)
    c = CDP(ws_url)

    # 1. 等 window.api（android-bridge.js）就绪
    for _ in range(20):
        if c.eval("typeof window.api === 'object' && !!window.api.fs && !!window.api.app"):
            break
        time.sleep(1)
    else:
        print("FAIL: window.api 未注入（android-bridge.js 没跑或 MdBridge 不存在）")
        return 1
    print("OK window.api injected")
    print("UA:", c.eval("navigator.userAgent"))

    # 1.5 布局：Android 15 edge-to-edge 下 WebView 要被子容器留出系统栏高度（viewport 比整屏矮）
    layout = c.eval(
        """(() => {
          return {innerH: window.innerHeight, innerW: window.innerWidth,
                  screenH: (window.screen && window.screen.height) || 0, dpr: window.devicePixelRatio};
        })()"""
    )
    print("layout:", json.dumps(layout))
    _sh = (layout or {}).get("screenH") or 915
    layout_ok = bool(layout) and layout.get("innerH", 9999) <= _sh - 40

    def resumed():
        out = adb("shell", "dumpsys", "activity", "activities")
        for line in out.splitlines():
            if "ResumedActivity" in line:
                return line.strip()
        return ""

    # 2. 真 SAF：点「打开文件夹」应弹出系统目录选择器（首次启动 DocumentsUI 可能要 3-4 秒）
    c.eval("document.getElementById('open-folder-btn').click()")
    shown = False
    for _ in range(24):
        if "documentsui" in resumed().lower():
            shown = True
            break
        time.sleep(0.5)
    print("SAF picker shown:", shown, "|", resumed()[:200])
    time.sleep(0.8)
    # 冷启动时桌面/系统会弹 ANR 弹窗盖住界面并吃返回键，先尝试关掉系统弹窗再截图
    adb("shell", "am", "broadcast", "-a", "android.intent.action.CLOSE_SYSTEM_DIALOGS")
    time.sleep(0.5)
    adb_screencap(f"{out}/02-saf-picker.png")
    # 回 App：按返回取消选择器；若系统弹窗吃掉了返回键，兜底 am start 把主 Activity 拉回前台（singleTask，不重建）
    for _ in range(6):
        if "mdreader" in resumed().lower():
            break
        adb("shell", "input", "keyevent", "4")
        time.sleep(1.0)
    if "mdreader" not in resumed().lower():
        adb("shell", "am", "start", "-n", "com.angete.mdreader/.MainActivity")
        time.sleep(2.0)
    app_back = "mdreader" in resumed().lower()
    print("back to app:", app_back, resumed()[:160])

    # 3. 走读目录/读文件/渲染链路（绕开系统选择器：直接把 pickFolder 结果指到已推进私有目录的测试书）
    book = "/data/user/0/com.angete.mdreader/files/books/test-book"
    c.eval(
        "window.api.fs.pickFolder = () => Promise.resolve({canceled:false, folderPath: %s})"
        % json.dumps(book)
    )
    c.eval("document.getElementById('open-folder-btn').click()")
    time.sleep(1.5)
    files = c.eval("fileManager.files.length")
    print("fileManager.files:", files)

    c.eval("document.querySelector('#file-tree .file-item').click()")
    time.sleep(1.5)

    info = c.eval(
        """(() => {
          const body = document.querySelector('#content-source .markdown-body');
          const imgs = Array.from(document.querySelectorAll('#content-source .markdown-body img'));
          return {
            hasBody: !!body,
            h1: body ? body.querySelectorAll('h1').length : 0,
            h2: body ? body.querySelectorAll('h2').length : 0,
            textLen: body ? body.innerText.length : 0,
            imgs: imgs.map(im => ({src: im.getAttribute('src'), complete: im.complete, nw: im.naturalWidth})),
          };
        })()"""
    )
    print("render info:", json.dumps(info, ensure_ascii=False))
    adb_screencap(f"{out}/03-rendered.png")

    # 3.5 目录/标题 id、手机端阅读样式按钮、目录跳转、搜索高亮与清除
    toc_info = c.eval(
        """(() => {
          const hs = Array.from(document.querySelectorAll('#content-source .markdown-body h1, #content-source .markdown-body h2, #content-source .markdown-body h3'));
          const ids = hs.map(h => h.id).filter(Boolean);
          const tocItems = document.querySelectorAll('#toc-list .toc-item').length;
          const rb = document.getElementById('reading-btn');
          const rbVisible = !!rb && getComputedStyle(rb.parentElement).display !== 'none';
          return {headings: hs.length, ids: ids.length, unique: new Set(ids).size, tocItems, rbVisible};
        })()"""
    )
    print("toc/layout info:", json.dumps(toc_info, ensure_ascii=False))
    c.eval("document.querySelectorAll('#toc-list .toc-item')[3].click()")
    time.sleep(0.8)
    jumped = bool(c.eval("document.getElementById('reader-source').scrollTop > 50"))
    c.eval("ui.handleSearch('测试数据')")
    time.sleep(0.3)
    hits = c.eval("document.querySelectorAll('mark.search-hit').length") or 0
    c.eval("ui.clearSearch()")
    hits_after = c.eval("document.querySelectorAll('mark.search-hit').length") or 0
    print("toc jump:", jumped, "search hits:", hits, "after clear:", hits_after)
    toc_ok = bool(toc_info) and toc_info.get("tocItems", 0) >= 10 and toc_info.get("unique") == toc_info.get("ids") and bool(toc_info.get("rbVisible"))
    jump_ok = jumped
    search_ok = hits >= 2 and hits_after == 0

    # 4. 朗读控制条 + 桥方法 + 事件回传
    tts_ui = c.eval(
        """(() => {
          const bar = document.getElementById('tts-bar');
          const btn = document.getElementById('tts-toggle');
          const sel = document.getElementById('tts-engine');
          const opts = sel ? Array.from(sel.options).map(o => ({v: o.value, t: o.textContent, d: o.disabled})) : [];
          return {bar: !!bar, btn: btn ? btn.textContent : null, engine: sel ? sel.value : null, opts};
        })()"""
    )
    print("tts ui:", json.dumps(tts_ui, ensure_ascii=False))
    adb_screencap(f"{out}/04-tts-bar.png")

    # 云希：CI 有 token 时走真实合成（等 done）；没配置时应回「未配置」error
    edge_available = bool(c.eval("window.MdBridge.ttsEdgeAvailable()"))
    print("edge available:", edge_available)
    c.eval(
        "window.__ttsLog = []; window.__ttsEvent = function(ev){ window.__ttsLog.push(ev); };"
        "window.MdBridge.ttsStart('edge', 1.0, JSON.stringify(['你好，这是云希朗读测试。']));"
    )
    edge_log = []
    for _ in range(40):
        time.sleep(1)
        edge_log = c.eval("window.__ttsLog") or []
        if any(e.get("type") in ("done", "error") for e in edge_log):
            break
    print("tts edge log:", json.dumps(edge_log, ensure_ascii=False))
    if edge_available:
        edge_ok = any(e.get("type") == "done" for e in edge_log)
    else:
        edge_ok = any(e.get("type") == "error" for e in edge_log)

    # 系统 TTS：桥能起播/报错即通（模拟器镜像不一定带中文语音引擎）
    c.eval(
        "window.__ttsLog = [];"
        "window.MdBridge.ttsStart('system', 1.0, JSON.stringify(['你好，这是系统朗读测试。']));"
    )
    syslog = []
    for _ in range(25):
        time.sleep(1)
        syslog = c.eval("window.__ttsLog") or []
        if any(e.get("type") in ("done", "error") for e in syslog):
            break
    print("tts system log:", json.dumps(syslog, ensure_ascii=False))
    try:
        c.eval("window.MdBridge.ttsStop()")
    except Exception:
        pass

    tts_ok = bool(tts_ui.get("bar")) and bool(tts_ui.get("btn"))
    sys_ok = any(e.get("type") in ("chunk", "done", "error") for e in syslog)
    print("tts checks:", tts_ok, edge_ok, sys_ok)

    # 4.6 朗读起点 = 当前屏幕位置（滚到页面中部后点「朗读」，首个 chunk 不应从 0 开始）
    scrolled = c.eval(
        """(() => {
          const p = document.getElementById('reader-source');
          if (!p) return -1;
          p.scrollTop = Math.floor((p.scrollHeight - p.clientHeight) * 0.55);
          return p.scrollTop;
        })()"""
    )
    time.sleep(0.6)
    c.eval("window.__ttsLog = []; window.__ttsEvent = function(ev){ window.__ttsLog.push(ev); };")
    c.eval("document.getElementById('tts-toggle').click()")
    time.sleep(1.5)
    start_log = c.eval("window.__ttsLog") or []
    dbg = c.eval("window.__ttsDebug || null")
    first_idx = next((e.get("index") for e in start_log if e.get("type") == "chunk"), None)
    print("scroll-start: scrollTop=", scrolled, "dbg=", json.dumps(dbg, ensure_ascii=False)[:200],
          "log=", json.dumps(start_log, ensure_ascii=False)[:120])
    c.eval("window.MdBridge.ttsStop()")
    time.sleep(0.5)
    scroll_start_ok = bool(dbg) and dbg.get("offset", 0) > 0

    # 5. 在线更新：侧栏按钮存在 + 能收发一次检查事件
    upd_btn = c.eval("!!document.getElementById('md-update-btn')")
    c.eval(
        "window.__updLog = []; window.__updateEvent = function(ev){ window.__updLog.push(ev); };"
        "window.MdBridge.checkUpdate();"
    )
    upd_log = []
    for _ in range(30):
        time.sleep(1)
        upd_log = c.eval("window.__updLog") or []
        if upd_log:
            break
    print("update check log:", json.dumps(upd_log, ensure_ascii=False)[:300])
    upd_ok = bool(upd_btn) and len(upd_log) >= 1 and upd_log[0].get("type") in ("available", "none")
    print("update checks:", bool(upd_btn), upd_ok)

    # 5.5 书库工具（M1）：面板可见 + 占用显示 + 检查更新接口结构
    lib_tools = c.eval(
        """(() => {
          const t = document.getElementById('library-tools');
          const u = document.getElementById('library-usage');
          const b = document.getElementById('check-updates-btn');
          return {visible: !!t && !t.classList.contains('hidden'), usage: u ? u.textContent : '', btn: !!b};
        })()"""
    )
    print("library tools:", json.dumps(lib_tools, ensure_ascii=False))
    chk = c.eval("JSON.parse(window.MdBridge.checkBookUpdates())")
    print("checkBookUpdates:", json.dumps(chk)[:200])
    lib_ok = bool(lib_tools) and bool(lib_tools.get("visible")) and ("书库" in (lib_tools.get("usage") or "")) and bool(lib_tools.get("btn"))
    check_iface_ok = isinstance(chk, dict) and isinstance(chk.get("books"), list)

    # 6. 重启恢复（A1.1/A1.2/A1.3）：清掉 localStorage 再 reload —— 状态必须来自原生 state.json
    c.eval("localStorage.clear()")
    c.call("Page.reload")
    time.sleep(3)
    restored, reopened = 0, False
    for _ in range(15):
        try:
            restored = c.eval("(typeof fileManager !== 'undefined' && fileManager.files.length) || 0") or 0
            reopened = bool(c.eval("!!document.querySelector('#content-source .markdown-body')"))
        except Exception:
            restored, reopened = 0, False
        if restored and reopened:
            break
        time.sleep(1)
    print("restore after reload: files=", restored, "opened=", reopened)
    time.sleep(1.0)
    rest_scroll = c.eval("(document.getElementById('reader-source') || {}).scrollTop || 0") or 0
    print("restore scrollTop:", rest_scroll)
    restore_ok = bool(restored) and reopened and rest_scroll > 100

    # 7. 编辑保存：进编辑 → 改内容 → 保存 → 重新渲染 + 落盘
    c.eval("ui.enterEdit()")
    ed_ok = bool(c.eval("!!document.getElementById('md-editor')"))
    c.eval("document.getElementById('md-editor').value += '\\n\\n编辑测试标记XYZ\\n'")
    c.eval("ui.saveEdit()")
    time.sleep(0.8)
    edit_rendered = bool(c.eval("(document.querySelector('#content-source .markdown-body')?.innerText || '').includes('编辑测试标记XYZ')"))
    edit_disk = bool(c.eval("window.api.fs.readFile(fileManager.currentFile.absPath).then(r => (r.content || '').includes('编辑测试标记XYZ'))"))
    print("edit: editor=", ed_ok, "rendered=", edit_rendered, "disk=", edit_disk)
    edit_ok = ed_ok and edit_rendered and edit_disk

    # 8. 备份 roundtrip（A1.7）：导出 zip → 位置改掉 → 从 zip 恢复 → 重载后回到备份时点
    bk = c.eval("window.api.books.makeBackupZip()") or {}
    print("backup zip:", json.dumps(bk)[:200])
    bk_ok = bool(bk.get("ok")) and int(bk.get("size") or 0) > 100
    c.eval("document.getElementById('reader-source').scrollTop = 0")
    time.sleep(0.8)
    c.eval("window.api.books.restoreBackupZip(%s)" % json.dumps(bk.get("path") or ""))
    c.call("Page.reload")
    time.sleep(3)
    bk_files, bk_scroll = 0, 0.0
    for _ in range(15):
        try:
            bk_files = c.eval("(typeof fileManager !== 'undefined' && fileManager.files.length) || 0") or 0
            bk_scroll = c.eval("(document.getElementById('reader-source') || {}).scrollTop || 0") or 0
        except Exception:
            bk_files, bk_scroll = 0, 0.0
        if bk_files and bk_scroll > 100:
            break
        time.sleep(1)
    print("backup restore: files=", bk_files, "scroll=", bk_scroll)
    backup_ok = bk_ok and bk_files >= 1 and bk_scroll > 100

    # 9. 书架管理（A1.4）：占用>0 → 删这本书 → 副本删掉/进度清掉/占用=0 → 重载不再自动恢复
    usage1 = c.eval("window.api.books.usage()") or {}
    c.eval("window.confirm = function () { return true; }")
    c.eval("fileManager.deleteBookOfFile(fileManager.files[0])")
    time.sleep(1.2)
    files_after_del = c.eval("fileManager.files.length") or 0
    usage2 = c.eval("window.api.books.usage()") or {}
    pos_left = c.eval("Object.keys(storage.get('positions', {}) || {}).filter(k => k.indexOf('test-book') >= 0).length") or 0
    prog_left = c.eval("Object.keys(storage.get('progress', {}) || {}).filter(k => k.indexOf('test-book') >= 0).length") or 0
    print("delete book: before=", usage1.get("totalBytes"), "files=", files_after_del, "after=", usage2.get("totalBytes"), "pos_left=", pos_left, "prog_left=", prog_left)
    c.call("Page.reload")
    time.sleep(3)
    gone = c.eval("(typeof fileManager !== 'undefined') ? fileManager.files.length : -1")
    print("after delete reload files:", gone)
    delete_ok = (
        int(usage1.get("totalBytes") or 0) > 0
        and files_after_del == 0
        and int(usage2.get("totalBytes") or 0) == 0
        and pos_left == 0
        and prog_left == 0
        and gone == 0
    )

    ok = (
        shown
        and layout_ok
        and isinstance(files, (int, float))
        and files >= 1
        and info.get("hasBody")
        and info.get("h1", 0) >= 1
        and info.get("textLen", 0) > 50
        and len(info.get("imgs", [])) >= 1
        and all(i.get("complete") and i.get("nw", 0) > 0 for i in info["imgs"])
        and tts_ok
        and edge_ok
        and sys_ok
        and scroll_start_ok
        and toc_ok
        and jump_ok
        and search_ok
        and upd_ok
        and lib_ok
        and check_iface_ok
        and restore_ok
        and edit_ok
        and backup_ok
        and delete_ok
    )
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
