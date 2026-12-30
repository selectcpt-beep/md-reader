package com.angete.mdreader

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Locale

/**
 * 朗读引擎：系统 TTS（离线）+ 云希 Edge TTS（在线，经 Cloudflare Worker 转发）。
 * 队列播放在原生侧驱动（不依赖 WebView JS 定时器），配合 TtsService 前台化做到切后台不中断。
 * 所有状态只在主线程改动；JS 交互走 [emit] 回调到 WebView。
 */
object TtsManager {
    @Volatile
    var emit: ((String) -> Unit)? = null

    private lateinit var ctx: Context
    private val main = Handler(Looper.getMainLooper())

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSystem: String? = null

    private var player: MediaPlayer? = null
    private var pendingEdgeFile: File? = null
    private var fetchThread: Thread? = null
    private var gen = 0

    private var chunks: List<String> = emptyList()
    private var idx = 0
    private var engine = "system"
    private var rate = 1.0f
    private var playing = false
    private var paused = false
    private var awaitingFetch = false

    fun init(context: Context) {
        ctx = context.applicationContext
    }

    // ---------- 对外入口（任意线程可调，统一切主线程） ----------

    fun start(engineName: String, rateVal: Float, chunkArr: JSONArray) {
        val list = ArrayList<String>()
        for (i in 0 until chunkArr.length()) {
            val s = chunkArr.optString(i).trim()
            if (s.isNotEmpty()) list.add(s)
        }
        post { doStart(engineName, rateVal, list) }
    }

    fun pause() = post { doPause() }

    fun resume() = post { doResume() }

    fun stop() = post { stopInternal(true) }

    fun setRate(rateVal: Float) = post { rate = rateVal.coerceIn(0.5f, 2.0f) }

    /** 服务端用来判断是否还该保活前台通知（主线程读） */
    fun isPlaying(): Boolean = playing

    // ---------- 内部实现（只在主线程） ----------

    private fun post(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else main.post(block)
    }

    private fun doStart(engineName: String, rateVal: Float, list: List<String>) {
        stopInternal(false)
        val eng = if (engineName == "edge") "edge" else "system"
        // 未配置云希时先报错：不要先 startForegroundService 再立刻停（会触发
        // ForegroundServiceDidNotStartInTimeException 崩溃）
        if (eng == "edge" && (BuildConfig.EDGE_TTS_BASE.isEmpty() || BuildConfig.EDGE_TTS_TOKEN.isEmpty())) {
            event("error", "message" to "未配置云希朗读服务")
            return
        }
        engine = eng
        rate = rateVal.coerceIn(0.5f, 2.0f)
        chunks = list
        if (chunks.isEmpty()) {
            event("done")
            return
        }
        idx = 0
        playing = true
        paused = false
        startService()
        event("start", "total" to chunks.size)
        playCurrent()
    }

    private fun doPause() {
        if (!playing || paused) return
        paused = true
        if (engine == "edge") {
            try {
                player?.let { if (it.isPlaying) it.pause() }
            } catch (_: Exception) {
            }
        } else {
            try {
                tts?.stop()
            } catch (_: Exception) {
            }
        }
        event("paused")
    }

    private fun doResume() {
        if (!playing || !paused) return
        paused = false
        if (engine == "edge") {
            val p = player
            val pf = pendingEdgeFile
            if (!awaitingFetch) {
                if (p != null) {
                    try {
                        p.start()
                    } catch (_: Exception) {
                    }
                } else if (pf != null) {
                    pendingEdgeFile = null
                    startEdgePlayer(pf, gen)
                } else {
                    playCurrent()
                }
            }
            // awaitingFetch 为真：拉取完成时会自动开播
        } else {
            // 系统 TTS 不支持暂停续播，重读当前段
            playCurrent()
        }
        event("resumed")
    }

    private fun stopInternal(notify: Boolean) {
        playing = false
        paused = false
        awaitingFetch = false
        gen++
        try {
            player?.stop()
        } catch (_: Exception) {
        }
        try {
            player?.release()
        } catch (_: Exception) {
        }
        player = null
        pendingEdgeFile = null
        pendingSystem = null
        try {
            tts?.stop()
        } catch (_: Exception) {
        }
        stopService()
        if (notify) event("stopped")
    }

    private fun finishQueue() {
        playing = false
        paused = false
        event("done")
        stopService()
    }

    private fun playCurrent() {
        if (!playing || paused) return
        if (idx >= chunks.size) {
            finishQueue()
            return
        }
        val text = chunks[idx]
        event("chunk", "index" to idx)
        if (engine == "edge") playEdge(text) else playSystem(text)
    }

    // ---------- 系统 TTS ----------

