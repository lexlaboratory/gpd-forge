// Windows sends DOWN, UP, DBLCLK, UP. Delay only the first left release,
// invalidate it on DBLCLK, and consume the trailing release.
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{
    menu::Menu,
    tray::{MouseButton, MouseButtonState, TrayIconEvent},
    AppHandle,
};

#[derive(Default)]
pub struct Clicks {
    generation: AtomicU64,
    trailing: AtomicBool,
}

impl Clicks {
    fn release(&self) -> Option<u64> {
        if self.trailing.swap(false, Ordering::SeqCst) {
            return None;
        }
        Some(self.generation.fetch_add(1, Ordering::SeqCst) + 1)
    }
    fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.trailing.store(false, Ordering::SeqCst);
    }
    fn double(&self) {
        self.cancel();
        self.trailing.store(true, Ordering::SeqCst);
    }
    fn pending(&self, id: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == id
    }

    pub fn handle(
        self: &Arc<Self>,
        app: &AppHandle,
        event: TrayIconEvent,
        menu: &Menu<tauri::Wry>,
    ) {
        match event {
            TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                self.double();
                super::show_main_window(app);
            }
            TrayIconEvent::Click {
                button: MouseButton::Right,
                button_state: MouseButtonState::Up,
                position,
                ..
            } => {
                self.cancel();
                if cfg!(windows) {
                    super::tray_popup::show(app.clone(), position, menu.clone());
                }
            }
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Down,
                ..
            } => {
                self.cancel();
            }
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                position,
                ..
            } => {
                let Some(id) = self.release() else { return };
                let clicks = self.clone();
                let app = app.clone();
                let menu = menu.clone();
                #[cfg(windows)]
                // SAFETY: no parameters, reads the user's double-click interval.
                let delay =
                    unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime() };
                #[cfg(not(windows))]
                let delay = 0u32;
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(delay.into()));
                    if clicks.pending(id) {
                        super::tray_popup::show(app, position, menu);
                    }
                });
            }
            _ => (),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn single_click_waits_and_double_click_cancels_both_releases() {
        let clicks = Clicks::default();
        let first = clicks.release().unwrap();
        assert!(clicks.pending(first));
        clicks.double();
        assert!(!clicks.pending(first));
        assert_eq!(clicks.release(), None);
        let next = clicks.release().unwrap();
        assert!(clicks.pending(next));
        clicks.cancel();
        assert!(!clicks.pending(next));
    }
}
