package com.terra.pioneer.focusguard

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.CountDownTimer
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * 《拓荒 / Terra》Android 100% 实色不透明「防推荐流帷幕」悬浮窗控制器：
 *
 * - 支持两种形态：
 *   1. PARTIAL_FEED（局部实色帷幕）：精确贴合推荐流区域 [bounds.top, bounds.bottom]，
 *      顶部搜索/Tab 栏与底部导航栏完全外露且原生可点，推荐区 100% 不透明遮死且吞掉触摸滑动；
 *   2. FULLSCREEN_SHORT_VIDEO / FULLSCREEN_WECHAT_CHANNELS（全屏实色帷幕）：
 *      覆盖全屏 + 申请瞬态音频焦点强制暂停/静音底层短视频。
 * - 支持两种交互模式：
 *   1. 常规拦截（requireBreathing = false）：即时展示操作按钮（退出/返回 与 有意识放行）；
 *   2. 放行到期（requireBreathing = true）：展示与专注防干扰一致的「10 秒呼吸光环倒计时」，
 *      「收工退出 / 返回」随时可点，「再放行」按钮需完成 10 秒深呼吸后解锁。
 */
class FeedCurtainOverlayController(private val context: Context) {

    enum class CurtainMode {
        PARTIAL_FEED,
        FULLSCREEN_SHORT_VIDEO,
        FULLSCREEN_WECHAT_CHANNELS,
    }

    data class ShowSpec(
        val appKey: String,
        val mode: CurtainMode,
        val bounds: Rect?,
        val badgeText: String,
        val titleText: String,
        val subtitleText: String,
        val primaryButtonText: String,
        val secondaryButtonText: String,
        val tertiaryButtonText: String? = null,
        val requireBreathing: Boolean = false,
        val pauseAudio: Boolean = false,
        val onPrimaryAction: () -> Unit,
        val onSecondaryAction: () -> Unit,
        val onTertiaryAction: (() -> Unit)? = null,
    )

