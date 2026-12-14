// Delivered to exactly one webview, using the enum as the only script input.
use super::{desktop::notice_axis, input::Mode};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

const LABEL: &str = "notice";
const BRIDGE: &str = r#"
    window.__forgeNotice={
        mode: MODE,
        close: () => window.__TAURI_INTERNALS__.invoke('notice_action',{open:false}),
        open: () => window.__TAURI_INTERNALS__.invoke('notice_action',{open:true})
    };
"#;

#[tauri::command]
pub async fn notice_action(window: WebviewWindow, open: bool) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Wrong window".into());
    }
    window.hide().map_err(|e| e.to_string())?;
    if open {
        super::show_main_window(window.app_handle())
    }
    Ok(())
}

pub fn notify(app: &AppHandle, mode: Mode) {
    if let Err(e) = deliver(app, mode) {
        eprintln!("[forge] input notice: {e}");
    }
}

fn deliver(app: &AppHandle, mode: Mode) -> tauri::Result<()> {
    let Some(main) = app.get_webview_window("main") else {
        return Ok(());
    };
    let json = serde_json::to_string(&mode)?;
    let dispatch = format!(
        "window.dispatchEvent(new CustomEvent('forge-input-mode',{{detail:{{mode:{json}}}}}));"
    );
    let existing = app.get_webview_window(LABEL);
    if super::shown(&main) {
        if let Some(w) = existing {
            let _ = w.hide();
        }
        return main.eval(dispatch);
    }
    let Some(monitor) = app.primary_monitor()? else {
        return Ok(());
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let (x, width) = notice_axis(area.position.x, area.size.width, scale, 396.);
    let (y, height) = notice_axis(area.position.y, area.size.height, scale, 116.);
    let window = match existing {
        Some(w) => {
            w.eval(format!("window.__forgeNotice.mode={json};{dispatch}"))?;
            w
        }
        None => WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("notice.html".into()))
            .title("GPD Forge")
            .visible(false)
            .focused(false)
            .focusable(false)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .inner_size(396., 116.)
            .initialization_script(BRIDGE.replace("MODE", &json))
            .build()?,
    };
    window.set_position(PhysicalPosition::new(x, y))?;
    window.set_size(PhysicalSize::new(width, height))?;
    // SAFETY: this live window owns the HWND. Avoid activating it over a game.
    unsafe {
        let _ = ShowWindow(window.hwnd()?, SW_SHOWNOACTIVATE);
    }
    Ok(())
}
