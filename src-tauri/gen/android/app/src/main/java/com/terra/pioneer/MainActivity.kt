package com.terra.pioneer

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.terra.pioneer.focusguard.TerraAndroidGuardBridge

class MainActivity : TauriActivity() {
  private lateinit var guardBridge: TerraAndroidGuardBridge
  private var attachedWebView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    guardBridge = TerraAndroidGuardBridge(this)
    captureWidgetFocusIntentIfAny(intent)

    // 深空背景填充状态栏与手势导航区，并将系统栏图标设为亮色
    val deepSpaceColor = Color.parseColor("#070B16")
    window.decorView.setBackgroundColor(deepSpaceColor)
    @Suppress("DEPRECATION")
    window.statusBarColor = deepSpaceColor
    @Suppress("DEPRECATION")
    window.navigationBarColor = deepSpaceColor

    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    // 为根内容容器施加系统栏 + 挖孔屏 + 软键盘（IME）安全区边距，
    // 彻底消除状态栏重叠以及手机弹出软键盘时遮盖输入框的问题
    val contentRoot = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(contentRoot) { view, insets ->
      val safeBars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(
        safeBars.left,
        safeBars.top,
        safeBars.right,
        maxOf(safeBars.bottom, ime.bottom),
      )
      insets
    }
    ViewCompat.requestApplyInsets(contentRoot)
  }

  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    attachedWebView = webView
    webView.setBackgroundColor(Color.parseColor("#070B16"))
    webView.addJavascriptInterface(guardBridge, "TerraAndroidGuard")
    com.terra.pioneer.focusguard.LectureListenService.attachWebView(webView)
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.dispatchEvent(new Event('terra:android-resume'));",
        null,
      )
    }
  }

  override fun onNewIntent(intent: android.content.Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    captureWidgetFocusIntentIfAny(intent)
    if (intent.getBooleanExtra(
        com.terra.pioneer.focusguard.FocusGuardForegroundService.EXTRA_FROM_CLOUD_WAKEUP,
        false,
      )
    ) {
      attachedWebView?.post {
        attachedWebView?.evaluateJavascript(
          "window.dispatchEvent(new Event('terra:cloud-focus-wakeup'));",
          null,
        )
      }
    }
  }

  private fun captureWidgetFocusIntentIfAny(intent: android.content.Intent?) {
    if (intent == null) return
    val fromWidget = intent.getBooleanExtra(
      com.terra.pioneer.focusguard.TodayTasksWidgetProvider.EXTRA_WIDGET_LAUNCH_FOCUS,
      false,
    )
    if (!fromWidget) return
    val taskType = intent.getStringExtra(
      com.terra.pioneer.focusguard.TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_TYPE,
    ).orEmpty()
    val taskId = intent.getStringExtra(
      com.terra.pioneer.focusguard.TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_ID,
    ).orEmpty()
    val taskTitle = intent.getStringExtra(
      com.terra.pioneer.focusguard.TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_TITLE,
    ).orEmpty()
    if (taskId.isBlank()) return
    // 消费后清掉 extra 防止旋转屏幕或重建时重复触发
    intent.removeExtra(com.terra.pioneer.focusguard.TodayTasksWidgetProvider.EXTRA_WIDGET_LAUNCH_FOCUS)
    if (::guardBridge.isInitialized) {
      guardBridge.setPendingWidgetFocus(taskType, taskId, taskTitle)
    }
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.dispatchEvent(new Event('terra:widget-start-focus'));",
        null,
      )
    }
  }

  override fun onResume() {
    super.onResume()
    // 第一时间通知护航服务 Terra 已处于前台：立刻撤掉任何残留/排队中的呼吸遮罩，杜绝切回 Terra 后误弹
    com.terra.pioneer.focusguard.FocusGuardForegroundService.onTerraForegroundChanged(true)
    if (::guardBridge.isInitialized) {
      guardBridge.reapplyKeepScreenOnIfNeeded()
    }
    // 从系统授权页返回、跨端专注唤起或息屏唤醒后，主动通知前端立即刷新云端状态、权限与专注计时
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.dispatchEvent(new Event('terra:android-resume'));",
        null,
      )
    }
  }

  override fun onPause() {
    com.terra.pioneer.focusguard.FocusGuardForegroundService.onTerraForegroundChanged(false)
    super.onPause()
  }

  override fun onDestroy() {
    com.terra.pioneer.focusguard.FocusGuardForegroundService.onTerraForegroundChanged(false)
    if (::guardBridge.isInitialized) {
      guardBridge.dispose()
    }
    com.terra.pioneer.focusguard.LectureListenService.attachWebView(null)
    attachedWebView = null
    super.onDestroy()
  }
}
