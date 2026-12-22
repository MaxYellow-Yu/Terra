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
 * 《拓荒 / Terra》Android 100% 实色不透明「原生融合防推荐流帷幕」悬浮窗控制器：
 *
 * - 视觉融合：支持传入与宿主 App 完全一致的背景色、文字色与点缀色（如浅色 B站纯白+粉、深色小红书暖炭黑+红、微信深色+绿），
 *   消除“打补丁”违和感，仿佛应用原生自带的极简无推荐首页；
 * - 精准贴合：局部帷幕严格贴合顶栏与底栏分割线，0 像素漏缝，且附加 getLocationOnScreen 1px 级自校准；
 * - 到期缓冲：放行到期时展示与专注防干扰一致的 10 秒呼吸光环倒计时。
 */
class FeedCurtainOverlayController(private val context: Context) {

    enum class CurtainMode {
        PARTIAL_FEED,
        FULLSCREEN_SHORT_VIDEO,
        FULLSCREEN_WECHAT_CHANNELS,
    }

    data class CurtainTheme(
        val canvasColor: Int,
        val badgeBgColor: Int,
        val badgeTextColor: Int,
        val titleColor: Int,
        val subtitleColor: Int,
        val primaryBtnBgColor: Int,
        val primaryBtnTextColor: Int,
        val secondaryBtnBgColor: Int,
        val secondaryBtnTextColor: Int,
        val secondaryBtnStrokeColor: Int,
        val tertiaryTextColor: Int,
        val ringStrokeColor: Int,
        val ringHaloColor: Int,
        val countdownTextColor: Int,
    )

