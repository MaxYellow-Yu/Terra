mod desktop_companion;
mod focus_guard;

use desktop_companion::DesktopCompanionManager;
use focus_guard::FocusGuardManager;
use tauri::Manager;

#[tauri::command]
fn get_runtime_info() -> &'static str {
    "Terra Tauri v2 Native Runtime"
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let guard_manager = FocusGuardManager::new();
    let companion_manager = DesktopCompanionManager::new();

    let builder = tauri::Builder::default()
        .manage(guard_manager)
        .manage(companion_manager)
        .setup(|app| {
            let guard_state = app.state::<FocusGuardManager>();
            focus_guard::init_focus_guard(app.handle(), &guard_state);

            let companion_state = app.state::<DesktopCompanionManager>();
            desktop_companion::init_desktop_companion(app.handle(), &companion_state);
            Ok(())
        });

    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        if window.label() == "main" {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let manager = window.app_handle().state::<DesktopCompanionManager>();
                if manager.should_minimize_to_tray() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        }
    });

    builder
        .invoke_handler(tauri::generate_handler![
            get_runtime_info,
            focus_guard::start_focus_guard,
            focus_guard::stop_focus_guard,
            focus_guard::get_focus_guard_status,
            focus_guard::resolve_breathing_guard,
            focus_guard::trigger_breathing_guard_preview,
            desktop_companion::configure_desktop_companion,
            desktop_companion::sync_mini_focus_state,
            desktop_companion::get_mini_capsule_snapshot,
            desktop_companion::shrink_to_mini_capsule,
            desktop_companion::show_mini_capsule,
            desktop_companion::hide_mini_capsule,
            desktop_companion::resize_mini_capsule,
            desktop_companion::mini_capsule_action,
            desktop_companion::get_auto_capture_status,
            desktop_companion::dismiss_auto_capture_suggestion,
            desktop_companion::trigger_auto_capture_preview,
            desktop_companion::notify_tavern_empty,
            desktop_companion::clear_tavern_empty_alert,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Terra Tauri application");
}
