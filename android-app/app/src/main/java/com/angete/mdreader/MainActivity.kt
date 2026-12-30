package com.angete.mdreader

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.documentfile.provider.DocumentFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * MD Reader 安卓薄壳：WebView 复用共享前端（assets/ 下的 renderer 构建产物）。
 * 原生层只做三件事：SAF 选目录并复制到应用私有目录、暴露 window.api 的桥、后续 TTS 接入。
 */
class MainActivity : Activity() {

    companion object {
        private const val REQ_PICK_FOLDER = 1001
        private const val REQ_FILE_CHOOSER = 1002
        private const val REQ_EXPORT_BACKUP = 1003
        private const val REQ_IMPORT_BACKUP = 1004
        private const val MAX_RECENT = 10
        private const val RECENT_FILE = "recent-folders.json"
        private const val UPDATE_URL =
            "https://github.com/selectcpt-beep/md-reader/releases/download/android-latest/mdreader.apk"
    }

    private lateinit var webView: WebView
    private var pendingFileChooser: ValueCallback<Array<Uri>>? = null
    private val stateLock = Any()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        // WebView 自身不吃 padding（内容仍铺满整个 view），所以套一层 FrameLayout，
        // 把系统栏/输入法留白加到容器上
        val root = FrameLayout(this)
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(root)

        WebView.setWebContentsDebuggingEnabled(true)