    private fun playSystem(text: String) {
        val t = tts
        if (t != null && ttsReady) {
            speakNow(t, text)
            return
        }
        pendingSystem = text
        if (t == null) {
            tts = TextToSpeech(ctx) { status ->
                post {
                    ttsReady = (status == TextToSpeech.SUCCESS)
                    val t2 = tts
                    if (!ttsReady || t2 == null) {
                        event("error", "message" to "系统 TTS 初始化失败")
                        stopInternal(false)
                        return@post
                    }
                    try {
                        t2.setLanguage(Locale.SIMPLIFIED_CHINESE)
                    } catch (_: Exception) {
                    }
                    try {
                        t2.setAudioAttributes(
                            AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                        )
                    } catch (_: Exception) {
                    }
                    t2.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}

                        override fun onDone(utteranceId: String?) {
                            post {
                                if (playing && !paused && utteranceId == uid()) {
                                    idx++
                                    playCurrent()
                                }
                            }
                        }

                        override fun onError(utteranceId: String?) {
                            post {
                                if (playing && utteranceId == uid()) {
                                    event("error", "message" to "系统朗读失败")
                                    stopInternal(false)
                                }
                            }
                        }

                        override fun onStop(utteranceId: String?, interrupted: Boolean) {}
                    })
                    val p = pendingSystem
                    pendingSystem = null
                    if (p != null && playing && !paused) speakNow(t2, p)
                }
            }
        }
    }

    private fun uid(): String = "tts_${gen}_$idx"

    private fun speakNow(t: TextToSpeech, text: String) {
        try {
            t.setSpeechRate(rate)
        } catch (_: Exception) {
        }
        val r = t.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), uid())
        if (r != TextToSpeech.SUCCESS) {
            event("error", "message" to "系统 TTS 不可用")
            stopInternal(false)
        }
    }

    // ---------- 云希 Edge TTS（在线） ----------

    private fun playEdge(text: String) {
        val base = BuildConfig.EDGE_TTS_BASE
        val token = BuildConfig.EDGE_TTS_TOKEN
        if (base.isEmpty() || token.isEmpty()) {
            event("error", "message" to "未配置云希朗读服务")
            stopInternal(false)
            return
        }
        if (paused) return
        awaitingFetch = true
        val myGen = gen
        val myIdx = idx
        val voice = BuildConfig.EDGE_TTS_VOICE.ifEmpty { "zh-CN-YunxiNeural" }
        val pct = Math.round((rate - 1.0f) * 100)
        val rateStr = (if (pct >= 0) "+" else "") + pct + "%"
        val th = Thread {
            try {
                val url = base.trimEnd('/') + "/api/synthesis?voiceName=" + enc(voice) +
                    "&format=audio-24khz-48kbitrate-mono-mp3" +
                    "&token=" + enc(token) + "&rate=" + enc(rateStr) + "&text=" + enc(text)
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15000
                    readTimeout = 60000
                    setRequestProperty(
                        "User-Agent",
                        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
                    )
                }
                val code = conn.responseCode
                if (code != 200) throw RuntimeException("云希朗读服务返回 HTTP $code")
                val file = File(ctx.cacheDir, "edge_tts.mp3")
                conn.inputStream.use { input -> file.outputStream().use { out -> input.copyTo(out) } }
                conn.disconnect()
                post {
                    if (myGen != gen || myIdx != idx || !playing) return@post
                    awaitingFetch = false
                    if (paused) {
                        pendingEdgeFile = file
                        return@post
                    }
                    startEdgePlayer(file, myGen)
                }
            } catch (e: Exception) {
                post {
                    if (myGen == gen && playing) {
                        awaitingFetch = false
                        event("error", "message" to (e.message ?: "网络错误"))
                        stopInternal(false)
                    }
                }
            }
        }
        fetchThread = th
        th.start()
    }

    private fun startEdgePlayer(file: File, myGen: Int) {
        try {
            player?.release()
            val p = MediaPlayer()
            p.setDataSource(file.absolutePath)
            p.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            p.setOnCompletionListener {
                if (myGen == gen && playing && !paused) {
                    idx++
                    playCurrent()
                }
            }
            p.setOnErrorListener { _, _, _ ->
                if (myGen == gen) {
                    event("error", "message" to "音频播放失败")
                    stopInternal(false)
                }
                true
            }
            p.prepare()
            player = p
            if (!paused) p.start()
        } catch (e: Exception) {
            event("error", "message" to (e.message ?: "音频播放失败"))
            stopInternal(false)
        }
    }

    // ---------- 工具 ----------

    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

    private fun startService() {
        if (!::ctx.isInitialized) return
        try {
            ctx.startForegroundService(Intent(ctx, TtsService::class.java))
        } catch (_: Exception) {
        }
    }

    private fun stopService() {
        if (!::ctx.isInitialized) return
        try {
            ctx.stopService(Intent(ctx, TtsService::class.java))
        } catch (_: Exception) {
        }
    }

    private fun event(type: String, vararg kv: Pair<String, Any?>) {
        val o = org.json.JSONObject()
        o.put("type", type)
        for ((k, v) in kv) o.put(k, v)
        val js = "window.__ttsEvent && window.__ttsEvent($o)"
        emit?.invoke(js)
    }
}
