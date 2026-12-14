// GPD Forge — tray menu. GPL-3.0-or-later.
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
};
use tauri::{
    menu::Menu, AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

pub const LABEL: &str = "tray";
const WIDTH: f64 = 336.;
const HEIGHT: f64 = 430.;
static OPENING: AtomicBool = AtomicBool::new(false);

const BRIDGE: &str = r#"
    window.__forgeTray = {
        visible: true,
        action: name => window.__TAURI_INTERNALS__.invoke('tray_action', {name})
    };
"#;

fn hide(window: &WebviewWindow) -> tauri::Result<()> {
    window.hide()?;
    let _ = window.eval(
        "window.__forgeTray.visible = false; window.dispatchEvent(new Event('forge-tray-hide'));",
    );
    Ok(())
}

pub fn on_event(app: &AppHandle, event: &WindowEvent) {
    match event {
        WindowEvent::Focused(false) => (),
        WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
        _ => return,
    }
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = hide(&window);
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Open,
    Settings,
    Quick,
    Quit,
    Hide,
    Shortcut(String),
}

// The tray may only open known Studio pages. Never evaluate an argument
// supplied by the webview, even if it looks like a valid JavaScript string.
fn studio_page(id: &str) -> Option<&'static str> {
    [
        "lab",
        "mission",
        "silent",
        "passport",
        "recap",
        "challenges",
        "box",
        "replay",
        "sense",
        "time",
        "dna",
        "nilo",
        "thermal",
        "input",
        "link",
        "compass",
        "ghost",
        "widgets",
        "pet",
        "dock",
    ]
    .into_iter()
    .find(|page| *page == id)
}

pub fn open_settings(app: &AppHandle) {
    super::show_main_window(app);
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.eval("window.dispatchEvent(new Event('forge-icon-settings'));");
    }
}

#[tauri::command]
pub async fn tray_action(window: WebviewWindow, name: Action) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Wrong window".into());
    }
    hide(&window).map_err(|error| error.to_string())?;
    let app = window.app_handle();
    match name {
        Action::Open => super::show_main_window(app),
        Action::Shortcut(id) => {
            let page = studio_page(&id).ok_or("Unknown Studio page")?;
            super::show_main_window(app);
            let main = app
                .get_webview_window("main")
                .ok_or("Console unavailable")?;
            main.eval(format!(
                "window.dispatchEvent(new CustomEvent('forge-next',{{detail:'{page}'}}));"
            ))
            .map_err(|error| error.to_string())?;
        }
        Action::Settings => open_settings(app),
        Action::Quick => super::quick_panel::toggle(app.clone()),
        Action::Quit => app.exit(0),
        Action::Hide => (),
    }
    Ok(())
}

// WebView2 creation can deadlock inside the Windows event callback.
pub fn show(app: AppHandle, cursor: PhysicalPosition<f64>, fallback: Menu<tauri::Wry>) {
    if OPENING.swap(true, Ordering::AcqRel) {
        return;
    }
    thread::spawn(move || {
        if let Err(error) = show_window(&app, cursor) {
            eprintln!("[forge] tray popup: {error}");
            if let Some(window) = app.get_webview_window(LABEL) {
                let _ = hide(&window);
            }
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.popup_menu(&fallback);
            }
        }
        OPENING.store(false, Ordering::Release);
    });
}

fn show_window(app: &AppHandle, cursor: PhysicalPosition<f64>) -> tauri::Result<()> {
    let monitor = app
        .monitor_from_point(cursor.x, cursor.y)?
        .or(app.primary_monitor()?)
        .ok_or_else(|| std::io::Error::other("No monitor available"))?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let (x, width) = axis(cursor.x, area.position.x, area.size.width, WIDTH, scale);
    let (y, height) = axis(cursor.y, area.position.y, area.size.height, HEIGHT, scale);
    let window = match app.get_webview_window(LABEL) {
        Some(existing) => existing,
        None => WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("tray.html".into()))
            .title("GPD Forge · Menú")
            .visible(false)
            .focused(false)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .inner_size(WIDTH, HEIGHT)
            .initialization_script(BRIDGE)
            .build()?,
    };
    // Position before sizing because changing monitors can trigger a DPI resize.
    window.set_position(PhysicalPosition::new(x, y))?;
    window.set_size(PhysicalSize::new(width, height))?;
    window.show()?;
    window.set_focus()?;
    window.eval(
        "window.__forgeTray.visible = true; window.dispatchEvent(new Event('forge-tray-show'));",
    )
}

// Prefer the area above/left of the pointer. Flip at the opposite edge.
pub(super) fn axis(cursor: f64, start: i32, length: u32, logical: f64, scale: f64) -> (i32, u32) {
    let gap = (8. * scale).round().min((length / 2) as f64);
    let size = (logical * scale).round().min(length as f64 - 2. * gap);
    let min = start as f64 + gap;
    let max = start as f64 + length as f64 - gap - size;
    let before = cursor - size - gap;
    let origin = if before >= min { before } else { cursor + gap };
    (origin.round().clamp(min, max) as i32, size as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts_only_open_known_pages() {
        assert!(matches!(
            serde_json::from_str::<Action>(r#"{"shortcut":"lab"}"#),
            Ok(Action::Shortcut(id)) if studio_page(&id) == Some("lab")
        ));
        for id in ["", "quit", "power", "lab' + '", "thermal\n"] {
            assert!(studio_page(id).is_none());
        }
    }

    #[test]
    fn aligns_above_taskbar_with_scaled_gap_on_secondary_screen() {
        assert_eq!(axis(-50., -1920, 1920, 336., 1.5), (-566, 504));
        assert_eq!(axis(1065., 0, 1040, 430., 1.5), (383, 645));
    }

    #[test]
    fn flips_near_top_and_clamps_to_inset_work_area() {
        assert_eq!(axis(100., 40, 800, 430., 1.), (108, 430));
        assert_eq!(axis(5., 40, 800, 336., 1.), (48, 336));
    }

    #[test]
    fn shrinks_to_fit_small_work_area() {
        assert_eq!(axis(500., -300, 300, 430., 2.), (-284, 268));
    }
}
