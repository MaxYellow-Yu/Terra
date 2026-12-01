use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
#[cfg(desktop)]
use tauri::{window::Color, Manager, WebviewUrl, WebviewWindowBuilder};

/// 置顶 10 秒呼吸减速带浮窗标识
pub const BREATHING_WINDOW_LABEL: &str = "breathing-guard";
/// 检测到干扰窗口切换时派发给前端的事件名
pub const EVENT_DISTRACTION_DETECTED: &str = "terra://distraction-detected";
/// 复用已创建的呼吸浮窗时，向其同步最新锚点与重置 10 秒倒计时的事件名
pub const EVENT_BREATHING_UPDATE: &str = "terra://breathing-guard-update";

const COOLDOWN_SECONDS: u64 = 300; // 用户自主选择“仍要进入”后给予 5 分钟无打扰冷却

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DistractionEventPayload {
    pub process_name: String,
    pub window_title: String,
    pub anchor_title: String,
    pub target_key: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusGuardStatus {
    pub active: bool,
    pub anchor_title: String,
    pub blocked_processes: Vec<String>,
    pub blocked_keywords: Vec<String>,
    pub platform: String,
}

#[derive(Debug, Clone)]
pub struct FocusGuardConfig {
    pub active: bool,
    pub anchor_title: String,
    pub blocked_processes: Vec<String>,
    pub blocked_keywords: Vec<String>,
    pub cooldowns: HashMap<String, Instant>,
    pub last_trigger: Option<Instant>,
}

impl Default for FocusGuardConfig {
    fn default() -> Self {
        Self {
            active: false,
            anchor_title: String::new(),
            blocked_processes: vec![
                "steam.exe".into(),
                "steamwebhelper.exe".into(),
                "epicgameslauncher.exe".into(),
                "riotclientux.exe".into(),
                "discord.exe".into(),
                "wechat.exe".into(),
                "qq.exe".into(),
                "douyin.exe".into(),
                "bilibili.exe".into(),
            ],
            blocked_keywords: vec![
                "bilibili".into(),
                "哔哩哔哩".into(),
                "youtube".into(),
                "知乎".into(),
                "微博".into(),
                "小红书".into(),
                "抖音".into(),
                "斗鱼".into(),
                "虎牙".into(),
                "twitch".into(),
                "reddit".into(),
                "netflix".into(),
            ],
            cooldowns: HashMap::new(),
            last_trigger: None,
        }
    }
}

pub struct FocusGuardManager {
    pub config: Arc<Mutex<FocusGuardConfig>>,
}

impl FocusGuardManager {
    pub fn new() -> Self {
        Self {
            config: Arc::new(Mutex::new(FocusGuardConfig::default())),
        }
    }
}

static GLOBAL_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static GLOBAL_GUARD_CONFIG: OnceLock<Arc<Mutex<FocusGuardConfig>>> = OnceLock::new();
static HOOK_STARTED: OnceLock<()> = OnceLock::new();

/// 在应用启动阶段注册全局句柄并初始化 Windows `SetWinEventHook` 监听线程
pub fn init_focus_guard(app: &AppHandle, manager: &FocusGuardManager) {
    let _ = GLOBAL_APP_HANDLE.set(app.clone());
    let _ = GLOBAL_GUARD_CONFIG.set(Arc::clone(&manager.config));

    #[cfg(windows)]
    {
        HOOK_STARTED.get_or_init(|| {
            std::thread::spawn(|| {
                windows_hook::run_win_event_loop();
            });
        });
    }
}

/// 唤起或聚焦全屏置顶不可拖动的深色「10 秒呼吸减速带」遮罩窗（后台线程建窗 + 非透明深空底色，彻底杜绝白框死锁；Android 端由 Kotlin 悬浮窗处理）
pub fn show_breathing_guard_window(app: &AppHandle, payload: &DistractionEventPayload) {
    let _ = app.emit(EVENT_DISTRACTION_DETECTED, payload.clone());

    #[cfg(desktop)]
    {
        let app_handle = app.clone();
        let payload_clone = payload.clone();

        // 必须在非 WebView 主线程上构建新窗口，避免 Windows WebView2 同步建窗死锁导致白屏卡死
        std::thread::spawn(move || {
            if let Some(existing) = app_handle.get_webview_window(BREATHING_WINDOW_LABEL) {
                let _ = existing.emit(EVENT_BREATHING_UPDATE, payload_clone);
                let _ = existing.unminimize();
                let _ = existing.set_always_on_top(true);
                let _ = existing.set_fullscreen(true);
                let _ = existing.show();
                let _ = existing.set_focus();
                return;
            }

            let encoded_anchor = url_encode(&payload_clone.anchor_title);
            let encoded_target = url_encode(&payload_clone.window_title);
            let encoded_key = url_encode(&payload_clone.target_key);
            let url = format!(
                "index.html?mode=breathing-guard&anchor={}&target={}&key={}",
                encoded_anchor, encoded_target, encoded_key
            );

            if let Ok(win) = WebviewWindowBuilder::new(
                &app_handle,
                BREATHING_WINDOW_LABEL,
                WebviewUrl::App(url.into()),
            )
            .title("拓荒 · 10 秒呼吸减速带")
            .fullscreen(true)
            .always_on_top(true)
            .decorations(false)
            .skip_taskbar(true)
            .resizable(false)
            .background_color(Color(7, 11, 22, 255))
            .build()
            {
                let _ = win.show();
                let _ = win.set_focus();
            }
        });
    }
}

#[cfg(desktop)]
fn url_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 3);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

