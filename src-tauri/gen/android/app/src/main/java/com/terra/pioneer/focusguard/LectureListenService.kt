package com.terra.pioneer.focusguard

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.terra.pioneer.MainActivity
import com.terra.pioneer.R
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import kotlin.math.min
import kotlin.math.sqrt

/**
 * 《拓荒 / Terra》Android 原生水课代听前台服务（支持息屏与切后台持续收音、静音跳过、云端 ASR 转写、
 * 两级重点检测与教室防社死「纯震动 + 锁屏横幅通知」提醒）。
 */
class LectureListenService : Service() {

    companion object {
        private const val TAG = "TerraLectureSvc"
        private const val CHANNEL_ONGOING_ID = "terra_lecture_ongoing_v1"
        private const val CHANNEL_ALERT_ID = "terra_lecture_alerts_silent_v1"
        private const val ONGOING_NOTIFICATION_ID = 32001
        private const val ALERT_NOTIFICATION_BASE_ID = 32100

        const val ACTION_START = "com.terra.pioneer.focusguard.LECTURE_START"
        const val ACTION_PAUSE = "com.terra.pioneer.focusguard.LECTURE_PAUSE"
        const val ACTION_STOP = "com.terra.pioneer.focusguard.LECTURE_STOP"
        const val EXTRA_CONFIG_JSON = "extra_lecture_config_json"
        const val EXTRA_PAUSED = "extra_lecture_paused"

        private const val SAMPLE_RATE = 16000
        private const val VAD_RMS_THRESHOLD = 280.0 // 16-bit PCM (0..32767) 约等于 0.0085 归一化能量
        private const val NORMAL_ALERT_COOLDOWN_MS = 75_000L
        private const val AI_INSPECT_INTERVAL_MS = 140_000L
        private const val AI_INSPECT_MIN_CHARS = 260

        private val IMPORTANT_KEYWORDS = listOf(
            "重点", "画一下", "记一下", "背下来", "考试", "大题", "计算题",
            "简答题", "题型", "闭卷", "开卷", "易错", "核心", "定理", "推导", "公式", "考点",
        )

        private val HALLUCINATIONS = setOf(
            "谢谢观看", "感谢观看", "谢谢收看", "请订阅", "字幕由",
            "Thank you.", "Thanks for watching.", "嗯", "啊", "哦",
        )

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        private var isPaused: Boolean = false

        @Volatile
        private var courseTitle: String = "水课代听"

        @Volatile
        private var citizenName: String = "Pammy"

        @Volatile
        private var startedAtMs: Long = 0L

        @Volatile
        private var pausedAccumMs: Long = 0L

        @Volatile
        private var pauseStartedAtMs: Long = 0L

        @Volatile
        private var statusNote: String = "待命中"

        @Volatile
        private var lastError: String = ""

        @Volatile
        private var audioLevel: Double = 0.0

        @Volatile
        private var skippedSilenceChunks: Int = 0

        @Volatile
        private var transcribedChunks: Int = 0

        @Volatile
        private var webViewRef: WeakReference<WebView>? = null

        private val segments = CopyOnWriteArrayList<JSONObject>()
        private val alerts = CopyOnWriteArrayList<JSONObject>()
        private var alertNotifSeq = 0

        fun attachWebView(webView: WebView?) {
            webViewRef = if (webView != null) WeakReference(webView) else null
        }

        fun hasRecordPermission(context: Context): Boolean {
            return ContextCompat.checkSelfPermission(
                context.applicationContext,
                Manifest.permission.RECORD_AUDIO,
            ) == PackageManager.PERMISSION_GRANTED
        }

        fun getSnapshotJson(): String {
            val now = System.currentTimeMillis()
            val pausedNow = if (isPaused && pauseStartedAtMs > 0L) (now - pauseStartedAtMs) else 0L
            val elapsedSec = if (startedAtMs > 0L) {
                ((now - startedAtMs - pausedAccumMs - pausedNow).coerceAtLeast(0L) / 1000L).toInt()
            } else {
                0
            }
            val segArr = JSONArray()
            for (s in segments) segArr.put(s)
            val alertArr = JSONArray()
            for (a in alerts) alertArr.put(a)

            return JSONObject().apply {
                put("running", isRunning)
                put("paused", isPaused)
                put("courseTitle", courseTitle)
                put("startedAtMs", startedAtMs)
                put("elapsedSec", elapsedSec)
                put("statusNote", statusNote)
                put("audioLevel", audioLevel)
                put("segments", segArr)
                put("alerts", alertArr)
                put("skippedSilenceChunks", skippedSilenceChunks)
                put("transcribedChunks", transcribedChunks)
                put("lastError", lastError)
            }.toString()
        }

        fun notifyWebViewEvent() {
            val wv = webViewRef?.get() ?: return
            wv.post {
                try {
                    wv.evaluateJavascript(
                        "window.dispatchEvent(new Event('terra:lecture-event'));",
                        null,
                    )
                } catch (_: Throwable) {
                }
            }
        }

        fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return

            if (nm.getNotificationChannel(CHANNEL_ONGOING_ID) == null) {
                val ongoing = NotificationChannel(
                    CHANNEL_ONGOING_ID,
                    "拓荒 · 水课代听后台运行",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "保持锁屏与后台持续语音切片转写"
                    setSound(null, null)
                    enableVibration(false)
                }
                nm.createNotificationChannel(ongoing)
            }

            if (nm.getNotificationChannel(CHANNEL_ALERT_ID) == null) {
                val alertCh = NotificationChannel(
                    CHANNEL_ALERT_ID,
                    "拓荒 · 课堂重点静音震动提醒",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "教室防社死模式：绝不响铃，仅震动并展示锁屏横幅重点提示"
                    setSound(null, null)
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0L, 220L, 110L, 240L)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setShowBadge(true)
                }
                nm.createNotificationChannel(alertCh)
            }
        }

        /** 发送教室防社死「纯震动 + 锁屏高优横幅」重点提醒 */
        fun postSilentVibrateAlert(
            context: Context,
            title: String,
            body: String,
            urgent: Boolean,
        ) {
            val appCtx = context.applicationContext
            ensureChannels(appCtx)
            vibratePulse(appCtx, urgent)

            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            val openIntent = Intent(appCtx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val pi = PendingIntent.getActivity(
                appCtx,
                32100 + (alertNotifSeq % 40),
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val notif = NotificationCompat.Builder(appCtx, CHANNEL_ALERT_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setSilent(false)
                .setSound(null)
                .setContentIntent(pi)
                .build()

            alertNotifSeq += 1
            try {
                nm.notify(ALERT_NOTIFICATION_BASE_ID + (alertNotifSeq % 20), notif)
            } catch (t: Throwable) {
                Log.w(TAG, "postSilentVibrateAlert notify warning", t)
            }
        }

        @Suppress("DEPRECATION")
        private fun vibratePulse(context: Context, urgent: Boolean) {
            try {
                val pattern = if (urgent) {
                    longArrayOf(0L, 280L, 120L, 320L)
                } else {
                    longArrayOf(0L, 180L)
                }
                val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    vm?.defaultVibrator
                } else {
                    context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                } ?: return

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
                } else {
                    vibrator.vibrate(pattern, -1)
                }
            } catch (t: Throwable) {
                Log.w(TAG, "vibratePulse warning", t)
            }
        }
    }

    private data class ListenConfig(
        val courseTitle: String,
        val citizenName: String,
        val asrEndpoint: String,
        val asrApiKey: String,
        val asrModel: String,
        val asrPreset: String,
        val llmBaseUrl: String,
        val llmApiKey: String,
        val llmModel: String,
        val llmEnabled: Boolean,
        val urgentKeywords: List<String>,
        val customKeywords: List<String>,
        val chunkSeconds: Int,
        val vibrateOnly: Boolean,
    )

    private var activeConfig: ListenConfig? = null
    private var audioRecord: AudioRecord? = null
    private var captureThread: Thread? = null
    private val networkExecutor = Executors.newSingleThreadExecutor()
    private var wakeLock: PowerManager.WakeLock? = null

    @Volatile
    private var stopRequested: Boolean = false

    @Volatile
    private var lastNormalAlertMs: Long = 0L

    @Volatile
    private var lastAiInspectMs: Long = 0L

    @Volatile
    private var lastAiInspectedCount: Int = 0

    @Volatile
    private var rollingOutline: String = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                val cfgJson = intent.getStringExtra(EXTRA_CONFIG_JSON).orEmpty()
                handleStart(cfgJson)
            }
            ACTION_PAUSE -> {
                val paused = intent.getBooleanExtra(EXTRA_PAUSED, false)
                handlePause(paused)
            }
            ACTION_STOP -> {
                handleStop()
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    private fun handleStart(configJson: String) {
        if (!hasRecordPermission(this)) {
            lastError = "缺少麦克风录音权限"
            stopSelf()
            return
        }
        val cfg = parseConfig(configJson)
        activeConfig = cfg
        courseTitle = cfg.courseTitle
        citizenName = cfg.citizenName
        startedAtMs = System.currentTimeMillis()
        pausedAccumMs = 0L
        pauseStartedAtMs = 0L
        isPaused = false
        stopRequested = false
        skippedSilenceChunks = 0
        transcribedChunks = 0
        audioLevel = 0.0
        lastError = ""
        lastNormalAlertMs = 0L
        lastAiInspectMs = startedAtMs
        lastAiInspectedCount = 0
        rollingOutline = ""
        segments.clear()
        alerts.clear()
        statusNote = "原生息屏监听中 · 每 ${cfg.chunkSeconds} 秒静音过滤转写"

        ensureChannels(this)
        val notif = buildOngoingNotification("正在为《${cfg.courseTitle}》后台代听 · 静音震动守护中")
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    ONGOING_NOTIFICATION_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
                )
            } else {
                startForeground(ONGOING_NOTIFICATION_ID, notif)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "startForeground microphone failed", t)
            lastError = "启动后台录音前台服务失败：${t.message}"
            isRunning = false
            notifyWebViewEvent()
            stopSelf()
            return
        }

        acquireWakeLock()
        isRunning = true
        notifyWebViewEvent()
        startCaptureLoop(cfg)
    }

    private fun handlePause(paused: Boolean) {
        if (!isRunning) return
        if (paused && !isPaused) {
            isPaused = true
            pauseStartedAtMs = System.currentTimeMillis()
            audioLevel = 0.0
            statusNote = "已暂停收音"
            updateOngoingNotification("已暂停代听《$courseTitle》")
        } else if (!paused && isPaused) {
            isPaused = false
            if (pauseStartedAtMs > 0L) {
                pausedAccumMs += (System.currentTimeMillis() - pauseStartedAtMs).coerceAtLeast(0L)
                pauseStartedAtMs = 0L
            }
            statusNote = "已恢复原生息屏监听"
            updateOngoingNotification("正在为《$courseTitle》后台代听 · 静音震动守护中")
        }
        notifyWebViewEvent()
    }

    private fun handleStop() {
        stopRequested = true
        isRunning = false
        isPaused = false
        audioLevel = 0.0
        statusNote = "已结束后台代听"
        try {
            audioRecord?.stop()
        } catch (_: Throwable) {
        }
        try {
            audioRecord?.release()
        } catch (_: Throwable) {
        }
        audioRecord = null
        releaseWakeLock()
        notifyWebViewEvent()
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
        }
    }

    private fun startCaptureLoop(cfg: ListenConfig) {
        captureThread?.interrupt()
        captureThread = Thread({
            val minBuf = AudioRecord.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            ).coerceAtLeast(SAMPLE_RATE)

            val recorder = try {
                AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    minBuf * 2,
                )
            } catch (t: Throwable) {
                Log.e(TAG, "AudioRecord init failed", t)
                lastError = "麦克风初始化失败：${t.message}"
                isRunning = false
                notifyWebViewEvent()
                return@Thread
            }

            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                lastError = "麦克风设备未能就绪（可能正被其他应用占用）"
                isRunning = false
                notifyWebViewEvent()
                recorder.release()
                return@Thread
            }

            audioRecord = recorder
            try {
                recorder.startRecording()
            } catch (t: Throwable) {
                lastError = "开启麦克风录音失败：${t.message}"
                isRunning = false
                notifyWebViewEvent()
                recorder.release()
                return@Thread
            }

            val readBuf = ShortArray(2048)
            val targetSamples = SAMPLE_RATE * cfg.chunkSeconds.coerceIn(12, 35)
            val chunkPcm = ShortArray(targetSamples + 4096)
            var chunkPos = 0
            var levelTick = 0

            while (!stopRequested) {
                val read = try {
                    recorder.read(readBuf, 0, readBuf.size)
                } catch (_: Throwable) {
                    -1
                }
                if (read <= 0) {
                    try {
                        Thread.sleep(50)
                    } catch (_: InterruptedException) {
                        break
                    }
                    continue
                }
                if (isPaused) {
                    audioLevel = 0.0
                    continue
                }

                // 实时音量电平计算
                levelTick += 1
                if (levelTick % 4 == 0) {
                    var sumSq = 0.0
                    for (i in 0 until read step 4) {
                        val v = readBuf[i].toDouble()
                        sumSq += v * v
                    }
                    val rms = sqrt(sumSq / ((read + 3) / 4).coerceAtLeast(1))
                    audioLevel = min(1.0, (rms / 32768.0) * 9.0)
                }

                val copyLen = min(read, chunkPcm.size - chunkPos)
                System.arraycopy(readBuf, 0, chunkPcm, chunkPos, copyLen)
                chunkPos += copyLen

                if (chunkPos >= targetSamples) {
                    val snapshotSamples = chunkPcm.copyOf(chunkPos)
                    val elapsedAtChunk = currentElapsedSec()
                    chunkPos = 0
                    dispatchChunkForAsr(cfg, snapshotSamples, elapsedAtChunk)
                }
            }

            // 停止时若尾段 >= 3 秒则补发一次转写
            if (chunkPos >= SAMPLE_RATE * 3) {
                val tailSamples = chunkPcm.copyOf(chunkPos)
                dispatchChunkForAsr(cfg, tailSamples, currentElapsedSec())
            }

            try {
                recorder.stop()
                recorder.release()
            } catch (_: Throwable) {
            }
        }, "TerraLectureCapture").apply {
            isDaemon = true
            start()
        }
    }

    private fun dispatchChunkForAsr(cfg: ListenConfig, pcm: ShortArray, elapsedSec: Int) {
        // 原生 VAD 静音检测
        var sumSq = 0.0
        var count = 0
        for (i in pcm.indices step 8) {
            val v = pcm[i].toDouble()
            sumSq += v * v
            count += 1
        }
        val rms = if (count > 0) sqrt(sumSq / count) else 0.0
        if (rms < VAD_RMS_THRESHOLD) {
            skippedSilenceChunks += 1
            statusNote = "静音段已跳过（累计省流 $skippedSilenceChunks 段）"
            notifyWebViewEvent()
            return
        }

        val wavBytes = encodePcm16ToWav(pcm, SAMPLE_RATE)
        networkExecutor.execute {
            try {
                statusNote = "正在后台转写语音片段..."
                notifyWebViewEvent()
                val text = uploadWavToAsr(cfg, wavBytes)
                transcribedChunks += 1
                lastError = ""
                if (text.isNotEmpty()) {
                    handleTranscribedText(cfg, text, elapsedSec)
                    statusNote = "已转写 $transcribedChunks 段 · 持续息屏守护中"
                } else {
                    statusNote = "未检测到有效人声 · 持续守护中"
                }
                updateOngoingNotification("《$courseTitle》已代听 ${formatClock(currentElapsedSec())} · 捕获 ${alerts.size} 条重点")
                notifyWebViewEvent()
            } catch (t: Throwable) {
                Log.w(TAG, "ASR chunk failed: ${t.message}")
                lastError = t.message ?: "转写请求失败"
                statusNote = "上一片段转写波动，继续监听中..."
                notifyWebViewEvent()
            }
        }
    }

    private fun handleTranscribedText(cfg: ListenConfig, text: String, elapsedSec: Int) {
        val lower = text.lowercase(Locale.ROOT)
        val urgentHits = mutableListOf<String>()
        for (kw in cfg.customKeywords) {
            val k = kw.trim()
            if (k.isNotEmpty() && lower.contains(k.lowercase(Locale.ROOT))) {
                urgentHits.add(k)
            }
        }
        for (kw in cfg.urgentKeywords) {
            val k = kw.trim()
            if (k.isNotEmpty() && lower.contains(k.lowercase(Locale.ROOT)) && !urgentHits.contains(k)) {
                urgentHits.add(k)
            }
        }
        val importantHits = if (urgentHits.isEmpty()) {
            IMPORTANT_KEYWORDS.filter { lower.contains(it) }
        } else {
            emptyList()
        }
        val allMatched = if (urgentHits.isNotEmpty()) urgentHits.take(5) else importantHits.take(5)
        val nowIso = isoNow()

        val segObj = JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("elapsedSec", elapsedSec)
            put("createdAt", nowIso)
            put("text", text)
            if (allMatched.isNotEmpty()) {
                val kwArr = JSONArray()
                for (k in allMatched) kwArr.put(k)
                put("matchedKeywords", kwArr)
            }
        }
        segments.add(segObj)

        val nowMs = System.currentTimeMillis()
        if (urgentHits.isNotEmpty()) {
            val title = "紧急信号：${urgentHits.take(3).joinToString(" / ")}"
            recordAndNotifyAlert(
                elapsedSec = elapsedSec,
                level = "urgent",
                source = "keyword",
                title = title,
                snippet = text.take(110),
                keywords = urgentHits.take(5),
            )
        } else if (importantHits.isNotEmpty() && (nowMs - lastNormalAlertMs) >= NORMAL_ALERT_COOLDOWN_MS) {
            lastNormalAlertMs = nowMs
            val title = "重点词命中：${importantHits.take(3).joinToString(" / ")}"
            recordAndNotifyAlert(
                elapsedSec = elapsedSec,
                level = "important",
                source = "keyword",
                title = title,
                snippet = text.take(110),
                keywords = importantHits.take(5),
            )
        }

        // 二级：手机息屏状态下也支持 AI 滑动窗口语义巡检（发现隐性重点/定理/隐性作业立刻震动拍你）
        if (cfg.llmEnabled && cfg.llmBaseUrl.isNotEmpty() && cfg.llmModel.isNotEmpty()) {
            val newSegs = segments.drop(lastAiInspectedCount)
            val newText = newSegs.joinToString("\n") { it.optString("text") }
            if (newText.length >= AI_INSPECT_MIN_CHARS && (nowMs - lastAiInspectMs) >= AI_INSPECT_INTERVAL_MS) {
                lastAiInspectMs = nowMs
                lastAiInspectedCount = segments.size
                runNativeAiWindowCheck(cfg, newText, elapsedSec)
            }
        }
    }

    private fun recordAndNotifyAlert(
        elapsedSec: Int,
        level: String,
        source: String,
        title: String,
        snippet: String,
        keywords: List<String> = emptyList(),
    ) {
        val alertObj = JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("elapsedSec", elapsedSec)
            put("createdAt", isoNow())
            put("level", level)
            put("source", source)
            put("title", title)
            put("snippet", snippet)
            if (keywords.isNotEmpty()) {
                val arr = JSONArray()
                for (k in keywords) arr.put(k)
                put("keywords", arr)
            }
        }
        alerts.add(0, alertObj)

        val isUrgent = level == "urgent"
        val notifTitle = if (isUrgent) {
            "🚨 $citizenName 急拍了拍你 · $title"
        } else {
            "⚡ $citizenName 划了个重点 · $title"
        }
        postSilentVibrateAlert(this, notifTitle, snippet, isUrgent)
    }

    private fun runNativeAiWindowCheck(cfg: ListenConfig, recentText: String, elapsedSec: Int) {
        try {
            val base = cfg.llmBaseUrl.trimEnd('/')
            val url = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
            val sys = """
                你是 Terra 拓荒主城的“水课代听哨兵”，正在帮学生旁听《${cfg.courseTitle}》。
                严格只输出一个 JSON 对象：
                {"hasAlert":boolean,"level":"urgent"|"important","title":"16字以内重点标题","snippet":"50字以内提醒理由","updatedOutline":"180字以内本课增量大纲"}
                闲聊/铺垫必须返回 hasAlert=false；仅核心定理/考点/易错点/点名/作业才返回 hasAlert=true。
            """.trimIndent()
            val userMsg = buildString {
                if (cfg.customKeywords.isNotEmpty()) {
                    append("特别关注：${cfg.customKeywords.joinToString("、")}\n")
                }
                if (rollingOutline.isNotEmpty()) {
                    append("此前大纲：$rollingOutline\n")
                }
                append("最近课堂原话：\n${recentText.take(2000)}")
            }

            val payload = JSONObject().apply {
                put("model", cfg.llmModel)
                put("temperature", 0.35)
                put("max_tokens", 360)
                if (base.contains("api.deepseek.com", ignoreCase = true)) {
                    put("thinking", JSONObject().put("type", "disabled"))
                }
                val msgs = JSONArray()
                msgs.put(JSONObject().put("role", "system").put("content", sys))
                msgs.put(JSONObject().put("role", "user").put("content", userMsg))
                put("messages", msgs)
            }

            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 15_000
                readTimeout = 25_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                if (cfg.llmApiKey.isNotEmpty()) {
                    setRequestProperty("Authorization", "Bearer ${cfg.llmApiKey}")
                }
            }
            conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            if (conn.responseCode !in 200..299) {
                conn.disconnect()
                return
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()

            val root = JSONObject(body)
            val content = root.optJSONArray("choices")
                ?.optJSONObject(0)
                ?.optJSONObject("message")
                ?.optString("content")
                .orEmpty()
            val start = content.indexOf('{')
            val end = content.lastIndexOf('}')
            if (start < 0 || end <= start) return
            val parsed = JSONObject(content.substring(start, end + 1))
            val nextOutline = parsed.optString("updatedOutline", "").trim()
            if (nextOutline.isNotEmpty()) {
                rollingOutline = nextOutline.take(300)
            }
            if (parsed.optBoolean("hasAlert", false)) {
                val lvl = if (parsed.optString("level") == "urgent") "urgent" else "important"
                val nowMs = System.currentTimeMillis()
                if (lvl == "urgent" || (nowMs - lastNormalAlertMs) >= NORMAL_ALERT_COOLDOWN_MS) {
                    if (lvl != "urgent") lastNormalAlertMs = nowMs
                    recordAndNotifyAlert(
                        elapsedSec = elapsedSec,
                        level = lvl,
                        source = "ai",
                        title = parsed.optString("title", "AI 语义重点").take(24),
                        snippet = parsed.optString("snippet", "").take(90),
                    )
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "runNativeAiWindowCheck skipped: ${t.message}")
        }
    }

    private fun uploadWavToAsr(cfg: ListenConfig, wavBytes: ByteArray): String {
        if (cfg.asrEndpoint.isEmpty()) {
            throw IllegalStateException("未配置云端 ASR 接口地址")
        }
        val boundary = "----TerraAsrBoundary${System.currentTimeMillis()}"
        val conn = (URL(cfg.asrEndpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 35_000
            doOutput = true
            setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            if (cfg.asrApiKey.isNotEmpty()) {
                setRequestProperty("Authorization", "Bearer ${cfg.asrApiKey}")
            }
        }

        DataOutputStream(conn.outputStream).use { out ->
            if (cfg.asrModel.isNotEmpty()) {
                out.writeBytes("--$boundary\r\n")
                out.writeBytes("Content-Disposition: form-data; name=\"model\"\r\n\r\n")
                out.write(cfg.asrModel.toByteArray(Charsets.UTF_8))
                out.writeBytes("\r\n")
            }
            if (cfg.asrPreset == "openai_compat") {
                out.writeBytes("--$boundary\r\n")
                out.writeBytes("Content-Disposition: form-data; name=\"language\"\r\n\r\n")
                out.writeBytes("zh\r\n")
            }
            out.writeBytes("--$boundary\r\n")
            out.writeBytes("Content-Disposition: form-data; name=\"file\"; filename=\"terra_chunk.wav\"\r\n")
            out.writeBytes("Content-Type: audio/wav\r\n\r\n")
            out.write(wavBytes)
            out.writeBytes("\r\n--$boundary--\r\n")
            out.flush()
        }

        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val respText = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        conn.disconnect()
        if (code !in 200..299) {
            throw IllegalStateException("ASR HTTP $code: ${respText.take(120)}")
        }

        val raw = try {
            val json = JSONObject(respText)
            json.optString("text", "")
                .ifEmpty { json.optJSONObject("data")?.optString("text", "").orEmpty() }
                .ifEmpty { json.optString("result", "") }
        } catch (_: Throwable) {
            respText
        }

        val cleaned = raw
            .replace(Regex("<\\|[^|>]+\\|>"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (cleaned.length < 2 || cleaned in HALLUCINATIONS) return ""
        return cleaned
    }

    private fun encodePcm16ToWav(pcm: ShortArray, sampleRate: Int): ByteArray {
        val dataSize = pcm.size * 2
        val out = ByteArrayOutputStream(44 + dataSize)
        fun writeIntLE(v: Int) {
            out.write(v and 0xff)
            out.write((v shr 8) and 0xff)
            out.write((v shr 16) and 0xff)
            out.write((v shr 24) and 0xff)
        }
        fun writeShortLE(v: Int) {
            out.write(v and 0xff)
            out.write((v shr 8) and 0xff)
        }
        out.write("RIFF".toByteArray(Charsets.US_ASCII))
        writeIntLE(36 + dataSize)
        out.write("WAVE".toByteArray(Charsets.US_ASCII))
        out.write("fmt ".toByteArray(Charsets.US_ASCII))
        writeIntLE(16)
        writeShortLE(1)
        writeShortLE(1)
        writeIntLE(sampleRate)
        writeIntLE(sampleRate * 2)
        writeShortLE(2)
        writeShortLE(16)
        out.write("data".toByteArray(Charsets.US_ASCII))
        writeIntLE(dataSize)
        for (s in pcm) {
            val v = s.toInt()
            out.write(v and 0xff)
            out.write((v shr 8) and 0xff)
        }
        return out.toByteArray()
    }

    private fun buildOngoingNotification(subtitle: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            32001,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ONGOING_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("🎙️ $citizenName 正在水课代听")
            .setContentText(subtitle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(pi)
            .build()
    }

    private fun updateOngoingNotification(subtitle: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        try {
            nm.notify(ONGOING_NOTIFICATION_ID, buildOngoingNotification(subtitle))
        } catch (_: Throwable) {
        }
    }

    private fun currentElapsedSec(): Int {
        if (startedAtMs <= 0L) return 0
        val now = System.currentTimeMillis()
        val pausedNow = if (isPaused && pauseStartedAtMs > 0L) (now - pauseStartedAtMs) else 0L
        return ((now - startedAtMs - pausedAccumMs - pausedNow).coerceAtLeast(0L) / 1000L).toInt()
    }

    private fun formatClock(sec: Int): String {
        val s = sec.coerceAtLeast(0)
        return String.format(Locale.US, "%02d:%02d", s / 60, s % 60)
    }

    private fun isoNow(): String {
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(Date())
    }

    private fun parseConfig(rawJson: String): ListenConfig {
        val obj = try {
            JSONObject(rawJson)
        } catch (_: Throwable) {
            JSONObject()
        }
        fun parseStringList(key: String): List<String> {
            val arr = obj.optJSONArray(key) ?: return emptyList()
            val list = mutableListOf<String>()
            for (i in 0 until arr.length()) {
                val item = arr.optString(i).trim()
                if (item.isNotEmpty()) list.add(item)
            }
            return list
        }
        return ListenConfig(
            courseTitle = obj.optString("courseTitle", "水课代听").ifBlank { "水课代听" },
            citizenName = obj.optString("citizenName", "Pammy").ifBlank { "Pammy" },
            asrEndpoint = obj.optString("asrEndpoint", "").trim(),
            asrApiKey = obj.optString("asrApiKey", "").trim(),
            asrModel = obj.optString("asrModel", "").trim(),
            asrPreset = obj.optString("asrPreset", "siliconflow").trim(),
            llmBaseUrl = obj.optString("llmBaseUrl", "").trim(),
            llmApiKey = obj.optString("llmApiKey", "").trim(),
            llmModel = obj.optString("llmModel", "").trim(),
            llmEnabled = obj.optBoolean("llmEnabled", false),
            urgentKeywords = parseStringList("urgentKeywords"),
            customKeywords = parseStringList("customKeywords"),
            chunkSeconds = obj.optInt("chunkSeconds", 22).coerceIn(12, 35),
            vibrateOnly = obj.optBoolean("vibrateOnly", true),
        )
    }

    private fun acquireWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            if (wakeLock?.isHeld == true) return
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Terra:LectureListenWakeLock").apply {
                setReferenceCounted(false)
                acquire(3 * 60 * 60 * 1000L) // 最长 3 小时自动释放保护
            }
        } catch (t: Throwable) {
            Log.w(TAG, "acquireWakeLock warning", t)
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Throwable) {
        }
        wakeLock = null
    }

    override fun onDestroy() {
        stopRequested = true
        isRunning = false
        releaseWakeLock()
        try {
            networkExecutor.shutdownNow()
        } catch (_: Throwable) {
        }
        super.onDestroy()
    }
}
