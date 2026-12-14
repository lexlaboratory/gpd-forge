use serde_json::{json, Value};
use std::sync::atomic::{AtomicU16, Ordering};
use tauri::{
    AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
pub static CHORD: AtomicU16 = AtomicU16::new(0);
const IDS: [&str; 8] = [
    "compass", "ghost", "pet", "cpu", "watts", "fps", "battery", "fan",
];
pub fn compass(app: AppHandle) {
    std::thread::spawn(move || {
        let _ = toggle(&app, "compass", false);
    });
}
fn toggle(app: &AppHandle, id: &str, click: bool) -> Result<(), String> {
    if !IDS.contains(&id) {
        return Err("Panel desconocido".into());
    }
    if let Some(w) = app.get_webview_window(id) {
        return w.close().map_err(|e| e.to_string());
    }
    let (w, h): (f64, f64) = match id {
        "compass" => (416., 450.),
        "ghost" => (342., 62.),
        "pet" => (124., 132.),
        _ => (158., 72.),
    };
    let area = app
        .primary_monitor()
        .ok()
        .flatten()
        .ok_or("Pantalla no disponible")?;
    let work = area.work_area();
    let sz = work.size.to_logical::<f64>(area.scale_factor());
    let xy = work.position.to_logical::<f64>(area.scale_factor());
    let w = w.min(sz.width);
    let h = h.min(sz.height);
    let i = IDS.iter().position(|v| *v == id).unwrap();
    let (x, y) = match id {
        "compass" => ((sz.width - w) / 2., (sz.height - h) / 2.),
        "ghost" => (12., 12.),
        "pet" => (sz.width - w - 18., sz.height - h - 18.),
        _ => (sz.width - w - 14., 16. + (i - 3) as f64 * 76.),
    };
    let win = WebviewWindowBuilder::new(
        app,
        id,
        WebviewUrl::App(format!("island.html?id={id}").into()),
    )
    .title(format!("GPD Forge · {id}"))
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .resizable(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .inner_size(w, h)
    .position(xy.x + x.max(0.), xy.y + y.min(sz.height - h).max(0.))
    .focused(id == "compass")
    .focusable(!click)
    .build()
    .map_err(|e| e.to_string())?;
    if click {
        win.set_ignore_cursor_events(true)
            .map_err(|e| e.to_string())?;
    }
    if id == "compass" {
        let _ = win.set_focus();
    }
    Ok(())
}
#[tauri::command]
pub async fn island(
    window: WebviewWindow,
    op: String,
    id: String,
    data: Value,
) -> Result<Value, String> {
    let a = window.app_handle();
    let here = window.label();
    if here != "main" {
        if !IDS.contains(&here) {
            return Err("Origen inválido".into());
        }
        match op.as_str() {
            #[cfg(windows)]
            "volume" if here == "compass" => {
                use windows::Win32::UI::Input::KeyboardAndMouse::*;
                let vk = match id.as_str() {
                    "up" => VK_VOLUME_UP,
                    "down" => VK_VOLUME_DOWN,
                    "mute" => VK_VOLUME_MUTE,
                    _ => return Err("Volumen inválido".into()),
                };
                // SAFETY: emit only a fixed volume media key down/up pair.
                unsafe {
                    keybd_event(vk.0 as u8, 0, KEYBD_EVENT_FLAGS(0), 0);
                    keybd_event(vk.0 as u8, 0, KEYEVENTF_KEYUP, 0);
                }
                Ok(())
            }
            "drag" => window.start_dragging(),
            "close" => window.close(),
            "open" if here == "compass" || here == "pet" => {
                if !id.bytes().all(|b| b.is_ascii_lowercase()) {
                    return Err("Destino inválido".into());
                }
                if let Some(w) = a.get_webview_window("main") {
                    w.eval(format!(
                        "window.dispatchEvent(new CustomEvent('forge-island',{{detail:'{id}'}}))"
                    ))
                    .map_err(|e| e.to_string())?;
                    if id != "capture" {
                        super::show_main_window(a);
                    }
                }
                if here == "compass" {
                    window.close()
                } else {
                    Ok(())
                }
            }
            _ => return Err("Operación inválida".into()),
        }
        .map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    match op.as_str() {
        "chord" => CHORD.store(
            match id.as_str() {
                "testing" => u16::MAX,
                "lb" => 0x110,
                "rb" => 0x210,
                "sticks" => 0xc0,
                _ => 0,
            },
            Ordering::Relaxed,
        ),
        "toggle" => toggle(a, &id, id == "ghost" && data == true)?,
        "position" => {
            let x = data["x"].as_i64().ok_or("Sin posición")? as i32;
            let y = data["y"].as_i64().ok_or("Sin posición")? as i32;
            if IDS.contains(&id.as_str()) {
                if let Some(w) = a.get_webview_window(&id) {
                    if let Some(m) = a.monitor_from_point(x.into(), y.into()).ok().flatten() {
                        let s = w.outer_size().map_err(|e| e.to_string())?;
                        let r = m.work_area();
                        let x = x.clamp(
                            r.position.x,
                            r.position.x + r.size.width.saturating_sub(s.width) as i32,
                        );
                        let y = y.clamp(
                            r.position.y,
                            r.position.y + r.size.height.saturating_sub(s.height) as i32,
                        );
                        w.set_position(PhysicalPosition::new(x, y))
                            .map_err(|e| e.to_string())?;
                    }
                }
            }
        }
        #[cfg(windows)]
        "steam" => {
            if !super::shown(&window) {
                return Err("Confirma en la consola".into());
            }
            let app_id = id
                .parse::<u32>()
                .ok()
                .filter(|x| *x > 0)
                .ok_or("Identificador inválido")?;
            let explorer =
                std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows")?)
                    .join("explorer.exe");
            std::process::Command::new(explorer)
                .arg(format!("steam://run/{app_id}"))
                .spawn()
                .map_err(|_| "Steam no disponible")?;
        }
        "status" => {}
        _ => return Err("Operación inválida".into()),
    }
    let mut items = json!({});
    for id in IDS {
        if let Some(p) = a
            .get_webview_window(id)
            .and_then(|w| w.outer_position().ok())
        {
            items[id] = json!({"x":p.x,"y":p.y})
        }
    }
    let screens: Vec<_> = a
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            format!(
                "{}×{} @{},{}",
                m.size().width,
                m.size().height,
                m.position().x,
                m.position().y
            )
        })
        .collect();
    Ok(json!({"items":items,"screens":screens,"shortcut":HOTKEY.load(Ordering::Relaxed)}))
}
static HOTKEY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
#[cfg(windows)]
pub fn listen(app: AppHandle) {
    use windows::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*};
    std::thread::spawn(move || {
        // SAFETY: thread-local hotkey and message queue, MSG owned by this loop.
        unsafe {
            if RegisterHotKey(None, 1, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 0x42).is_err() {
                return;
            }
            HOTKEY.store(true, Ordering::Relaxed);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                if msg.message == WM_HOTKEY {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.eval("window.dispatchEvent(new Event('forge-capture'))");
                    }
                }
            }
        }
    });
}