/// 检查前台窗口进程名与标题是否命中干扰规则
pub fn evaluate_foreground_window(process_name: &str, window_title: &str) {
    let Some(cfg_arc) = GLOBAL_GUARD_CONFIG.get() else {
        return;
    };
    let Some(app) = GLOBAL_APP_HANDLE.get() else {
        return;
    };

    let proc_lower = process_name.to_lowercase();
    let title_lower = window_title.to_lowercase();
    if proc_lower.is_empty() && title_lower.is_empty() {
        return;
    }

    let is_browser = matches!(
        proc_lower.as_str(),
        "chrome.exe" | "msedge.exe" | "firefox.exe" | "brave.exe" | "opera.exe" | "arc.exe"
    );

    let payload_opt = {
        let Ok(mut cfg) = cfg_arc.lock() else {
            return;
        };
        if !cfg.active {
            return;
        }
        // 全局 2 秒防抖，避免浏览器快速切标签时重复弹窗
        if let Some(last) = cfg.last_trigger {
            if last.elapsed() < Duration::from_secs(2) {
                return;
            }
        }

        let matched_proc = cfg
            .blocked_processes
            .iter()
            .any(|p| proc_lower == p.to_lowercase());

        let matched_kw = if is_browser {
            cfg.blocked_keywords
                .iter()
                .find(|kw| !kw.is_empty() && title_lower.contains(&kw.to_lowercase()))
                .cloned()
        } else {
            None
        };

        if !matched_proc && matched_kw.is_none() {
            return;
        }

        let target_key = if let Some(kw) = matched_kw {
            format!("kw:{}", kw.to_lowercase())
        } else {
            format!("proc:{}", proc_lower)
        };

        if let Some(until) = cfg.cooldowns.get(&target_key) {
            if Instant::now() < *until {
                return;
            }
        }

        cfg.last_trigger = Some(Instant::now());
        Some(DistractionEventPayload {
            process_name: process_name.to_string(),
            window_title: if window_title.is_empty() {
                process_name.to_string()
            } else {
                window_title.to_string()
            },
            anchor_title: cfg.anchor_title.clone(),
            target_key,
            platform: std::env::consts::OS.to_string(),
        })
    };

    if let Some(payload) = payload_opt {
        show_breathing_guard_window(app, &payload);
    }
}

// ============================================================================
// Tauri IPC Commands
// ============================================================================

#[tauri::command]
pub fn start_focus_guard(
    state: tauri::State<'_, FocusGuardManager>,
    anchor_title: String,
    blocked_processes: Option<Vec<String>>,
    blocked_keywords: Option<Vec<String>>,
) -> Result<FocusGuardStatus, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    cfg.active = true;
    cfg.anchor_title = anchor_title;
    if let Some(procs) = blocked_processes {
        if !procs.is_empty() {
            cfg.blocked_processes = procs;
        }
    }
    if let Some(kws) = blocked_keywords {
        if !kws.is_empty() {
            cfg.blocked_keywords = kws;
        }
    }
    Ok(FocusGuardStatus {
        active: cfg.active,
        anchor_title: cfg.anchor_title.clone(),
        blocked_processes: cfg.blocked_processes.clone(),
        blocked_keywords: cfg.blocked_keywords.clone(),
        platform: std::env::consts::OS.to_string(),
    })
}

