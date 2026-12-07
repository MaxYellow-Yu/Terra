package com.terra.pioneer.focusguard

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.CountDownTimer
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Android 原生全屏置顶半透明「10 秒呼吸减速带」悬浮窗（SYSTEM_ALERT_WINDOW）：
 * - 展示当前专注任务锚点、4 秒吸气 / 6 秒呼气呼吸圆环与 10 秒柔光倒计时；
 * - 提供「回到工作台」与「仍要进入」两个自主选项，零羞辱、尊重自主决策。
 */
class BreathingOverlayController(private val context: Context) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val windowManager =
        context.getSystemService(Context.WINDOW_SERVICE) as WindowManager

    private var rootView: View? = null
    private var timer: CountDownTimer? = null
    private var breathAnimator: ValueAnimator? = null

    @Volatile
    var isShowing: Boolean = false
        private set

    fun isActuallyShowing(): Boolean {
        val v = rootView
        return isShowing && v != null && v.isAttachedToWindow
    }

    fun show(
        anchorTitle: String,
        targetLabel: String,
        onReturnToWorkbench: () -> Unit,
        onProceedAnyway: () -> Unit,
        onShowFailed: (() -> Unit)? = null,
    ) {
        mainHandler.post {
            dismissInternal()

            val container = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setBackgroundColor(Color.parseColor("#E6070B16"))
                setPadding(dp(28), dp(48), dp(28), dp(48))
            }

            val badge = TextView(context).apply {
                text = "✦ 10 秒呼吸减速带 · TERRA"
                setTextColor(Color.parseColor("#7DD3FC"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                gravity = Gravity.CENTER
            }

            val titleView = TextView(context).apply {
                text = "你正在专注：$anchorTitle"
                setTextColor(Color.parseColor("#F4EFE6"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
                gravity = Gravity.CENTER
                setPadding(0, dp(12), 0, dp(6))
            }

            val subView = TextView(context).apply {
                text = "即将切换至 $targetLabel · 先深呼吸一次，再决定是否离开"
                setTextColor(Color.parseColor("#94A3B8"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                gravity = Gravity.CENTER
            }

            val ringView = BreathingRingView(context).apply {
                layoutParams = LinearLayout.LayoutParams(dp(188), dp(188)).apply {
                    topMargin = dp(28)
                    bottomMargin = dp(18)
                }
            }

            val countdownText = TextView(context).apply {
                text = "吸气... 10s"
                setTextColor(Color.parseColor("#E0F2FE"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                gravity = Gravity.CENTER
            }

            val btnRow = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    topMargin = dp(28)
                }
            }

            val returnBtn = Button(context).apply {
                text = "回到工作台"
                setTextColor(Color.parseColor("#070B16"))
                background = roundedDrawable("#38BDF8", dp(14).toFloat())
                setPadding(dp(22), dp(12), dp(22), dp(12))
                setOnClickListener {
                    dismissInternal()
                    onReturnToWorkbench()
                }
            }

            val proceedBtn = Button(context).apply {
                text = "仍要进入 (10s)"
                isEnabled = false
                alpha = 0.45f
                setTextColor(Color.parseColor("#F4EFE6"))
                background = roundedDrawable("#1E293B", dp(14).toFloat())
                setPadding(dp(20), dp(12), dp(20), dp(12))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    marginStart = dp(14)
                }
                setOnClickListener {
                    dismissInternal()
                    onProceedAnyway()
                }
            }

            btnRow.addView(returnBtn)
            btnRow.addView(proceedBtn)

            container.addView(badge)
            container.addView(titleView)
            container.addView(subView)
            container.addView(ringView)
            container.addView(countdownText)
            container.addView(btnRow)

            val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            }

            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                overlayType,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
                PixelFormat.TRANSLUCENT,
            ).apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }

            container.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(v: View) {
                    isShowing = true
                }

                override fun onViewDetachedFromWindow(v: View) {
                    if (rootView === v) {
                        isShowing = false
                    }
                }
            })

            try {
                windowManager.addView(container, params)
                rootView = container
                isShowing = true
            } catch (t: Throwable) {
                android.util.Log.e("TerraBreathingOverlay", "Failed to add overlay window", t)
                rootView = null
                isShowing = false
                onShowFailed?.invoke()
                return@post
            }

            breathAnimator = ValueAnimator.ofFloat(0.65f, 1.0f).apply {
                duration = 4000L
                repeatCount = ValueAnimator.INFINITE
                repeatMode = ValueAnimator.REVERSE
                interpolator = AccelerateDecelerateInterpolator()
                addUpdateListener { anim ->
                    ringView.breathScale = anim.animatedValue as Float
                }
                start()
            }

            timer = object : CountDownTimer(10_000L, 1000L) {
                override fun onTick(millisUntilFinished: Long) {
                    val secs = ((millisUntilFinished + 999L) / 1000L).toInt()
                    val phase = if (secs > 6) "深吸气" else "缓缓呼气"
                    countdownText.text = "$phase · ${secs}s"
                    proceedBtn.text = "仍要进入 (${secs}s)"
                }

                override fun onFinish() {
                    countdownText.text = "呼吸完成 · 自主选择下一步"
                    proceedBtn.text = "仍要进入"
                    proceedBtn.isEnabled = true
                    proceedBtn.alpha = 1.0f
                }
            }.start()
        }
    }

    fun dismiss() {
        mainHandler.post { dismissInternal() }
    }

    private fun dismissInternal() {
        timer?.cancel()
        timer = null
        breathAnimator?.cancel()
        breathAnimator = null
        rootView?.let { view ->
            try {
                windowManager.removeView(view)
            } catch (_: Throwable) {
            }
        }
        rootView = null
        isShowing = false
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics,
        ).toInt()

    private fun roundedDrawable(hex: String, radius: Float): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(hex))
            cornerRadius = radius
        }

    private class BreathingRingView(context: Context) : View(context) {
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