    companion object {
        private const val TAG = "TerraFeedCurtainUI"
        private const val BREATHING_DURATION_MS = 10_000L
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val windowManager =
        context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val audioManager =
        context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

    private val stateLock = Any()
    private var rootView: View? = null
    private var currentParams: WindowManager.LayoutParams? = null
    private var activeSignature: String? = null
    private var activeBounds: Rect? = null
    private var timer: CountDownTimer? = null
    private var breathAnimator: ValueAnimator? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var hasAudioFocus: Boolean = false
    private var generation: Long = 0L

    @Volatile
    var isShowing: Boolean = false
        private set

    @Volatile
    var currentAppKey: String? = null
        private set

    @Volatile
    var currentMode: CurtainMode? = null
        private set

    fun showOrUpdate(spec: ShowSpec) {
        val signature = buildSignature(spec)
        val normalizedBounds = spec.bounds?.let { Rect(it) }

        synchronized(stateLock) {
            if (isShowing && activeSignature == signature && rootView != null) {
                // 同页面同模式：仅在局部帷幕坐标变化超过阈值时平滑微调，绝不重建闪烁
                if (spec.mode == CurtainMode.PARTIAL_FEED && normalizedBounds != null) {
                    val prev = activeBounds
                    val changed = prev == null ||
                        kotlin.math.abs(prev.top - normalizedBounds.top) > 14 ||
                        kotlin.math.abs(prev.bottom - normalizedBounds.bottom) > 14
                    if (changed) {
                        activeBounds = Rect(normalizedBounds)
                        mainHandler.post { updatePartialLayout(normalizedBounds) }
                    }
                }
                return
            }
            generation += 1L
        }

        val myGen = synchronized(stateLock) { generation }
        mainHandler.post {
            val stale = synchronized(stateLock) { myGen != generation }
            if (stale) return@post

            dismissViewsOnly(releaseAudio = !spec.pauseAudio)
            attachCurtainView(spec, normalizedBounds, signature, myGen)
        }
    }

    fun dismiss() {
        synchronized(stateLock) {
            generation += 1L
            isShowing = false
            activeSignature = null
            activeBounds = null
            currentAppKey = null
            currentMode = null
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            dismissViewsOnly(releaseAudio = true)
        } else {
            mainHandler.post { dismissViewsOnly(releaseAudio = true) }
        }
    }

    private fun buildSignature(spec: ShowSpec): String =
        "${spec.appKey}|${spec.mode.name}|${spec.requireBreathing}|${spec.titleText}|${spec.secondaryButtonText}"

    private fun attachCurtainView(
        spec: ShowSpec,
        bounds: Rect?,
        signature: String,
        myGen: Long,
    ) {
        val isPartial = spec.mode == CurtainMode.PARTIAL_FEED && bounds != null
        val bgHex = if (isPartial) "#0B101D" else "#070B16"
        val isCompactPartial = isPartial && bounds != null && bounds.height() < dp(470)

        val container = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            // 100% 实色不透明，彻底杜绝封面图与标题透出
            setBackgroundColor(Color.parseColor(bgHex))
            setPadding(
                dp(26),
                dp(if (isCompactPartial) 18 else 32),
                dp(26),
                dp(if (isCompactPartial) 18 else 32),
            )
            isClickable = true
            isFocusable = false
        }

        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor(if (spec.requireBreathing) "#0F172A" else "#101829"))
                cornerRadius = dp(22).toFloat()
                setStroke(
                    dp(1),
                    Color.parseColor(if (spec.requireBreathing) "#38BDF8" else "#334155"),
                )
            }
            setPadding(
                dp(22),
                dp(if (isCompactPartial) 18 else 26),
                dp(22),
                dp(if (isCompactPartial) 18 else 24),
            )
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        val badgeView = TextView(context).apply {
            text = spec.badgeText
            setTextColor(
                Color.parseColor(if (spec.requireBreathing) "#7DD3FC" else "#FCD34D"),
            )
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }

        val titleView = TextView(context).apply {
            text = spec.titleText
            setTextColor(Color.parseColor("#F4EFE6"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (isCompactPartial) 18f else 20f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, dp(6))
        }

        val subView = TextView(context).apply {
            text = spec.subtitleText
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            gravity = Gravity.CENTER
            setLineSpacing(dp(3).toFloat(), 1f)
        }

        card.addView(badgeView)
        card.addView(titleView)
        card.addView(subView)

        var ringView: CurtainBreathingRingView? = null
        var countdownView: TextView? = null

        if (spec.requireBreathing) {
            val ringSize = dp(if (isCompactPartial) 128 else if (isPartial) 152 else 184)
            ringView = CurtainBreathingRingView(context).apply {
                layoutParams = LinearLayout.LayoutParams(ringSize, ringSize).apply {
                    topMargin = dp(if (isCompactPartial) 14 else 22)
                    bottomMargin = dp(if (isCompactPartial) 10 else 14)
                }
            }
            countdownView = TextView(context).apply {
                text = "深吸气 · 10s"
                setTextColor(Color.parseColor("#E0F2FE"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
            }
            card.addView(ringView)
            card.addView(countdownView)
        }

        val primaryBtn = Button(context).apply {
            text = spec.primaryButtonText
            isAllCaps = false
            setTextColor(Color.parseColor("#070B16"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            background = roundedDrawable("#38BDF8", dp(14).toFloat())
            setPadding(dp(20), dp(12), dp(20), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(if (isCompactPartial) 16 else 24)
            }
            setOnClickListener {
                dismiss()
                spec.onPrimaryAction()
            }
        }

        val secondaryBtn = Button(context).apply {
            text = if (spec.requireBreathing) "${spec.secondaryButtonText} (10s)" else spec.secondaryButtonText
            isAllCaps = false
            isEnabled = !spec.requireBreathing
            alpha = if (spec.requireBreathing) 0.45f else 1.0f
            setTextColor(Color.parseColor("#E2E8F0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            background = roundedDrawable("#1E293B", dp(14).toFloat(), "#334155")
            setPadding(dp(18), dp(11), dp(18), dp(11))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(10)
            }
            setOnClickListener {
                dismiss()
                spec.onSecondaryAction()
            }
        }

        card.addView(primaryBtn)
        card.addView(secondaryBtn)

        if (!spec.tertiaryButtonText.isNullOrBlank() && spec.onTertiaryAction != null) {
            val tertiaryView = TextView(context).apply {
                text = spec.tertiaryButtonText
                setTextColor(Color.parseColor("#7DD3FC"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                gravity = Gravity.CENTER
                setPadding(dp(12), dp(12), dp(12), dp(4))
                setOnClickListener {
                    dismiss()
                    spec.onTertiaryAction.invoke()
                }
            }
            card.addView(tertiaryView)
        }

        container.addView(card)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = if (isPartial && bounds != null) {
            WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                bounds.height(),
                overlayType,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.OPAQUE,
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = 0
                y = bounds.top
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
        } else {
            WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                overlayType,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
                PixelFormat.OPAQUE,
            ).apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
        }

        container.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {
                if (isPartial && bounds != null) {
                    // 自校准部分 ROM（如 HarmonyOS / MIUI）可能对 y 叠加的状态栏偏移，确保像素级精准贴合推荐区
                    v.post {
                        calibratePartialPosition(v, bounds.top)
                    }
                }
            }

            override fun onViewDetachedFromWindow(v: View) {
                synchronized(stateLock) {
                    if (rootView === v) {
                        rootView = null
                        currentParams = null
                        isShowing = false
                        activeSignature = null
                        activeBounds = null
                        currentAppKey = null
                        currentMode = null
                    }
                }
            }
        })

        try {
            windowManager.addView(container, params)
            synchronized(stateLock) {
                if (myGen != generation) {
                    try {
                        windowManager.removeView(container)
                    } catch (_: Throwable) {
                    }
                    return
                }
                rootView = container
                currentParams = params
                activeSignature = signature
                activeBounds = bounds?.let { Rect(it) }
                currentAppKey = spec.appKey
                currentMode = spec.mode
                isShowing = true
            }
            if (spec.pauseAudio) {
                requestTransientAudioPause()
            } else {
                abandonAudioPause()
            }
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to add feed curtain overlay", t)
            synchronized(stateLock) {
                rootView = null
                currentParams = null
                isShowing = false
                activeSignature = null
                activeBounds = null
                currentAppKey = null
                currentMode = null
            }
            return
        }

        if (spec.requireBreathing && ringView != null && countdownView != null) {
            val targetRing = ringView
            val targetCountdown = countdownView
            breathAnimator = ValueAnimator.ofFloat(0.65f, 1.0f).apply {
                duration = 4000L
                repeatCount = ValueAnimator.INFINITE
                repeatMode = ValueAnimator.REVERSE
                interpolator = AccelerateDecelerateInterpolator()
                addUpdateListener { anim ->
                    targetRing.breathScale = anim.animatedValue as Float
                }
                start()
            }

            timer = object : CountDownTimer(BREATHING_DURATION_MS, 1000L) {
                override fun onTick(millisUntilFinished: Long) {
                    val secs = ((millisUntilFinished + 999L) / 1000L).toInt()
                    val phase = if (secs > 6) "深吸气" else "缓缓呼气"
                    targetCountdown.text = "$phase · ${secs}s"
                    secondaryBtn.text = "${spec.secondaryButtonText} (${secs}s)"
                }

                override fun onFinish() {
                    targetCountdown.text = "呼吸完成 · 自主决定下一步"
                    secondaryBtn.text = spec.secondaryButtonText
                    secondaryBtn.isEnabled = true
                    secondaryBtn.alpha = 1.0f
                }
            }.start()
        }
    }

    private fun calibratePartialPosition(view: View, desiredTopY: Int) {
        val params = synchronized(stateLock) {
            if (rootView !== view) return
            currentParams
        } ?: return
        val loc = IntArray(2)
        view.getLocationOnScreen(loc)
        val deltaY = loc[1] - desiredTopY
        if (kotlin.math.abs(deltaY) in 4..260) {
            params.y = (params.y - deltaY).coerceAtLeast(0)
            try {
                windowManager.updateViewLayout(view, params)
            } catch (_: Throwable) {
            }
        }
    }

    private fun updatePartialLayout(bounds: Rect) {
        val view = synchronized(stateLock) { rootView } ?: return
        val params = synchronized(stateLock) { currentParams } ?: return
        if (currentMode != CurtainMode.PARTIAL_FEED) return
        params.y = bounds.top
        params.height = bounds.height()
        try {
            windowManager.updateViewLayout(view, params)
            view.post { calibratePartialPosition(view, bounds.top) }
        } catch (_: Throwable) {
        }
    }

    private fun dismissViewsOnly(releaseAudio: Boolean) {
        timer?.cancel()
        timer = null
        breathAnimator?.cancel()
        breathAnimator = null
        val viewToRemove = synchronized(stateLock) {
            val v = rootView
            rootView = null
            currentParams = null
            v
        }
        viewToRemove?.let { view ->
            try {
                windowManager.removeView(view)
            } catch (_: Throwable) {
            }
        }
        if (releaseAudio) {
            abandonAudioPause()
        }
    }

    private fun requestTransientAudioPause() {
        val am = audioManager ?: return
        if (hasAudioFocus) return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build(),
                    )
                    .setOnAudioFocusChangeListener { }
                    .build()
                audioFocusRequest = req
                am.requestAudioFocus(req)
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(
                    null,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE,
                )
            }
            hasAudioFocus = true
        } catch (t: Throwable) {
            Log.w(TAG, "requestTransientAudioPause warning", t)
        }
    }

    private fun abandonAudioPause() {
        val am = audioManager ?: return
        if (!hasAudioFocus) return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest?.let { am.abandonAudioFocusRequest(it) }
                audioFocusRequest = null
            } else {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(null)
            }
        } catch (_: Throwable) {
        }
        hasAudioFocus = false
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics,
        ).toInt()

    private fun roundedDrawable(
        fillHex: String,
        radius: Float,
        strokeHex: String? = null,
    ): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = radius
            if (strokeHex != null) {
                setStroke(dp(1), Color.parseColor(strokeHex))
            }
        }

    private class CurtainBreathingRingView(context: Context) : View(context) {
        var breathScale: Float = 0.7f
            set(value) {
                field = value
                invalidate()
            }

        private val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#3338BDF8")
            style = Paint.Style.FILL
        }
        private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#38BDF8")
            style = Paint.Style.STROKE
            strokeWidth = 6f
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val cx = width * 0.5f
            val cy = height * 0.5f
            val maxR = minOf(cx, cy) - 12f
            val r = maxR * breathScale
            canvas.drawCircle(cx, cy, r, haloPaint)
            canvas.drawCircle(cx, cy, r * 0.88f, ringPaint)
        }
    }
}