#[tauri::command]
pub fn stop_focus_guard(
    _app: AppHandle,
    state: tauri::State<'_, FocusGuardManager>,
) -> Result<(), String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    cfg.active = false;
    cfg.cooldowns.clear();
    #[cfg(desktop)]
    if let Some(win) = _app.get_webview_window(BREATHING_WINDOW_LABEL) {
        let _ = win.set_fullscreen(false);
        let _ = win.set_always_on_top(false);
        let _ = win.hide();
    }
    Ok(())
}

#[tauri::command]
pub fn get_focus_guard_status(
    state: tauri::State<'_, FocusGuardManager>,
) -> Result<FocusGuardStatus, String> {
    let cfg = state.config.lock().map_err(|e| e.to_string())?;
    Ok(FocusGuardStatus {
        active: cfg.active,
        anchor_title: cfg.anchor_title.clone(),
        blocked_processes: cfg.blocked_processes.clone(),
        blocked_keywords: cfg.blocked_keywords.clone(),
        platform: std::env::consts::OS.to_string(),
    })
}

#[tauri::command]
pub fn resolve_breathing_guard(
    _app: AppHandle,
    state: tauri::State<'_, FocusGuardManager>,
    action: String,
    target_key: Option<String>,
) -> Result<(), String> {
    if action == "proceed" {
        if let Some(key) = target_key {
            if let Ok(mut cfg) = state.config.lock() {
                cfg.cooldowns
                    .insert(key, Instant::now() + Duration::from_secs(COOLDOWN_SECONDS));
            }
        }
    }

    #[cfg(desktop)]
    {
        if let Some(guard_win) = _app.get_webview_window(BREATHING_WINDOW_LABEL) {
            let _ = guard_win.set_fullscreen(false);
            let _ = guard_win.set_always_on_top(false);
            let _ = guard_win.hide();
        }

        if action == "return" {
            if let Some(main_win) = _app.get_webview_window("main") {
                let _ = main_win.unminimize();
                let _ = main_win.show();
                let _ = main_win.set_focus();
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn trigger_breathing_guard_preview(
    app: AppHandle,
    anchor_title: String,
    target_label: String,
) -> Result<(), String> {
    let payload = DistractionEventPayload {
        process_name: "chrome.exe".into(),
        window_title: target_label,
        anchor_title,
        target_key: "preview:demo".into(),
        platform: std::env::consts::OS.to_string(),
    };
    show_breathing_guard_window(&app, &payload);
    Ok(())
}

// ============================================================================
// Windows 原生 SetWinEventHook 监听器（windows-rs）
// ============================================================================

#[cfg(windows)]
mod windows_hook {
    use super::evaluate_foreground_window;
    use std::path::Path;
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HWND};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetForegroundWindow, GetMessageW, GetWindowTextW,
        GetWindowThreadProcessId, TranslateMessage, EVENT_OBJECT_NAMECHANGE,
        EVENT_SYSTEM_FOREGROUND, MSG, OBJID_WINDOW, WINEVENT_OUTOFCONTEXT,
        WINEVENT_SKIPOWNPROCESS,
    };

    unsafe extern "system" fn win_event_callback(
        _h_win_event_hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        id_object: i32,
        _id_child: i32,
        _id_event_thread: u32,
        _dwms_event_time: u32,
    ) {
        if hwnd.0.is_null() {
            return;
        }
        // 对于标签页标题变化，仅响应当前真正处于前台的顶层窗口
        if event == EVENT_OBJECT_NAMECHANGE {
            if id_object != OBJID_WINDOW.0 || hwnd != GetForegroundWindow() {
                return;
            }
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return;
        }

        let title = read_window_title(hwnd);
        let process_name = read_process_name(pid);
        evaluate_foreground_window(&process_name, &title);
    }

    unsafe fn read_window_title(hwnd: HWND) -> String {
        let mut buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, &mut buf);
        if len > 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::new()
        }
    }

    unsafe fn read_process_name(pid: u32) -> String {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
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

        if !ok || size == 0 {
            return String::new();
        }
        let full_path = String::from_utf16_lossy(&buf[..size as usize]);
        Path::new(&full_path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string()
    }

    pub fn run_win_event_loop() {
        unsafe {
            let fg_hook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(win_event_callback),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );
            let title_hook = SetWinEventHook(
                EVENT_OBJECT_NAMECHANGE,
                EVENT_OBJECT_NAMECHANGE,
                None,
                Some(win_event_callback),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            if !fg_hook.is_invalid() {
                let _ = UnhookWinEvent(fg_hook);
            }
            if !title_hook.is_invalid() {
                let _ = UnhookWinEvent(title_hook);
            }
        }
    }
}
