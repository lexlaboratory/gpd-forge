// Desktop notification-area artwork and the read-only, non-activating preview.
use std::{
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};
use tauri::{
    image::Image, tray::TrayIconEvent, AppHandle, Manager, PhysicalPosition, PhysicalSize,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

pub const ID: &str = "gpd-forge-tray";
const LABEL: &str = "peek";
const DWELL: Duration = Duration::from_millis(300);
const POLL: Duration = Duration::from_secs(2);
const EDGE: u32 = 32;
const BRIDGE: &str = "window.__forgePeek={visible:true};";

fn valid_icon(source: &str, bytes: usize) -> bool {
    source == "main" && bytes == (EDGE * EDGE * 4) as usize
}

#[tauri::command]
pub async fn smart_icon(window: WebviewWindow, rgba: Vec<u8>, hover: bool) -> Result<(), String> {
    if !valid_icon(window.label(), rgba.len()) {
        return Err("Invalid tray image or window".into());
    }
    let app = window.app_handle();
    let tray = app.tray_by_id(ID).ok_or("Tray unavailable")?;
    let controller = app.state::<Controller>();
    controller.update(|s| {
        s.enabled = hover;
        if !hover {
            s.clear()
        }
    });
    tray.set_icon(Some(Image::new_owned(rgba, EDGE, EDGE)))
        .map_err(|e| e.to_string())
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl Bounds {
    fn contains(self, point: PhysicalPosition<f64>) -> bool {
        let x = point.x - self.x as f64;
        let y = point.y - self.y as f64;
        x >= 0. && y >= 0. && x < self.width as f64 && y < self.height as f64
    }
}

#[derive(Default, Clone, Copy, PartialEq)]
struct State {
    enabled: bool,
    bounds: Option<Bounds>,
    since: Option<Instant>,
}

impl State {
    fn clear(&mut self) {
        self.bounds = None;
        self.since = None;
    }
    fn enter(&mut self, bounds: Bounds, now: Instant) {
        if self.enabled && self.bounds != Some(bounds) {
            self.bounds = Some(bounds);
            self.since = Some(now);
        }
    }
    fn clicked(&mut self, bounds: Bounds) {
        // No preview until the cursor leaves. A first left click is still
        // waiting for a possible second click for longer than DWELL.
        self.bounds = self.enabled.then_some(bounds);
        self.since = None;
    }
    fn due(self, now: Instant) -> bool {
        self.since.is_some_and(|t| now.duration_since(t) >= DWELL)
    }
}

pub struct Controller {
    state: Mutex<State>,
    wake: mpsc::SyncSender<()>,
}

impl Controller {
    fn update(&self, action: impl FnOnce(&mut State)) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let old = *state;
        action(&mut state);
        if *state != old {
            let _ = self.wake.try_send(());
        }
    }

    pub fn handle(&self, event: &TrayIconEvent) {
        use TrayIconEvent::*;
        let rect = match event {
            Enter { rect, .. }
            | Move { rect, .. }
            | Click { rect, .. }
            | DoubleClick { rect, .. } => rect,
            Leave { .. } => return self.update(State::clear),
            _ => return,
        };
        // tray-icon reports physical screen pixels for both fields.
        let pos = rect.position.to_physical::<i32>(1.);
        let size = rect.size.to_physical::<u32>(1.);
        let bounds = Bounds {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };
        self.update(|s| match event {
            Enter { .. } | Move { .. } => s.enter(bounds, Instant::now()),
            _ => s.clicked(bounds),
        });
    }

    fn current(&self, app: &AppHandle) -> State {
        let state = self.state.lock().map(|s| *s).unwrap_or_default();
        // Windows can skip Leave after a single mouse movement. Recheck the
        // actual pointer before presenting and while the preview is visible.
        if let Some(bounds) = state.bounds {
            if !app.cursor_position().is_ok_and(|p| bounds.contains(p)) {
                self.update(|s| {
                    if *s == state {
                        s.clear()
                    }
                });
                return State::default();
            }
        }
        state
    }
}

pub fn watch(app: AppHandle) {
    let (wake, rx) = mpsc::sync_channel(1);
    let controller = Controller {
        state: Mutex::default(),
        wake,
    };
    app.manage(controller);
    std::thread::spawn(move || {
        let controller = app.state::<Controller>();
        let mut next = Instant::now() + POLL;
        let mut visible = None;
        loop {
            let state = controller.current(&app);
            let now = Instant::now();
            if now >= next {
                next = now + POLL;
                if let Some(main) = app.get_webview_window("main").filter(|w| !super::shown(w)) {
                    let _ = main.eval("window.dispatchEvent(new Event('forge-tray-poll'));");
                }
            }
            if visible.is_some() && visible != state.since {
                hide(&app);
                visible = None;
            }
            if visible.is_none() && state.due(now) {
                if let Some(bounds) = state.bounds {
                    if show(&app, bounds, &controller, state).unwrap_or(false) {
                        visible = state.since;
                    } else {
                        controller.update(|s| {
                            if *s == state {
                                s.since = None
                            }
                        });
                    }
                }
            }
            let mut delay = next.saturating_duration_since(Instant::now());
            if state.bounds.is_some() {
                delay = delay.min(Duration::from_millis(75));
            }
            if matches!(
                rx.recv_timeout(delay),
                Err(mpsc::RecvTimeoutError::Disconnected)
            ) {
                break;
            }
        }
    });
}

fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.eval(
            "window.__forgePeek.visible=false;window.dispatchEvent(new Event('forge-peek-hide'));",
        );
        #[cfg(windows)]
        // Match SW_SHOWNOACTIVATE directly. The shell still considers
        // this initially hidden window invisible after a native show.
        if let Ok(hwnd) = w.hwnd() {
            use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
            // SAFETY: HWND belongs to this preview window.
            unsafe {
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
        }
        #[cfg(not(windows))]
        let _ = w.hide();
    }
}

