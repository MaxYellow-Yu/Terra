use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color,
    LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder,
};

pub const MINI_CAPSULE_LABEL: &str = "mini-focus";
pub const EVENT_HOTKEY_TOGGLE_FOCUS: &str = "terra://hotkey-toggle-focus";
pub const EVENT_OPEN_RETRO_LOG: &str = "terra://open-retro-log";
pub const EVENT_MINI_FOCUS_STATE: &str = "terra://mini-focus-state";
pub const EVENT_MINI_CAPSULE_ACTION: &str = "terra://mini-capsule-action";
pub const EVENT_MINI_CAPTURE_UPDATE: &str = "terra://mini-capture-update";
pub const EVENT_MINI_TAVERN_ALERT: &str = "terra://mini-tavern-alert";
pub const EVENT_AUTO_CAPTURE_SUGGESTION: &str = "terra://auto-capture-suggestion";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopCompanionConfig {
    pub minimize_to_tray_on_close: bool,
    pub auto_capture_enabled: bool,
    pub auto_capture_min_minutes: u32,
    pub work_processes: Vec<String>,
    pub work_browser_keywords: Vec<String>,
}

impl Default for DesktopCompanionConfig {
    fn default() -> Self {
        Self {
            minimize_to_tray_on_close: true,
            auto_capture_enabled: true,
            auto_capture_min_minutes: 15,
            work_processes: vec![
                "code.exe".into(),
                "cursor.exe".into(),
                "obsidian.exe".into(),
                "notion.exe".into(),
                "typora.exe".into(),
                "logseq.exe".into(),
                "winword.exe".into(),
                "excel.exe".into(),
                "powerpnt.exe".into(),
                "wps.exe".into(),
                "acrobat.exe".into(),
                "acrord32.exe".into(),
                "foxitpdfreader.exe".into(),
                "sumatrapdf.exe".into(),
                "zotero.exe".into(),
                "cajviewer.exe".into(),
                "matlab.exe".into(),
                "pycharm64.exe".into(),
                "idea64.exe".into(),
                "clion64.exe".into(),
                "devenv.exe".into(),
                "anki.exe".into(),
                "xmind.exe".into(),
                "onenote.exe".into(),
                "windowsterminal.exe".into(),
                "alacritty.exe".into(),
            ],
            work_browser_keywords: vec![
                "arxiv".into(),
                "github".into(),
                "leetcode".into(),
                "overleaf".into(),
                "stackoverflow".into(),
                "stack overflow".into(),
                "scholar".into(),
                "知网".into(),
                "万方".into(),
                "维普".into(),
                "论文".into(),
                "coursera".into(),
                "mooc".into(),
                "mdn".into(),
                "docs".into(),
                "documentation".into(),
                ".pdf".into(),
                "pdf".into(),
                "notebooklm".into(),
            ],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MiniFocusStatePayload {
    pub active: bool,
    pub anchor_title: String,
    pub phase: String,
    pub started_at: Option<String>,
    pub elapsed_seconds: u64,
    pub is_blind_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoCaptureSuggestion {
    pub id: String,
    pub process_name: String,
    pub app_label: String,
    pub duration_minutes: u32,
    pub started_at_iso: String,
    pub ended_at_iso: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoCaptureStatus {
    pub enabled: bool,
    pub threshold_minutes: u32,
    pub current_app_label: String,
    pub current_process_name: String,
    pub accumulated_seconds: u64,
    pub idle_seconds: u64,
    pub is_tracking_work_app: bool,
    pub hotkey_registered: bool,
    pub pending_suggestions: Vec<AutoCaptureSuggestion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TavernAlertPayload {
    pub title: String,
    pub body: String,
    pub at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniCapsuleSnapshot {
    pub focus_state: MiniFocusStatePayload,
    pub latest_suggestion: Option<AutoCaptureSuggestion>,
    pub tavern_alert: Option<TavernAlertPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniCapsuleActionPayload {
    pub action: String,
    pub suggestion_id: Option<String>,
}

#[derive(Debug)]
pub struct CompanionSharedState {
    pub config: DesktopCompanionConfig,
    pub focus_state: MiniFocusStatePayload,
    pub pending_suggestions: Vec<AutoCaptureSuggestion>,
    pub tavern_alert: Option<TavernAlertPayload>,
    pub current_app_label: String,
    pub current_process_name: String,
    pub accumulated_seconds: u64,
    pub idle_seconds: u64,
    pub is_tracking_work_app: bool,
    pub hotkey_registered: bool,
    pub streak_started_epoch_sec: Option<u64>,
    pub away_seconds: u64,
    pub dominant_app_label: String,
    pub dominant_process_name: String,
    pub last_emitted_at_sec: u64,
}

impl Default for CompanionSharedState {
    fn default() -> Self {
        Self {
            config: DesktopCompanionConfig::default(),
            focus_state: MiniFocusStatePayload::default(),
            pending_suggestions: Vec::new(),
            tavern_alert: None,
            current_app_label: String::new(),
            current_process_name: String::new(),
            accumulated_seconds: 0,
            idle_seconds: 0,
            is_tracking_work_app: false,
            hotkey_registered: false,
            streak_started_epoch_sec: None,
            away_seconds: 0,
            dominant_app_label: String::new(),
            dominant_process_name: String::new(),
            last_emitted_at_sec: 0,
        }
    }
}

pub struct DesktopCompanionManager {
    pub state: Arc<Mutex<CompanionSharedState>>,
    pub quitting: Arc<AtomicBool>,
}

impl DesktopCompanionManager {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(CompanionSharedState::default())),
            quitting: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn should_minimize_to_tray(&self) -> bool {
        if self.quitting.load(Ordering::SeqCst) {
            return false;
        }
        self.state
            .lock()
            .map(|s| s.config.minimize_to_tray_on_close)
            .unwrap_or(true)
    }
}

static COMPANION_APP: OnceLock<AppHandle> = OnceLock::new();
static COMPANION_STATE: OnceLock<Arc<Mutex<CompanionSharedState>>> = OnceLock::new();
static COMPANION_STARTED: OnceLock<()> = OnceLock::new();

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn epoch_secs_to_iso(secs: u64) -> String {
    // 简明 UTC 时间戳占位（前端仅需展示或记录，精准时间按秒差计算即可）
    format!("{}000", secs)
}

pub fn init_desktop_companion(app: &AppHandle, manager: &DesktopCompanionManager) {
    let _ = COMPANION_APP.set(app.clone());
    let _ = COMPANION_STATE.set(Arc::clone(&manager.state));

    #[cfg(desktop)]
    setup_tray(app, Arc::clone(&manager.quitting));

    #[cfg(windows)]
    {
        COMPANION_STARTED.get_or_init(|| {
            std::thread::spawn(|| {
                windows_companion::run_hotkey_loop();
            });
            std::thread::spawn(|| {
                windows_companion::run_auto_capture_loop();
            });
        });
    }
}

#[cfg(desktop)]
fn setup_tray(app: &AppHandle, quitting: Arc<AtomicBool>) {
    let Ok(show_item) = MenuItem::with_id(app, "tray_show", "打开拓荒 · Terra 主城", true, None::<&str>)
    else {
        return;
    };
    let Ok(blind_item) = MenuItem::with_id(
        app,
        "tray_toggle_focus",
        "⚡ 一键盲开 / 结算专注 (Alt+Shift+F)",
        true,
        None::<&str>,
    ) else {
        return;
    };
    let Ok(retro_item) = MenuItem::with_id(
        app,
        "tray_retro_log",
        "📝 事后补录航程 (Alt+Shift+L)",
        true,
        None::<&str>,
    ) else {
        return;
    };
    let Ok(capsule_item) =
        MenuItem::with_id(app, "tray_capsule", "🫧 显示 / 隐藏迷你悬浮胶囊", true, None::<&str>)
    else {
        return;
    };
    let Ok(quit_item) = MenuItem::with_id(app, "tray_quit", "完全退出 Terra", true, None::<&str>)
    else {
        return;
    };

    let Ok(menu) = Menu::with_items(
        app,
        &[&show_item, &blind_item, &retro_item, &capsule_item, &quit_item],
    ) else {
        return;
    };

    let mut builder = TrayIconBuilder::with_id("terra-main-tray")
        .menu(&menu)
        .tooltip("拓荒 · Terra（Alt+Shift+F 极速盲开专注）")
        .show_menu_on_left_click(false);

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _ = builder
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "tray_show" => bring_main_window_to_front(app),
            "tray_toggle_focus" => handle_toggle_focus_trigger(app),
            "tray_retro_log" => {
                bring_main_window_to_front(app);
                let _ = app.emit(EVENT_OPEN_RETRO_LOG, ());
            }
            "tray_capsule" => toggle_mini_capsule(app),
            "tray_quit" => {
                quitting.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                bring_main_window_to_front(tray.app_handle());
            }
        })
        .build(app);
}

#[cfg(desktop)]
pub fn bring_main_window_to_front(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(desktop)]
fn toggle_mini_capsule(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(MINI_CAPSULE_LABEL) {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
        } else {
            let _ = win.set_always_on_top(true);
            let _ = win.show();
        }
    } else {
        ensure_and_show_mini_capsule(app, 284.0, 56.0, false);
    }
}

#[cfg(desktop)]
pub fn ensure_and_show_mini_capsule(app: &AppHandle, width: f64, height: f64, focus_win: bool) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        if let Some(existing) = app_handle.get_webview_window(MINI_CAPSULE_LABEL) {
            let _ = existing.set_size(LogicalSize::new(width, height));
            let _ = existing.set_always_on_top(true);
            let _ = existing.show();
            if focus_win {
                let _ = existing.set_focus();
            }
            return;
        }

        let mut builder = WebviewWindowBuilder::new(
            &app_handle,
            MINI_CAPSULE_LABEL,
            WebviewUrl::App("index.html?mode=mini-focus".into()),
        )
        .title("拓荒 · 迷你专注胶囊")
        .inner_size(width, height)
        .always_on_top(true)
        .decorations(false)
        .skip_taskbar(true)
        .resizable(false)
        .focused(focus_win)
        .background_color(Color(11, 17, 32, 255));

        if let Ok(Some(monitor)) = app_handle.primary_monitor() {
            let scale = monitor.scale_factor();
            let mon_size = monitor.size();
            let mon_pos = monitor.position();
            let px_w = (width * scale) as i32;
            let margin = (24.0 * scale) as i32;
            let x = mon_pos.x + mon_size.width as i32 - px_w - margin;
            let y = mon_pos.y + margin;
            builder = builder.position(x as f64 / scale, y as f64 / scale);
        }

        if let Ok(win) = builder.build() {
            // 同步当前状态到刚建好的迷你胶囊
            if let Some(state_arc) = COMPANION_STATE.get() {
                if let Ok(guard) = state_arc.lock() {
                    let _ = win.emit(EVENT_MINI_FOCUS_STATE, guard.focus_state.clone());
                    let _ = win.emit(
                        EVENT_MINI_CAPTURE_UPDATE,
                        guard.pending_suggestions.last().cloned(),
                    );
                    let _ = win.emit(EVENT_MINI_TAVERN_ALERT, guard.tavern_alert.clone());
                }
            }
            let _ = win.show();
            if focus_win {
                let _ = win.set_focus();
            }
            // 二次修正物理像素坐标（避免多 DPI 缩放偏移）
            if let Ok(Some(monitor)) = app_handle.primary_monitor() {
                let scale = monitor.scale_factor();
                let mon_size = monitor.size();
                let mon_pos = monitor.position();
                let px_w = (width * scale) as i32;
                let margin = (24.0 * scale) as i32;
                let _ = win.set_position(PhysicalPosition::new(
                    mon_pos.x + mon_size.width as i32 - px_w - margin,
                    mon_pos.y + margin,
                ));
            }
        }
    });
}

#[cfg(desktop)]
pub fn handle_toggle_focus_trigger(app: &AppHandle) {
    let is_currently_active = COMPANION_STATE
        .get()
        .and_then(|s| s.lock().ok().map(|g| g.focus_state.active))
        .unwrap_or(false);

    if is_currently_active {
        // 正在专注时按 Alt+Shift+F：唤起主窗口并直接打开结算确认框（可多选归档）
        bring_main_window_to_front(app);
        let _ = app.emit(EVENT_HOTKEY_TOGGLE_FOCUS, ());
    } else {
        // 空闲时按 Alt+Shift+F：无感盲开专注，只浮出右上角迷你胶囊，绝不打断你当前的写代码/看论文窗口！
        let _ = app.emit(EVENT_HOTKEY_TOGGLE_FOCUS, ());
        ensure_and_show_mini_capsule(app, 296.0, 56.0, false);
    }
}

#[cfg(windows)]
fn friendly_app_label(process_name: &str, window_title: &str) -> String {
    let lower = process_name.to_lowercase();
    match lower.as_str() {
        "code.exe" => "VS Code".into(),
        "cursor.exe" => "Cursor".into(),
        "obsidian.exe" => "Obsidian".into(),
        "notion.exe" => "Notion".into(),
        "typora.exe" => "Typora".into(),
        "logseq.exe" => "Logseq".into(),
        "winword.exe" => "Word".into(),
        "excel.exe" => "Excel".into(),
        "powerpnt.exe" => "PowerPoint".into(),
        "wps.exe" => "WPS".into(),
        "acrobat.exe" | "acrord32.exe" => "Adobe PDF".into(),
        "foxitpdfreader.exe" => "福昕 PDF".into(),
        "sumatrapdf.exe" => "SumatraPDF".into(),
        "zotero.exe" => "Zotero".into(),
        "cajviewer.exe" => "CAJViewer".into(),
        "matlab.exe" => "MATLAB".into(),
        "pycharm64.exe" => "PyCharm".into(),
        "idea64.exe" => "IntelliJ IDEA".into(),
        "clion64.exe" => "CLion".into(),
        "devenv.exe" => "Visual Studio".into(),
        "anki.exe" => "Anki".into(),
        "xmind.exe" => "XMind".into(),
        "onenote.exe" => "OneNote".into(),
        "windowsterminal.exe" | "alacritty.exe" => "终端".into(),
        "chrome.exe" | "msedge.exe" | "firefox.exe" | "brave.exe" | "arc.exe" => {
            let trimmed = window_title.trim();
            if trimmed.is_empty() {
                "浏览器学习页".into()
            } else {
                let short: String = trimmed.chars().take(18).collect();
                format!("浏览器 · {}", short)
            }
        }
        _ => process_name.trim_end_matches(".exe").to_string(),
    }
}

// ============================================================================
// Tauri IPC Commands（桌面与移动端双端编译安全）
// ============================================================================

#[tauri::command]
pub fn configure_desktop_companion(
    state: tauri::State<'_, DesktopCompanionManager>,
    config: DesktopCompanionConfig,
) -> Result<(), String> {
    let mut guard = state.state.lock().map_err(|e| e.to_string())?;
    guard.config = config;
    Ok(())
}

#[tauri::command]
pub fn sync_mini_focus_state(
    app: AppHandle,
    state: tauri::State<'_, DesktopCompanionManager>,
    payload: MiniFocusStatePayload,
) -> Result<(), String> {
    {
        let mut guard = state.state.lock().map_err(|e| e.to_string())?;
        guard.focus_state = payload.clone();
        if payload.active {
            // 已经进入手动专注，清空无感捕获累计，杜绝重复记账
            guard.accumulated_seconds = 0;
            guard.away_seconds = 0;
            guard.streak_started_epoch_sec = None;
        }
    }
    let _ = app.emit(EVENT_MINI_FOCUS_STATE, payload);
    Ok(())
}

#[tauri::command]
pub fn get_mini_capsule_snapshot(
    state: tauri::State<'_, DesktopCompanionManager>,
) -> Result<MiniCapsuleSnapshot, String> {
    let guard = state.state.lock().map_err(|e| e.to_string())?;
    Ok(MiniCapsuleSnapshot {
        focus_state: guard.focus_state.clone(),
        latest_suggestion: guard.pending_suggestions.last().cloned(),
        tavern_alert: guard.tavern_alert.clone(),
    })
}

#[tauri::command]
pub fn notify_tavern_empty(
    app: AppHandle,
    state: tauri::State<'_, DesktopCompanionManager>,
    title: String,
    body: String,
) -> Result<(), String> {
    let alert = TavernAlertPayload {
        title,
        body,
        at_ms: now_epoch_secs() * 1000,
    };
    {
        let mut guard = state.state.lock().map_err(|e| e.to_string())?;
        guard.tavern_alert = Some(alert.clone());
    }
    let _ = app.emit(EVENT_MINI_TAVERN_ALERT, Some(alert));
    #[cfg(desktop)]
    {
        // 主窗口最小化或隐藏在托盘时，通过右上角无焦点迷你胶囊弹出温和提醒
        let main_visible = app
            .get_webview_window("main")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false);
        let main_minimized = app
            .get_webview_window("main")
            .and_then(|w| w.is_minimized().ok())
            .unwrap_or(false);
        if !main_visible || main_minimized {
            ensure_and_show_mini_capsule(&app, 348.0, 126.0, false);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn clear_tavern_empty_alert(
    app: AppHandle,
    state: tauri::State<'_, DesktopCompanionManager>,
) -> Result<(), String> {
    {
        let mut guard = state.state.lock().map_err(|e| e.to_string())?;
        guard.tavern_alert = None;
    }
    let _ = app.emit(EVENT_MINI_TAVERN_ALERT, Option::<TavernAlertPayload>::None);
    Ok(())
}

#[tauri::command]
pub fn shrink_to_mini_capsule(_app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Some(main_win) = _app.get_webview_window("main") {
            let _ = main_win.hide();
        }
        ensure_and_show_mini_capsule(&_app, 296.0, 56.0, false);
    }
    Ok(())
}

#[tauri::command]
pub fn show_mini_capsule(_app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        ensure_and_show_mini_capsule(&_app, 296.0, 56.0, false);
    }
    Ok(())
}

#[tauri::command]
pub fn hide_mini_capsule(_app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Some(win) = _app.get_webview_window(MINI_CAPSULE_LABEL) {
            let _ = win.hide();
        }
    }
    Ok(())
}