        TtsManager.init(applicationContext)
        TtsManager.emit = { js ->
            runOnUiThread { webView.evaluateJavascript(js, null) }
        }
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 2001)
            } catch (_: Exception) {
            }
        }

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = true
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = true
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        webView.addJavascriptInterface(Bridge(), "MdBridge")

        // Android 15（targetSdk 35）强制 edge-to-edge：不加内边距的话页面顶部会钻到系统状态栏底下
        // （菜单按钮点不到），底部被手势导航条盖住。这里按系统栏 + 输入法 insets 给 WebView 留白。
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.ime()
                )
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                Log.i("MdInsets", "insets l=${bars.left} t=${bars.top} r=${bars.right} b=${bars.bottom}")
                insets
            }
            try {
                window.insetsController?.setSystemBarsAppearance(
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                )
            } catch (_: Exception) {
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                v: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                pendingFileChooser?.onReceiveValue(null)
                pendingFileChooser = callback
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                return try {
                    startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_FILE_CHOOSER)
                    true
                } catch (e: Exception) {
                    pendingFileChooser = null
                    callback?.onReceiveValue(null)
                    false
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                if (url.startsWith("file:")) return false
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    } catch (_: Exception) {
                    }
                    return true
                }
                return true
            }
        }

        webView.loadUrl("file:///android_asset/index.html")
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            REQ_PICK_FOLDER -> {
                val treeUri = if (resultCode == RESULT_OK) data?.data else null
                if (treeUri == null) {
                    deliverPickFolder(JSONObject().put("canceled", true))
                } else {
                    // 长期授权：编辑保存时写回原文件夹
                    try {
                        contentResolver.takePersistableUriPermission(
                            treeUri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        )
                    } catch (_: Exception) {
                        try {
                            contentResolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        } catch (_: Exception) {
                        }
                    }
                    // 复制整棵目录树可能较慢，放后台线程，完成后再回到 UI 线程回调 JS
                    Thread {
                        val res = copyTreeToLocal(treeUri)
                        if (!res.optBoolean("canceled", true)) {
                            saveBookUri(res.optString("folderPath"), treeUri)
                        }
                        runOnUiThread { deliverPickFolder(res) }
                    }.start()
                }
            }
            REQ_FILE_CHOOSER -> {
                val cb = pendingFileChooser
                pendingFileChooser = null
                if (resultCode != RESULT_OK || data == null) {
                    cb?.onReceiveValue(null)
                    return
                }
                val uris: Array<Uri>? = when {
                    data.clipData != null -> {
                        val n = data.clipData!!.itemCount
                        Array(n) { data.clipData!!.getItemAt(it).uri }
                    }
                    data.data != null -> arrayOf(data.data!!)
                    else -> null
                }
                cb?.onReceiveValue(uris)
            }
            REQ_EXPORT_BACKUP -> {
                val uri = if (resultCode == RESULT_OK) data?.data else null
                if (uri == null) {
                    emitBackup("error") { it.put("message", "已取消") }
                } else {
                    Thread {
                        try {
                            val zip = File(cacheDir, "backup.zip")
                            contentResolver.openOutputStream(uri)?.use { os ->
                                FileInputStream(zip).use { it.copyTo(os) }
                            }
                            emitBackup("exported") { it.put("size", zip.length()) }
                        } catch (e: Exception) {
                            emitBackup("error") { it.put("message", e.message ?: "导出失败") }
                        }
                    }.start()
                }
            }
            REQ_IMPORT_BACKUP -> {
                val uri = if (resultCode == RESULT_OK) data?.data else null
                if (uri == null) {
                    emitBackup("error") { it.put("message", "已取消") }
                } else {
                    Thread {
                        try {
                            val zip = File(cacheDir, "import.zip")
                            contentResolver.openInputStream(uri)?.use { input ->
                                FileOutputStream(zip).use { input.copyTo(it) }
                            }
                            val res = restoreBackupZipInternal(zip)
                            if (res.optBoolean("ok")) {
                                emitBackup("imported") { it.put("files", res.optInt("files")) }
                            } else {
                                emitBackup("error") { it.put("message", res.optString("error", "导入失败")) }
                            }
                        } catch (e: Exception) {
                            emitBackup("error") { it.put("message", e.message ?: "导入失败") }
                        }
                    }.start()
                }
            }
        }
    }

    private fun deliverPickFolder(result: JSONObject) {
        val js = "window.__nativePickFolder && window.__nativePickFolder($result)"
        webView.evaluateJavascript(js, null)
    }

    private fun emitBackup(type: String, extra: (JSONObject) -> Unit = {}) {
        val o = JSONObject().put("type", type)
        extra(o)
        val js = "window.__backupEvent && window.__backupEvent($o)"
        runOnUiThread {
            try {
                webView.evaluateJavascript(js, null)
            } catch (_: Exception) {
            }
        }
    }

    // ---------- 原生状态存储 / 书架快照 / 备份 ----------

    private fun snapshotFile(): File = File(filesDir, "book_snapshots.json")

    private fun loadSnapshots(): JSONObject = try {
        val f = snapshotFile()
        if (f.exists()) JSONObject(f.readText(Charsets.UTF_8)) else JSONObject()
    } catch (_: Exception) {
        JSONObject()
    }

    private fun saveSnapshot(bookDir: String, snap: JSONObject) {
        try {
            if (bookDir.isEmpty()) return
            val o = loadSnapshots()
            o.put(bookDir, snap)
            snapshotFile().writeText(o.toString(), Charsets.UTF_8)
        } catch (_: Exception) {
        }
    }

    private fun dirStats(d: File): Pair<Long, Int> {
        var bytes = 0L
        var files = 0
        try {
            d.walkTopDown().forEach { f ->
                if (f.isFile) {
                    bytes += f.length()
                    files++
                }
            }
        } catch (_: Exception) {
        }
        return Pair(bytes, files)
    }

    private fun copyDir(src: File, dst: File) {
        if (!src.exists()) return
        if (src.isDirectory) {
            dst.mkdirs()
            src.listFiles()?.forEach { copyDir(it, File(dst, it.name)) }
        } else {
            try {
                dst.parentFile?.mkdirs()
                src.inputStream().use { i -> dst.outputStream().use { o -> i.copyTo(o) } }
            } catch (_: Exception) {
            }
        }
    }

    private fun walkDoc(doc: DocumentFile, rel: String, seen: MutableSet<String>, snap: JSONObject, changed: JSONArray, added: JSONArray) {
        val children = try {
            doc.listFiles()
        } catch (_: Exception) {
            return
        }
        for (child in children) {
            val name = child.name ?: continue
            if (name.startsWith(".")) continue
            val safe = sanitizeName(name)
            val childRel = if (rel.isEmpty()) safe else "$rel/$safe"
            if (child.isDirectory) {
                walkDoc(child, childRel, seen, snap, changed, added)
            } else if (child.isFile) {
                seen.add(childRel)
                val s = snap.optJSONArray(childRel)
                if (s == null) added.put(childRel)
                else if (s.optLong(0) != child.length() || s.optLong(1) != child.lastModified()) changed.put(childRel)
            }
        }
    }

    private fun compareTree(bookDir: String, uriStr: String, snap: JSONObject): JSONObject {
        val changed = JSONArray()
        val added = JSONArray()
        val removed = JSONArray()
        var err = ""
        try {
            val root = DocumentFile.fromTreeUri(this, Uri.parse(uriStr))
            if (root == null) {
                err = "授权失效，请重新选择文件夹"
            } else {
                val seen = HashSet<String>()
                walkDoc(root, "", seen, snap, changed, added)
                val it = snap.keys()
                while (it.hasNext()) {
                    val k = it.next()
                    if (!seen.contains(k)) removed.put(k)
                }
            }
        } catch (e: Exception) {
            err = e.message ?: "检查失败"
        }
        val has = changed.length() + added.length() + removed.length() > 0
        val o = JSONObject()
            .put("dir", bookDir)
            .put("name", File(bookDir).name)
            .put("changed", changed)
            .put("added", added)
            .put("removed", removed)
            .put("hasUpdate", has)
        if (err.isNotEmpty()) o.put("error", err)
        return o
    }

    private fun makeBackupZipInternal(): JSONObject {
        return try {
            val out = File(cacheDir, "backup.zip")
            if (out.exists()) out.delete()
            ZipOutputStream(FileOutputStream(out)).use { zos ->
                listOf("state.json", "book_uris.json", "book_snapshots.json", RECENT_FILE).forEach { name ->
                    val f = File(filesDir, name)
                    if (f.exists()) {
                        zos.putNextEntry(ZipEntry(name))
                        FileInputStream(f).use { it.copyTo(zos) }
                        zos.closeEntry()
                    }
                }
                val booksDir = File(filesDir, "books")
                if (booksDir.isDirectory) {
                    booksDir.walkTopDown().forEach { f ->
                        if (f.isFile) {
                            val rel = "books/" + f.relativeTo(booksDir).path.replace(File.separatorChar, '/')
                            zos.putNextEntry(ZipEntry(rel))
                            FileInputStream(f).use { it.copyTo(zos) }
                            zos.closeEntry()
                        }
                    }
                }
            }
            JSONObject().put("ok", true).put("path", out.absolutePath).put("size", out.length())
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "打包失败")
        }
    }

    private fun restoreBackupZipInternal(zip: File): JSONObject {
        // 先解到临时目录校验，再整体替换 —— 失败不破坏现有数据
        val tmpDir = File(filesDir, "restore_tmp")
        return try {
            if (!zip.exists()) return JSONObject().put("ok", false).put("error", "备份文件不存在")
            if (tmpDir.exists()) tmpDir.deleteRecursively()
            tmpDir.mkdirs()
            var count = 0
            ZipInputStream(FileInputStream(zip)).use { zis ->
                while (true) {
                    val e = zis.nextEntry ?: break
                    val name = e.name
                    if (name.contains("..")) {
                        zis.closeEntry()
                        continue
                    }
                    val f = File(tmpDir, name)
                    if (e.isDirectory) {
                        f.mkdirs()
                    } else {
                        f.parentFile?.mkdirs()
                        FileOutputStream(f).use { zis.copyTo(it) }
                        count++
                    }
                    zis.closeEntry()
                }
            }
            if (!File(tmpDir, "state.json").exists()) {
                tmpDir.deleteRecursively()
                return JSONObject().put("ok", false).put("error", "不是有效的备份文件")
            }
            val booksDir = File(filesDir, "books")
            if (booksDir.exists()) booksDir.deleteRecursively()
            val tmpBooks = File(tmpDir, "books")
            if (tmpBooks.exists()) {
                if (!tmpBooks.renameTo(booksDir)) copyDir(tmpBooks, booksDir)
            } else {
                booksDir.mkdirs()
            }
            listOf("state.json", "book_uris.json", "book_snapshots.json", RECENT_FILE).forEach { name ->
                val src = File(tmpDir, name)
                if (src.exists()) {
                    try {
                        src.copyTo(File(filesDir, name), overwrite = true)
                    } catch (_: Exception) {
                    }
                }
            }
            tmpDir.deleteRecursively()
            JSONObject().put("ok", true).put("files", count)
        } catch (e: Exception) {
            try {
                tmpDir.deleteRecursively()
            } catch (_: Exception) {
            }
            JSONObject().put("ok", false).put("error", e.message ?: "恢复失败")
        }
    }

    // ---------- 在线更新（GitHub Release android-latest/mdreader.apk） ----------

    private fun emitUpdate(type: String, extra: (JSONObject) -> Unit = {}) {
        val o = JSONObject().put("type", type)
        try {
            extra(o)
        } catch (_: Exception) {
        }
        val js = "window.__updateEvent && window.__updateEvent($o)"
        runOnUiThread { webView.evaluateJavascript(js, null) }
    }

    private fun parseHttpTime(s: String?): Long {
        if (s.isNullOrEmpty()) return 0L
        return try {
            val f = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US)
            f.timeZone = TimeZone.getTimeZone("GMT")
            f.parse(s)?.time ?: 0L
        } catch (_: Exception) {
            0L
        }
    }

    /** 打开连接并手动跟随 301/302/303/307/308（HEAD 在某些实现里不自动跟） */
    private fun openConn(urlStr: String, method: String): HttpURLConnection {
        var target = URL(urlStr)
        var hops = 0
        while (true) {
            val c = target.openConnection() as HttpURLConnection
            c.requestMethod = method
            c.instanceFollowRedirects = false
            c.connectTimeout = 15000
            c.readTimeout = 30000
            c.setRequestProperty("User-Agent", "MDReader-Android")
            val code = c.responseCode
            if ((code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && hops < 5) {
                val loc = c.getHeaderField("Location")
                c.disconnect()
                if (loc.isNullOrEmpty()) throw RuntimeException("HTTP $code 无 Location")
                target = URL(loc)
                hops++
                continue
            }
            return c
        }
    }

    private fun errText(e: Exception, fallback: String): String {
        return when (e) {
            is java.net.UnknownHostException -> "网络不通，无法连接服务器"
            is java.net.SocketTimeoutException -> "连接超时，请检查网络"
            is javax.net.ssl.SSLException -> "安全连接失败"
            is java.net.ConnectException -> "连接被拒绝"
            else -> {
                val m = e.message ?: ""
                if (m.isNotEmpty() && m.any { it.code > 127 }) m else fallback
            }
        }
    }

    private fun checkUpdateAsync() {
        Thread {
            var debug = ""
            try {
                val conn = openConn(UPDATE_URL, "HEAD")
                val code = conn.responseCode
                val lm = conn.getHeaderField("Last-Modified")
                val size = conn.contentLengthLong
                conn.disconnect()
                val remoteTime = parseHttpTime(lm)
                val installedTime = try {
                    packageManager.getPackageInfo(packageName, 0).lastUpdateTime
                } catch (_: Exception) {
                    0L
                }
                debug = "code=$code size=$size lm=$lm remote=$remoteTime inst=$installedTime"
                Log.i("MdUpdate", debug)
                if (code == 200 && remoteTime > installedTime + 30_000L && size > 50_000L) {
                    emitUpdate("available") {
                        it.put("url", UPDATE_URL)
                        it.put("size", size)
                    }
                } else {
                    emitUpdate("none") { it.put("debug", debug) }
                }
            } catch (e: Exception) {
                emitUpdate("error") {
                    it.put("message", errText(e, "检查更新失败，请稍后再试"))
                    it.put("debug", debug)
                }
            }
        }.start()
    }

    private fun downloadUpdateAsync(url: String) {
        if (!url.startsWith("https://github.com/")) return
        emitUpdate("downloading")
        Thread {
            try {
                val conn = openConn(url, "GET")
                if (conn.responseCode != 200) throw RuntimeException("下载失败（HTTP ${conn.responseCode}）")
                val apk = File(cacheDir, "update.apk")
                conn.inputStream.use { input -> apk.outputStream().use { out -> input.copyTo(out) } }
                conn.disconnect()
                if (apk.length() < 50_000) throw RuntimeException("下载的文件不完整")
                emitUpdate("ready")
                installApk(apk)
            } catch (e: Exception) {
                emitUpdate("error") { it.put("message", errText(e, "下载失败，请检查网络")) }
            }
        }.start()
    }

    private fun installApk(apk: File) {
        runOnUiThread {
            try {
                if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
                    Toast.makeText(this, "请先允许「安装未知应用」，再点一次更新", Toast.LENGTH_LONG).show()
                    startActivity(
                        Intent(
                            android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:$packageName")
                        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                    return@runOnUiThread
                }
                val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apk)
                val i = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(i)
            } catch (e: Exception) {
                emitUpdate("error") { it.put("message", e.message ?: "启动安装器失败") }
            }
        }
    }

    /**
     * SAF 选中的目录整树复制到应用私有目录（files/books/<name>/），之后按普通文件路径走，
     * 与桌面版共用同一套渲染 / 相对图片解析逻辑。
     */
    private fun copyTreeToLocal(treeUri: Uri): JSONObject {
        return try {
            val root = DocumentFile.fromTreeUri(this, treeUri)
                ?: return JSONObject().put("canceled", true).put("error", "无法读取目录")
            val baseName = sanitizeName(root.name ?: "folder")
            val booksDir = File(filesDir, "books").apply { mkdirs() }
            val dest = File(booksDir, baseName)
            // 同名目录重复选择：直接替换旧副本，避免同一本书多份占手机空间
            if (dest.exists()) dest.deleteRecursively()
            if (!dest.mkdirs()) return JSONObject().put("canceled", true).put("error", "无法写入目录")
            val snap = JSONObject()
            copyDoc(root, dest, "", snap)
            saveSnapshot(dest.absolutePath, snap)
            JSONObject().put("canceled", false).put("folderPath", dest.absolutePath)
        } catch (e: Exception) {
            JSONObject().put("canceled", true).put("error", e.message ?: "复制失败")
        }
    }

    private fun copyDoc(doc: DocumentFile, dest: File, rel: String = "", snap: JSONObject? = null) {
        val children = doc.listFiles()
        for (child in children) {
            val name = child.name ?: continue
            if (name.startsWith(".")) continue
            val safe = sanitizeName(name)
            val childRel = if (rel.isEmpty()) safe else "$rel/$safe"
            val target = File(dest, safe)
            if (child.isDirectory) {
                target.mkdirs()
                copyDoc(child, target, childRel, snap)
            } else if (child.isFile) {
                try {
                    contentResolver.openInputStream(child.uri)?.use { input ->
                        FileOutputStream(target).use { out -> input.copyTo(out) }
                    }
                    // 记录原文件大小/mtime，供「检查更新」对比
                    snap?.put(childRel, JSONArray().put(child.length()).put(child.lastModified()))
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun sanitizeName(name: String): String {
        val cleaned = name.replace('/', '_').replace('\\', '_').trim()
        return if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") "_" else cleaned
    }

    private fun isPreviewable(name: String): Boolean {
        val lower = name.lowercase()
        return lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt")
    }

    private fun recentFile(): File = File(filesDir, RECENT_FILE)

    // 书本副本目录 → SAF 原始目录 treeUri 的映射（编辑保存写回原文件夹用）
    private fun bookUriFile(): File = File(filesDir, "book_uris.json")

    private fun loadBookUris(): JSONObject {
        return try {
            val f = bookUriFile()
            if (f.exists()) JSONObject(f.readText(Charsets.UTF_8)) else JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun saveBookUri(bookDir: String, uri: Uri) {
        try {
            if (bookDir.isEmpty()) return
            val o = loadBookUris()
            o.put(bookDir, uri.toString())
            bookUriFile().writeText(o.toString(), Charsets.UTF_8)
        } catch (_: Exception) {
        }
    }

    private fun loadRecent(): JSONArray {
        return try {
            val f = recentFile()
            if (!f.exists()) JSONArray() else JSONArray(f.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            JSONArray()
        }
    }

    private fun saveRecent(arr: JSONArray) {
        try {
            recentFile().writeText(arr.toString(), Charsets.UTF_8)
        } catch (_: Exception) {
        }
    }

    /** 清理不在最近列表里的书籍副本（列表上限 10，存储因此有界） */
    private fun pruneBooks(recent: JSONArray) {
        try {
            val keep = HashSet<String>()
            for (i in 0 until recent.length()) keep.add(recent.optString(i))
            File(filesDir, "books").listFiles()?.forEach { d ->
                if (d.isDirectory && d.absolutePath !in keep) {
                    try {
                        d.deleteRecursively()
                    } catch (_: Exception) {
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    /** 暴露给 JS 的 window.MdBridge */
    inner class Bridge {

        @JavascriptInterface
        fun pickFolder() {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or
                            Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                    )
                }
                try {
                    startActivityForResult(intent, REQ_PICK_FOLDER)
                } catch (e: Exception) {
                    deliverPickFolder(JSONObject().put("canceled", true).put("error", e.message ?: "无法打开选择器"))
                }
            }
        }

        @JavascriptInterface
        fun readDir(path: String): String {
            val nodes = JSONArray()
            try {
                val dir = File(path)
                if (dir.isDirectory) {
                    val entries = dir.listFiles() ?: emptyArray()
                    entries.filter { !it.name.startsWith(".") }
                        .sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() }))
                        .forEach { f ->
                            nodes.put(
                                JSONObject().apply {
                                    put("id", f.absolutePath)
                                    put("absPath", f.absolutePath)
                                    put("relPath", f.name)
                                    put("name", f.name)
                                    put("isDir", f.isDirectory)
                                    put("size", if (f.isFile) f.length() else 0)
                                    put("mtimeMs", f.lastModified())
                                    put("previewable", f.isFile && isPreviewable(f.name))
                                }
                            )
                        }
                }
            } catch (_: Exception) {
            }
            return JSONObject().put("nodes", nodes).toString()
        }

        @JavascriptInterface
        fun readFile(path: String): String {
            return try {
                val f = File(path)
                JSONObject()
                    .put("content", f.readText(Charsets.UTF_8))
                    .put("size", f.length())
                    .put("mtimeMs", f.lastModified())
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "read failed").toString()
            }
        }

        /** 写文件：只允许写 App 私有 books 目录；并尝试经 SAF 写回原文件夹 */
        @JavascriptInterface
        fun writeFile(path: String, content: String): String {
            val booksRoot = File(filesDir, "books").absolutePath
            if (!path.startsWith("$booksRoot/")) {
                return JSONObject().put("ok", false).put("error", "路径不允许").toString()
            }
            return try {
                val f = File(path)
                f.writeText(content, Charsets.UTF_8)
                var synced = false
                try {
                    val rel = path.substring(booksRoot.length + 1) // <book>/<子路径>
                    val bookName = rel.substringBefore('/')
                    val inside = rel.substringAfter('/', "")
                    val uriStr = loadBookUris().optString("$booksRoot/$bookName", "")
                    if (uriStr.isNotEmpty() && inside.isNotEmpty()) {
                        var node: DocumentFile? = DocumentFile.fromTreeUri(this@MainActivity, Uri.parse(uriStr))
                        for (seg in inside.split('/')) {
                            node = node?.findFile(seg)
                            if (node == null) break
                        }
                        val target = node
                        if (target != null && target.isFile) {
                            contentResolver.openOutputStream(target.uri, "wt")?.use { os ->
                                os.write(content.toByteArray(Charsets.UTF_8))
                            }
                            synced = true
                        }
                    }
                } catch (_: Exception) {
                }
                JSONObject().put("ok", true).put("synced", synced).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "写入失败").toString()
            }
        }

        @JavascriptInterface
        fun readAppAsset(relPath: String): String {
            return try {
                assets.open(relPath).bufferedReader(Charsets.UTF_8).use { it.readText() }
            } catch (e: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun getRecentFolders(): String = loadRecent().toString()

        @JavascriptInterface
        fun setRecentFolder(folderPath: String): String {
            val cur = loadRecent()
            val next = JSONArray()
            next.put(folderPath)
            var count = 1
            for (i in 0 until cur.length()) {
                val p = cur.optString(i)
                if (p.isNotEmpty() && p != folderPath && count < MAX_RECENT) {
                    next.put(p)
                    count++
                }
            }
            saveRecent(next)
            pruneBooks(next)
            return next.toString()
        }

        // ---- 原生状态存储（替代 WebView localStorage：清缓存/配额都不怕）----

        @JavascriptInterface
        fun stateGetAll(): String = synchronized(stateLock) {
            try {
                val f = File(filesDir, "state.json")
                if (f.exists()) f.readText(Charsets.UTF_8) else "{}"
            } catch (_: Exception) {
                "{}"
            }
        }

        @JavascriptInterface
        fun stateSetAll(json: String): Boolean = synchronized(stateLock) {
            try {
                val f = File(filesDir, "state.json")
                val tmp = File(filesDir, "state.json.tmp")
                tmp.writeText(json, Charsets.UTF_8)
                if (!tmp.renameTo(f)) {
                    f.writeText(json, Charsets.UTF_8)
                    tmp.delete()
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        // ---- 书架管理（占用空间 / 单本删除 / 检查更新 / 同步）----

        @JavascriptInterface
        fun booksUsage(): String {
            val arr = JSONArray()
            var total = 0L
            try {
                File(filesDir, "books").listFiles()?.forEach { d ->
                    if (d.isDirectory) {
                        val st = dirStats(d)
                        total += st.first
                        arr.put(
                            JSONObject()
                                .put("dir", d.absolutePath)
                                .put("name", d.name)
                                .put("bytes", st.first)
                                .put("files", st.second)
                        )
                    }
                }
            } catch (_: Exception) {
            }
            return JSONObject().put("totalBytes", total).put("books", arr).toString()
        }

        @JavascriptInterface
        fun deleteBook(bookDir: String): String {
            val booksRoot = File(filesDir, "books").absolutePath
            if (!bookDir.startsWith("$booksRoot/")) {
                return JSONObject().put("ok", false).put("error", "路径不允许").toString()
            }
            return try {
                val d = File(bookDir)
                val freed = if (d.exists()) dirStats(d).first else 0L
                d.deleteRecursively()
                try {
                    val r = loadRecent()
                    val n = JSONArray()
                    for (i in 0 until r.length()) {
                        val p = r.optString(i)
                        if (p.isNotEmpty() && p != bookDir) n.put(p)
                    }
                    saveRecent(n)
                } catch (_: Exception) {
                }
                try {
                    val u = loadBookUris()
                    u.remove(bookDir)
                    bookUriFile().writeText(u.toString(), Charsets.UTF_8)
                } catch (_: Exception) {
                }
                try {
                    val s = loadSnapshots()
                    s.remove(bookDir)
                    snapshotFile().writeText(s.toString(), Charsets.UTF_8)
                } catch (_: Exception) {
                }
                JSONObject().put("ok", true).put("freedBytes", freed).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "删除失败").toString()
            }
        }

        @JavascriptInterface
        fun checkBookUpdates(): String {
            val out = JSONArray()
            try {
                val snaps = loadSnapshots()
                val uris = loadBookUris()
                val keys = uris.keys()
                while (keys.hasNext()) {
                    val bookDir = keys.next()
                    val uriStr = uris.optString(bookDir)
                    if (uriStr.isEmpty() || !File(bookDir).exists()) continue
                    val snap = snaps.optJSONObject(bookDir) ?: JSONObject()
                    out.put(compareTree(bookDir, uriStr, snap))
                }
            } catch (_: Exception) {
            }
            return JSONObject().put("books", out).toString()
        }

        @JavascriptInterface
        fun syncBook(bookDir: String): String {
            val booksRoot = File(filesDir, "books").absolutePath
            if (!bookDir.startsWith("$booksRoot/")) {
                return JSONObject().put("ok", false).put("error", "路径不允许").toString()
            }
            return try {
                val uriStr = loadBookUris().optString(bookDir, "")
                if (uriStr.isEmpty()) {
                    return JSONObject().put("ok", false).put("error", "没有原始文件夹授权").toString()
                }
                val root = DocumentFile.fromTreeUri(this@MainActivity, Uri.parse(uriStr))
                    ?: return JSONObject().put("ok", false).put("error", "授权失效，请重新选择文件夹").toString()
                val dest = File(bookDir)
                dest.listFiles()?.forEach { it.deleteRecursively() }
                val snap = JSONObject()
                copyDoc(root, dest, "", snap)
                saveSnapshot(bookDir, snap)
                JSONObject().put("ok", true).put("copied", snap.length()).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "同步失败").toString()
            }
        }

        // ---- 备份导出/导入 ----

        @JavascriptInterface
        fun makeBackupZip(): String = makeBackupZipInternal().toString()

        @JavascriptInterface
        fun restoreBackupZip(path: String): String = restoreBackupZipInternal(File(path)).toString()

        @JavascriptInterface
        fun exportBackup() {
            runOnUiThread {
                try {
                    val name = "mdreader-backup-" +
                        SimpleDateFormat("yyyyMMdd-HHmm", Locale.US).format(java.util.Date()) + ".zip"
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "application/zip"
                        putExtra(Intent.EXTRA_TITLE, name)
                    }
                    startActivityForResult(intent, REQ_EXPORT_BACKUP)
                } catch (e: Exception) {
                    emitBackup("error") { it.put("message", e.message ?: "无法打开保存界面") }
                }
            }
        }

        @JavascriptInterface
        fun importBackup() {
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/zip", "application/octet-stream"))
                    }
                    startActivityForResult(intent, REQ_IMPORT_BACKUP)
                } catch (e: Exception) {
                    emitBackup("error") { it.put("message", e.message ?: "无法打开文件选择器") }
                }
            }
        }

        /** 删掉所有导入的书籍副本（「清空」时调用，释放手机空间） */
        @JavascriptInterface
        fun clearBooks(): String {
            val recent = loadRecent()
            for (i in 0 until recent.length()) {
                val p = recent.optString(i)
                if (p.isNotEmpty()) {
                    try {
                        File(p).deleteRecursively()
                    } catch (_: Exception) {
                    }
                }
            }
            try {
                File(filesDir, "books").listFiles()?.forEach {
                    try {
                        it.deleteRecursively()
                    } catch (_: Exception) {
                    }
                }
            } catch (_: Exception) {
            }
            saveRecent(JSONArray())
            return "[]"
        }

        @JavascriptInterface
        fun openExternal(url: String) {
            if (!url.startsWith("https://")) return
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun getVersion(): String {
            return try {
                packageManager.getPackageInfo(packageName, 0).versionName ?: "0.1.0"
            } catch (_: Exception) {
                "0.1.0"
            }
        }

        @JavascriptInterface
        fun showInFolder(path: String) {
            // Android 无「在文件夹中显示」等价交互，忽略
        }

        @JavascriptInterface
        fun quit() {
            runOnUiThread { finish() }
        }

        // ---- 界面/系统 ----

        @JavascriptInterface
        fun setDarkTheme(dark: Boolean) {
            runOnUiThread {
                try {
                    if (Build.VERSION.SDK_INT >= 30) {
                        val c = window.insetsController ?: return@runOnUiThread
                        val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                            WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                        if (dark) c.setSystemBarsAppearance(0, mask)
                        else c.setSystemBarsAppearance(mask, mask)
                    }
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun copyText(text: String) {
            try {
                val cm = getSystemService(android.content.ClipboardManager::class.java)
                cm.setPrimaryClip(android.content.ClipData.newPlainText("md-reader", text))
                runOnUiThread { Toast.makeText(this@MainActivity, "已复制", Toast.LENGTH_SHORT).show() }
            } catch (_: Exception) {
            }
        }

        // ---- 在线更新 ----

        @JavascriptInterface
        fun checkUpdate() {
            checkUpdateAsync()
        }

        @JavascriptInterface
        fun downloadUpdate(url: String) {
            downloadUpdateAsync(url)
        }

        // ---- 朗读（系统 TTS / 云希 Edge TTS）----

        @JavascriptInterface
        fun ttsStart(engine: String, rate: Float, chunksJson: String) {
            val arr = try {
                JSONArray(chunksJson)
            } catch (_: Exception) {
                JSONArray()
            }
            TtsManager.start(engine, rate, arr)
        }

        @JavascriptInterface
        fun ttsPause() {
            TtsManager.pause()
        }

        @JavascriptInterface
        fun ttsResume() {
            TtsManager.resume()
        }

        @JavascriptInterface
        fun ttsStop() {
            TtsManager.stop()
        }

        @JavascriptInterface
        fun ttsSetRate(rate: Float) {
            TtsManager.setRate(rate)
        }

        @JavascriptInterface
        fun ttsEdgeAvailable(): Boolean {
            return BuildConfig.EDGE_TTS_BASE.isNotEmpty() && BuildConfig.EDGE_TTS_TOKEN.isNotEmpty()
        }
    }

    override fun onStop() {
        try {
            webView.evaluateJavascript("window.__mdFlushState && window.__mdFlushState()", null)
        } catch (_: Exception) {
        }
        super.onStop()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        try {
            webView.evaluateJavascript("(window.__mdHandleBack && window.__mdHandleBack()) ? '1' : '0'") { v ->
                if (v != "\"1\"" && v != "1") {
                    @Suppress("DEPRECATION")
                    super.onBackPressed()
                }
            }
        } catch (e: Exception) {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        TtsManager.emit = null
        TtsManager.stop()
        super.onDestroy()
    }
}