// At the top/left edge, use the far end of the icon when flipping the
// card to the other side. This also works inside the Windows overflow tray.
fn peek_axis(
    origin: i32,
    icon_side: u32,
    start: i32,
    length: u32,
    logical: f64,
    scale: f64,
) -> (i32, u32) {
    use super::tray_popup::axis;
    let (position, size) = axis(origin as f64, start, length, logical, scale);
    if position >= origin {
        let gap = (8. * scale).round().min(length as f64 / 2.) as i32;
        (
            (position + icon_side as i32).min(start + length as i32 - gap - size as i32),
            size,
        )
    } else {
        (position, size)
    }
}

fn show(
    app: &AppHandle,
    bounds: Bounds,
    controller: &Controller,
    expected: State,
) -> tauri::Result<bool> {
    if app
        .get_webview_window(super::tray_popup::LABEL)
        .is_some_and(|w| super::shown(&w))
    {
        return Ok(false);
    }
    let Some(monitor) = app
        .monitor_from_point(bounds.x as f64, bounds.y as f64)?
        .or(app.primary_monitor()?)
    else {
        return Ok(false);
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let (x, width) = peek_axis(
        bounds.x,
        bounds.width,
        area.position.x,
        area.size.width,
        288.,
        scale,
    );
    let (y, height) = peek_axis(
        bounds.y,
        bounds.height,
        area.position.y,
        area.size.height,
        276.,
        scale,
    );
    let window = match app.get_webview_window(LABEL) {
        Some(w) => w,
        None => WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("peek.html".into()))
            .title("GPD Forge · Vista rápida")
            .visible(false)
            .focused(false)
            .focusable(false)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .inner_size(288., 276.)
            .initialization_script(BRIDGE)
            .build()?,
    };
    window.set_ignore_cursor_events(true)?;
    window.set_position(PhysicalPosition::new(x, y))?;
    window.set_size(PhysicalSize::new(width, height))?;
    if controller.current(app) != expected {
        hide(app);
        return Ok(false);
    }
    window.eval(
        "window.__forgePeek.visible=true;window.dispatchEvent(new Event('forge-peek-show'));",
    )?;
    #[cfg(windows)]
    // SAFETY: the window owns the valid HWND and must not activate over a game.
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
        let _ = ShowWindow(window.hwnd()?, SW_SHOWNOACTIVATE);
    }
    #[cfg(not(windows))]
    window.show()?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ICON: Bounds = Bounds {
        x: -100,
        y: 70,
        width: 32,
        height: 18,
    };

    #[test]
    fn accepts_only_one_main_window_rgba_image() {
        assert!(valid_icon("main", 4096));
        for bytes in [0, 4095, 4097, 16384] {
            assert!(!valid_icon("main", bytes));
        }
        for window in ["peek", "tray", "notice", "quick-panel"] {
            assert!(!valid_icon(window, 4096));
        }
    }

    #[test]
    fn movement_does_not_restart_dwell_and_click_suppresses_hover_until_exit() {
        let mut state = State::default();
        let start = Instant::now();
        state.enter(ICON, start);
        assert!(!state.due(start + POLL));
        state.enabled = true;
        state.enter(ICON, start);
        state.enter(ICON, start + Duration::from_millis(285));
        assert!(!state.due(start + Duration::from_millis(299)));
        assert!(state.due(start + DWELL));
        state.clicked(ICON);
        state.enter(ICON, start + DWELL);
        assert!(!state.due(start + POLL));
        state.clear();
        state.enter(ICON, start + POLL);
        assert!(state.due(start + POLL + DWELL));
        state.clear();
        assert!(!state.due(start + POLL + DWELL));
    }

    #[test]
    fn bounds_are_half_open_on_negative_monitors() {
        assert!(ICON.contains(PhysicalPosition::new(-100., 70.)));
        assert!(ICON.contains(PhysicalPosition::new(-69., 87.)));
        assert!(!ICON.contains(PhysicalPosition::new(-68., 70.)));
        assert!(!ICON.contains(PhysicalPosition::new(-100., 88.)));
    }

    #[test]
    fn card_clears_top_tray_and_stays_in_work_area() {
        assert_eq!(peek_axis(40, 32, 0, 920, 276., 1.5), (84, 414));
        assert_eq!(peek_axis(-80, 32, -1920, 1920, 288., 1.5), (-524, 432));
        assert_eq!(peek_axis(1, 32, 0, 300, 288., 2.), (16, 268));
    }
}