#[tauri::command]
pub fn resize_mini_capsule(_app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Some(win) = _app.get_webview_window(MINI_CAPSULE_LABEL) {
            let _ = win.set_size(LogicalSize::new(width.clamp(220.0, 460.0), height.clamp(48.0, 220.0)));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn mini_capsule_action(
    app: AppHandle,
    state: tauri::State<'_, DesktopCompanionManager>,
    action: String,
    suggestion_id: Option<String>,
) -> Result<(), String> {
    if matches!(
        action.as_str(),
        "claim_capture_quick" | "claim_capture_assign" | "dismiss_capture"
    ) {
        if let Some(ref sid) = suggestion_id {
            if let Ok(mut guard) = state.state.lock() {
                guard.pending_suggestions.retain(|s| &s.id != sid);
                let _ = app.emit(
                    EVENT_MINI_CAPTURE_UPDATE,
                    guard.pending_suggestions.last().cloned(),
                );
            }
        }
    }

    #[cfg(desktop)]
    {
        if matches!(
            action.as_str(),
            "finish_focus" | "open_main" | "open_retro" | "claim_capture_assign"
        ) {
            bring_main_window_to_front(&app);
        }
        if matches!(action.as_str(), "finish_focus" | "open_main" | "open_retro" | "claim_capture_assign") {
            if let Some(win) = app.get_webview_window(MINI_CAPSULE_LABEL) {
                let _ = win.hide();
            }
        }
    }

    let _ = app.emit(
        EVENT_MINI_CAPSULE_ACTION,
        MiniCapsuleActionPayload {
            action,
            suggestion_id,
        },
    );
    Ok(())
}

#[tauri::command]
pub fn get_auto_capture_status(
    state: tauri::State<'_, DesktopCompanionManager>,
) -> Result<AutoCaptureStatus, String> {
    let guard = state.state.lock().map_err(|e| e.to_string())?;
    Ok(AutoCaptureStatus {
        enabled: guard.config.auto_capture_enabled,
        threshold_minutes: guard.config.auto_capture_min_minutes,
        current_app_label: guard.current_app_label.clone(),
        current_process_name: guard.current_process_name.clone(),
        accumulated_seconds: guard.accumulated_seconds,
        idle_seconds: guard.idle_seconds,
        is_tracking_work_app: guard.is_tracking_work_app,
        hotkey_registered: guard.hotkey_registered,
        pending_suggestions: guard.pending_suggestions.clone(),
    })
}

#[tauri::command]
pub fn dismiss_auto_capture_suggestion(
    app: AppHandle,
    state: tauri::State<'_, DesktopCompanionManager>,
    id: String,
) -> Result<(), String> {
    let latest = {
        let mut guard = state.state.lock().map_err(|e| e.to_string())?;
        guard.pending_suggestions.retain(|s| s.id != id);
        guard.pending_suggestions.last().cloned()
    };
    let _ = app.emit(EVENT_MINI_CAPTURE_UPDATE, latest);
    Ok(())
}

#[tauri::command]
pub fn trigger_auto_capture_preview(
    app: AppHandle,
    state: tauri::State<'_, DesktopCompanionManager>,
    app_label: String,
    duration_minutes: u32,
) -> Result<(), String> {
    let now = now_epoch_secs();
    let mins = duration_minutes.clamp(5, 180);
    let suggestion = AutoCaptureSuggestion {
        id: format!("preview-{}", now),
        process_name: "obsidian.exe".into(),
        app_label: if app_label.trim().is_empty() {
            "Obsidian".into()
        } else {
            app_label
        },
        duration_minutes: mins,
        started_at_iso: epoch_secs_to_iso(now.saturating_sub(mins as u64 * 60)),
        ended_at_iso: epoch_secs_to_iso(now),
    };
    {
        let mut guard = state.state.lock().map_err(|e| e.to_string())?;
        guard.pending_suggestions.push(suggestion.clone());
        if guard.pending_suggestions.len() > 8 {
            guard.pending_suggestions.remove(0);
        }
    }
    let _ = app.emit(EVENT_AUTO_CAPTURE_SUGGESTION, suggestion.clone());
    let _ = app.emit(EVENT_MINI_CAPTURE_UPDATE, Some(suggestion));
    #[cfg(desktop)]
    ensure_and_show_mini_capsule(&app, 348.0, 126.0, false);
    Ok(())
}

// ============================================================================
// Windows 原生全局快捷键 (Alt+Shift+F / Alt+Shift+L) + 后台无感专注捕获循环
// ============================================================================

#[cfg(windows)]
mod windows_companion {
    use super::*;
    use std::path::Path;
    use std::time::Duration;
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HWND};
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetLastInputInfo, RegisterHotKey, UnregisterHotKey, LASTINPUTINFO, MOD_ALT, MOD_NOREPEAT,
        MOD_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetForegroundWindow, GetMessageW, GetWindowTextW,
        GetWindowThreadProcessId, TranslateMessage, MSG, WM_HOTKEY,
    };

    const HOTKEY_ID_TOGGLE_FOCUS: i32 = 0x5452; // Alt+Shift+F
    const HOTKEY_ID_RETRO_LOG: i32 = 0x5453; // Alt+Shift+L
    const VK_F: u32 = 0x46;
    const VK_L: u32 = 0x4C;
    const POLL_INTERVAL_SECS: u64 = 5;
    const AFK_IDLE_LIMIT_SECS: u64 = 180; // 3 分钟无键鼠操作视为离开电脑
    const AWAY_GRACE_LIMIT_SECS: u64 = 90; // 临时切出其他窗口 90 秒内不断连

    pub fn run_hotkey_loop() {
        unsafe {
            let mods = MOD_ALT | MOD_SHIFT | MOD_NOREPEAT;
            let ok_f = RegisterHotKey(HWND(std::ptr::null_mut()), HOTKEY_ID_TOGGLE_FOCUS, mods, VK_F).is_ok();
            let _ok_l = RegisterHotKey(HWND(std::ptr::null_mut()), HOTKEY_ID_RETRO_LOG, mods, VK_L).is_ok();

            if let Some(state_arc) = COMPANION_STATE.get() {
                if let Ok(mut guard) = state_arc.lock() {
                    guard.hotkey_registered = ok_f;
                }
            }

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, HWND(std::ptr::null_mut()), 0, 0).as_bool() {
                if msg.message == WM_HOTKEY {
                    let hotkey_id = msg.wParam.0 as i32;
                    if let Some(app) = COMPANION_APP.get() {
                        if hotkey_id == HOTKEY_ID_TOGGLE_FOCUS {
                            handle_toggle_focus_trigger(app);
                        } else if hotkey_id == HOTKEY_ID_RETRO_LOG {
                            bring_main_window_to_front(app);
                            let _ = app.emit(EVENT_OPEN_RETRO_LOG, ());
                        }
                    }
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            let _ = UnregisterHotKey(HWND(std::ptr::null_mut()), HOTKEY_ID_TOGGLE_FOCUS);
            let _ = UnregisterHotKey(HWND(std::ptr::null_mut()), HOTKEY_ID_RETRO_LOG);
        }
    }

    unsafe fn get_idle_seconds() -> u64 {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut info).as_bool() {
            let now_tick = GetTickCount();
            let diff_ms = now_tick.wrapping_sub(info.dwTime);
            (diff_ms / 1000) as u64
        } else {
            0
        }
    }

    unsafe fn read_foreground_info() -> Option<(String, String, u32)> {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }

        let mut title_buf = [0u16; 512];
        let title_len = GetWindowTextW(hwnd, &mut title_buf);
        let title = if title_len > 0 {
            String::from_utf16_lossy(&title_buf[..title_len as usize])
        } else {
            String::new()
        };

        let proc_name = match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            Ok(handle) => {
                let mut buf = [0u16; 512];
                let mut size = buf.len() as u32;
                let ok = QueryFullProcessImageNameW(
                    handle,
                    PROCESS_NAME_WIN32,
                    PWSTR(buf.as_mut_ptr()),
                    &mut size,
                )
                .is_ok();
                let _ = CloseHandle(handle);
                if ok && size > 0 {
                    let full = String::from_utf16_lossy(&buf[..size as usize]);
                    Path::new(&full)
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string()
                } else {
                    String::new()
                }
            }
            Err(_) => String::new(),
        };

        Some((proc_name, title, pid))
    }

    pub fn run_auto_capture_loop() {
        let own_pid = std::process::id();
        loop {
            std::thread::sleep(Duration::from_secs(POLL_INTERVAL_SECS));

            let Some(state_arc) = COMPANION_STATE.get() else {
                continue;
            };
            let Some(app) = COMPANION_APP.get() else {
                continue;
            };

            let idle_secs = unsafe { get_idle_seconds() };
            let fg = unsafe { read_foreground_info() };

            let mut suggestion_to_emit: Option<AutoCaptureSuggestion> = None;

            if let Ok(mut guard) = state_arc.lock() {
                guard.idle_seconds = idle_secs;

                if !guard.config.auto_capture_enabled || guard.focus_state.active {
                    guard.is_tracking_work_app = false;
                    guard.accumulated_seconds = 0;
                    guard.away_seconds = 0;
                    guard.streak_started_epoch_sec = None;
                    continue;
                }

                let threshold_secs = (guard.config.auto_capture_min_minutes.max(5) as u64) * 60;
                let now_sec = now_epoch_secs();

                let mut matched_work = false;
                let mut matched_label = String::new();
                let mut matched_proc = String::new();

                if let Some((ref proc_name, ref title, pid)) = fg {
                    let proc_lower = proc_name.to_lowercase();
                    let title_lower = title.to_lowercase();
                    guard.current_process_name = proc_name.clone();
                    guard.current_app_label = friendly_app_label(proc_name, title);

                    if pid != own_pid && !proc_lower.is_empty() {
                        let is_work_proc = guard
                            .config
                            .work_processes
                            .iter()
                            .any(|p| p.to_lowercase() == proc_lower);

                        let is_browser = matches!(
                            proc_lower.as_str(),
                            "chrome.exe"
                                | "msedge.exe"
                                | "firefox.exe"
                                | "brave.exe"
                                | "opera.exe"
                                | "arc.exe"
                        );
                        let is_work_tab = is_browser
                            && guard
                                .config
                                .work_browser_keywords
                                .iter()
                                .any(|kw| !kw.is_empty() && title_lower.contains(&kw.to_lowercase()));

                        if is_work_proc || is_work_tab {
                            matched_work = true;
                            matched_proc = proc_name.clone();
                            matched_label = friendly_app_label(proc_name, title);
                        }
                    }
                }

                guard.is_tracking_work_app = matched_work && idle_secs < AFK_IDLE_LIMIT_SECS;

                if matched_work && idle_secs < AFK_IDLE_LIMIT_SECS {
                    if guard.streak_started_epoch_sec.is_none() {
                        guard.streak_started_epoch_sec = Some(now_sec);
                    }
                    guard.accumulated_seconds += POLL_INTERVAL_SECS;
                    guard.away_seconds = 0;
                    guard.dominant_app_label = matched_label;
                    guard.dominant_process_name = matched_proc;

                    // 如果持续工作远超阈值（例如连续干了 阈值 + 15 分钟还没停），也主动温柔询问一次
                    if guard.accumulated_seconds >= threshold_secs + 900
                        && now_sec.saturating_sub(guard.last_emitted_at_sec) >= 300
                    {
                        let mins = ((guard.accumulated_seconds + 29) / 60).max(5) as u32;
                        let s = AutoCaptureSuggestion {
                            id: format!("cap-{}", now_sec),
                            process_name: guard.dominant_process_name.clone(),
                            app_label: guard.dominant_app_label.clone(),
                            duration_minutes: mins,
                            started_at_iso: epoch_secs_to_iso(
                                guard.streak_started_epoch_sec.unwrap_or(now_sec),
                            ),
                            ended_at_iso: epoch_secs_to_iso(now_sec),
                        };
                        guard.pending_suggestions.push(s.clone());
                        if guard.pending_suggestions.len() > 8 {
                            guard.pending_suggestions.remove(0);
                        }
                        guard.accumulated_seconds = 0;
                        guard.streak_started_epoch_sec = Some(now_sec);
                        guard.last_emitted_at_sec = now_sec;
                        suggestion_to_emit = Some(s);
                    }
                } else {
                    // 切出学习软件或短暂停顿：若已达阈值，在自然停顿瞬间温柔弹出认领卡片！
                    let natural_pause = idle_secs >= 20 || !matched_work;
                    if guard.accumulated_seconds >= threshold_secs
                        && natural_pause
                        && now_sec.saturating_sub(guard.last_emitted_at_sec) >= 120
                    {
                        let mins = ((guard.accumulated_seconds + 29) / 60).max(5) as u32;
                        let s = AutoCaptureSuggestion {
                            id: format!("cap-{}", now_sec),
                            process_name: guard.dominant_process_name.clone(),
                            app_label: guard.dominant_app_label.clone(),
                            duration_minutes: mins,
                            started_at_iso: epoch_secs_to_iso(
                                guard.streak_started_epoch_sec.unwrap_or(now_sec),
                            ),
                            ended_at_iso: epoch_secs_to_iso(now_sec),
                        };
                        guard.pending_suggestions.push(s.clone());
                        if guard.pending_suggestions.len() > 8 {
                            guard.pending_suggestions.remove(0);
                        }
                        guard.accumulated_seconds = 0;
                        guard.away_seconds = 0;
                        guard.streak_started_epoch_sec = None;
                        guard.last_emitted_at_sec = now_sec;
                        suggestion_to_emit = Some(s);
                    } else if guard.accumulated_seconds > 0 {
                        guard.away_seconds += POLL_INTERVAL_SECS;
                        // 离开或无操作超过宽限期（90秒或3分钟AFK）且未达阈值，平滑清零本次碎片计数
                        if guard.away_seconds >= AWAY_GRACE_LIMIT_SECS
                            || idle_secs >= AFK_IDLE_LIMIT_SECS
                        {
                            guard.accumulated_seconds = 0;
                            guard.away_seconds = 0;
                            guard.streak_started_epoch_sec = None;
                        }
                    }
                }
            }

            if let Some(suggestion) = suggestion_to_emit {
                let _ = app.emit(EVENT_AUTO_CAPTURE_SUGGESTION, suggestion.clone());
                let _ = app.emit(EVENT_MINI_CAPTURE_UPDATE, Some(suggestion));
                ensure_and_show_mini_capsule(app, 348.0, 126.0, false);
            }
        }
    }
}
