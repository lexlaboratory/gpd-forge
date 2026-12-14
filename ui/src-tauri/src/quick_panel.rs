// GPD Forge — controller shortcut and in-game panel. GPL-3.0-or-later.
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LABEL: &str = "quick-panel";
static OPENING: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub async fn close_quick_panel(window: WebviewWindow, show_main: bool) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Wrong window".into());
    }
    if show_main {
        super::show_main_window(window.app_handle());
    }
    window.close().map_err(|e| e.to_string())
}

// WebView2 creation must not block the main event loop. Destroy the window on close so
// no hidden webview keeps polling telemetry and re-opening always reads fresh controls.
pub fn toggle(app: AppHandle) {
    if OPENING.swap(true, Ordering::AcqRel) {
        return;
    }
    thread::spawn(move || {
        if let Err(e) = toggle_window(app) {
            eprintln!("Panel rápido: {e}");
        }
        OPENING.store(false, Ordering::Release);
    });
}

fn toggle_window(app: AppHandle) -> tauri::Result<()> {
    if let Some(win) = app.get_webview_window(LABEL) {
        return win.close();
    }
    let mut builder =
        WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("overlay.html".into()))
            .title("GPD Forge · Panel rápido")
            .always_on_top(true)
            .decorations(false)
            .resizable(false)
            .skip_taskbar(true)
            .inner_size(360.0, 630.0)
            .focused(true);
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(m) = monitor {
        let area = m.work_area();
        let scale = m.scale_factor();
        let screen = area.size.to_logical::<f64>(scale);
        let origin = area.position.to_logical::<f64>(scale);
        let w = (screen.width - 20.0).min(360.0);
        let h = (screen.height - 20.0).min(720.0);
        builder = builder.inner_size(w, h).position(
            origin.x + screen.width - w - 10.0,
            origin.y + (screen.height - h) / 2.0,
        );
    }
    builder.build()?.set_focus()
}

// START + BACK must be held on one controller for half a second. Latch until release.
#[derive(Default)]
struct Chord {
    since: Option<u64>,
    fired: bool,
}
impl Chord {
    fn update(&mut self, buttons: u16, now: u64) -> bool {
        if buttons & 0x30 != 0x30 {
            *self = Self::default();
            return false;
        }
        let elapsed = now.saturating_sub(*self.since.get_or_insert(now));
        if elapsed < 500 || self.fired {
            return false;
        }
        self.fired = true;
        true
    }
}

#[cfg(windows)]
pub fn listen(app: AppHandle) {
    use std::time::{Duration, Instant};
    // XINPUT_STATE = packet number + 12-byte XINPUT_GAMEPAD.
    #[repr(C)]
    #[derive(Default)]
    struct State {
        packet: u32,
        buttons: u16,
        triggers: [u8; 2],
        axes: [i16; 4],
    }
    #[link(name = "xinput")]
    extern "system" {
        fn XInputGetState(index: u32, state: *mut State) -> u32;
    }
    thread::spawn(move || {
        let start = Instant::now();
        let mut chords: [Chord; 4] = Default::default();
        let mut radial: [Chord; 4] = Default::default();
        let mut retry = [0u64; 4];
        loop {
            let now = start.elapsed().as_millis() as u64;
            let mut fire = false;
            let mut wheel = false;
            let mask = super::islands::CHORD.load(Ordering::Relaxed);
            for (i, chord) in chords.iter_mut().enumerate() {
                if now < retry[i] {
                    continue;
                }
                let mut state = State::default();
                // SAFETY: i is a valid XInput slot and State has the documented layout.
                if unsafe { XInputGetState(i as u32, &mut state) } != 0 {
                    retry[i] = now + 2000;
                    *chord = Chord::default();
                    radial[i] = Chord::default();
                    continue;
                }
                if mask == u16::MAX {
                    radial[i] = Chord::default();
                    *chord = Chord::default();
                    continue;
                }
                let held = mask != 0 && state.buttons & mask == mask;
                wheel |= radial[i].update(if held { 0x30 } else { 0 }, now);
                fire |= chord.update(if held { 0 } else { state.buttons }, now);
            }
            if wheel {
                super::islands::compass(app.clone());
            } else if fire {
                toggle(app.clone());
            }
            thread::sleep(Duration::from_millis(70));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shortcut_requires_hold_and_release() {
        let mut c = Chord::default();
        assert!(!c.update(0x10, 0));
        assert!(!c.update(0x30, 100));
        assert!(!c.update(0x30, 599));
        assert!(c.update(0x30, 600));
        assert!(!c.update(0x30, 3000));
        assert!(!c.update(0x20, 3100));
        assert!(!c.update(0x30, 3200));
        assert!(c.update(0x30, 3700));
    }
}