    data class ShowSpec(
        val appKey: String,
        val mode: CurtainMode,
        val bounds: Rect?,
        val theme: CurtainTheme,
        val badgeText: String,
        val titleText: String,
        val subtitleText: String,
        val primaryButtonText: String,
        val secondaryButtonText: String? = null,
        val tertiaryButtonText: String? = null,
        val requireBreathing: Boolean = false,
        val pauseAudio: Boolean = false,
        val onPrimaryAction: () -> Unit,
        val onSecondaryAction: (() -> Unit)? = null,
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
                if (spec.mode == CurtainMode.PARTIAL_FEED && normalizedBounds != null) {
                    val prev = activeBounds
                    val changed = prev == null ||
                        kotlin.math.abs(prev.top - normalizedBounds.top) > 4 ||
                        kotlin.math.abs(prev.bottom - normalizedBounds.bottom) > 4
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
        "${spec.appKey}|${spec.mode.name}|${spec.requireBreathing}|${spec.theme.canvasColor}|${spec.theme.primaryBtnBgColor}|${spec.titleText}|${spec.secondaryButtonText}"

    private fun attachCurtainView(
        spec: ShowSpec,
        bounds: Rect?,
        signature: String,
        myGen: Long,
    ) {
        val isPartial = spec.mode == CurtainMode.PARTIAL_FEED && bounds != null
        val isCompactPartial = isPartial && bounds.height() < dp(470)
        val theme = spec.theme

        // 100% 实色不透明，直接使用宿主 App 原生底色，无边框补丁感
        val container = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(theme.canvasColor)
            setPadding(
                dp(32),
                dp(if (isCompactPartial) 20 else 36),
                dp(32),
                dp(if (isCompactPartial) 20 else 36),
            )
            isClickable = true
            isFocusable = false
        }

        val contentColumn = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        val badgeView = TextView(context).apply {
            text = spec.badgeText
            setTextColor(theme.badgeTextColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = roundedColorDrawable(theme.badgeBgColor, dp(999).toFloat())
            setPadding(dp(12), dp(5), dp(12), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        val titleView = TextView(context).apply {
            text = spec.titleText
            setTextColor(theme.titleColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (isCompactPartial) 18f else 20f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, dp(8))
        }

        val subView = TextView(context).apply {
            text = spec.subtitleText
            setTextColor(theme.subtitleColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            gravity = Gravity.CENTER
            setLineSpacing(dp(3).toFloat(), 1f)
        }

        contentColumn.addView(badgeView)
        contentColumn.addView(titleView)
        contentColumn.addView(subView)

        var ringView: CurtainBreathingRingView? = null
        var countdownView: TextView? = null

        if (spec.requireBreathing) {
            val ringSize = dp(if (isCompactPartial) 130 else if (isPartial) 156 else 184)
            ringView = CurtainBreathingRingView(
                context = context,
                strokeColor = theme.ringStrokeColor,
                haloColor = theme.ringHaloColor,
            ).apply {
                layoutParams = LinearLayout.LayoutParams(ringSize, ringSize).apply {
                    topMargin = dp(if (isCompactPartial) 16 else 24)
                    bottomMargin = dp(if (isCompactPartial) 10 else 14)
                }
            }
            countdownView = TextView(context).apply {
                text = "深吸气 · 10s"
                setTextColor(theme.countdownTextColor)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
            }
            contentColumn.addView(ringView)
            contentColumn.addView(countdownView)
        }

        val btnMaxWidth = dp(280)

        val primaryBtn = Button(context).apply {
            text = spec.primaryButtonText
            isAllCaps = false
            stateListAnimator = null
            elevation = 0f
            setTextColor(theme.primaryBtnTextColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            background = roundedColorDrawable(theme.primaryBtnBgColor, dp(22).toFloat())
            setPadding(dp(20), dp(12), dp(20), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                btnMaxWidth,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(if (isCompactPartial) 20 else 28)
            }
            setOnClickListener {
                dismiss()
                spec.onPrimaryAction()
            }
        }

        val secondaryBtn: Button? = if (!spec.secondaryButtonText.isNullOrBlank() && spec.onSecondaryAction != null) {
            Button(context).apply {
                text = if (spec.requireBreathing) "${spec.secondaryButtonText} (10s)" else spec.secondaryButtonText
                isAllCaps = false
                stateListAnimator = null
                elevation = 0f
                isEnabled = !spec.requireBreathing
                alpha = if (spec.requireBreathing) 0.45f else 1.0f
                setTextColor(theme.secondaryBtnTextColor)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                background = roundedColorDrawable(
                    theme.secondaryBtnBgColor,
                    dp(22).toFloat(),
                    theme.secondaryBtnStrokeColor,
                )
                setPadding(dp(18), dp(11), dp(18), dp(11))
                layoutParams = LinearLayout.LayoutParams(
                    btnMaxWidth,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    topMargin = dp(10)
                }
                setOnClickListener {
                    dismiss()
                    spec.onSecondaryAction.invoke()
                }
            }
        } else {
            null
        }

        contentColumn.addView(primaryBtn)
        secondaryBtn?.let { contentColumn.addView(it) }

        if (!spec.tertiaryButtonText.isNullOrBlank() && spec.onTertiaryAction != null) {
            val tertiaryView = TextView(context).apply {
                text = spec.tertiaryButtonText
                setTextColor(theme.tertiaryTextColor)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                gravity = Gravity.CENTER
                setPadding(dp(12), dp(14), dp(12), dp(4))
                setOnClickListener {
                    dismiss()
                    spec.onTertiaryAction.invoke()
                }
            }
            contentColumn.addView(tertiaryView)
        }

        container.addView(contentColumn)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = if (isPartial) {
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
                if (isPartial) {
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
                    if (secondaryBtn != null && !spec.secondaryButtonText.isNullOrBlank()) {
                        secondaryBtn.text = "${spec.secondaryButtonText} (${secs}s)"
                    }
                }

                override fun onFinish() {
                    targetCountdown.text = "呼吸完成 · 自主决定下一步"
                    if (secondaryBtn != null && !spec.secondaryButtonText.isNullOrBlank()) {
                        secondaryBtn.text = spec.secondaryButtonText
                        secondaryBtn.isEnabled = true
                        secondaryBtn.alpha = 1.0f
                    }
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
        if (kotlin.math.abs(deltaY) in 1..260) {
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

    private fun roundedColorDrawable(
        fillColor: Int,
        radius: Float,
        strokeColor: Int? = null,
    ): GradientDrawable =
        GradientDrawable().apply {
            setColor(fillColor)
            cornerRadius = radius
            if (strokeColor != null && Color.alpha(strokeColor) > 0) {
                setStroke(dp(1), strokeColor)
            }
        }

    private class CurtainBreathingRingView(
        context: Context,
        strokeColor: Int,
        haloColor: Int,
    ) : View(context) {
        var breathScale: Float = 0.7f
            set(value) {
                field = value
                invalidate()
            }

        private val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = haloColor
            style = Paint.Style.FILL
        }
        private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = strokeColor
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
