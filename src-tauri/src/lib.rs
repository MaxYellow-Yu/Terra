mod focus_guard;

use focus_guard::FocusGuardManager;
use tauri::Manager;

#[tauri::command]
fn get_runtime_info() -> &'static str {
    "Terra Tauri v2 Native Runtime"
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let guard_manager = FocusGuardManager::new();

    tauri::Builder::default()
        .manage(guard_manager)
        .setup(|app| {
            let manager = app.state::<FocusGuardManager>();
            focus_guard::init_focus_guard(app.handle(), &manager);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_runtime_info,
            focus_guard::start_focus_guard,
            focus_guard::stop_focus_guard,
            focus_guard::get_focus_guard_status,
            focus_guard::resolve_breathing_guard,
            focus_guard::trigger_breathing_guard_preview,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Terra Tauri application");
}
