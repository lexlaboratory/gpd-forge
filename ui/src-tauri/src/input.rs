// G1618-04 fixed internal ports. Both functions are present in controller mode.
// The mouse remains online while the switch disconnects the XUSB function.
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager};
use windows::core::{w, PCWSTR};
use windows::Win32::Devices::{DeviceAndDriverInstallation::*, Properties::*};

const PAD: &str = r"USB\VID_045E&PID_028E";
const MOUSE: &str = r"USB\VID_2F24&PID_0135";
const PAD_PATH: &str = "PCIROOT(0)#PCI(0803)#PCI(0000)#USBROOT(0)#USB(2)#USB(1)";
const MOUSE_PATH: &str = "PCIROOT(0)#PCI(0803)#PCI(0000)#USBROOT(0)#USB(2)#USB(2)";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Gamepad,
    Mouse,
}

#[derive(Default)]
struct Devices {
    pad: Option<bool>,
    mouse: Option<bool>,
}

impl Devices {
    fn record(&mut self, id: &str, path: &str, started: bool) {
        match (id, path) {
            (PAD, PAD_PATH) => self.pad = Some(started),
            (MOUSE, MOUSE_PATH) => self.mouse = Some(started),
            _ => (),
        }
    }

    fn mode(&self) -> Option<Mode> {
        match (self.mouse, self.pad) {
            (Some(true), Some(true)) => Some(Mode::Gamepad),
            (Some(true), None) => Some(Mode::Mouse),
            _ => None,
        }
    }
}

// Fail closed on PnP races or property errors. Never inspect XInput slots,
// which also include wireless, USB and virtual controllers.
fn detect() -> Option<Mode> {
    let flags = CM_GETIDLIST_FILTER_PRESENT | CM_GETIDLIST_FILTER_ENUMERATOR;
    let mut len = 0;
    let mut devices = Devices::default();
    // SAFETY: CM supplies the required UTF-16 length, the bindings pass the
    // slice capacity, and every instance pointer stays within its backing list.
    unsafe {
        if CM_Get_Device_ID_List_SizeW(&mut len, w!("USB"), flags) != CR_SUCCESS {
            return None;
        }
        let mut list = vec![0u16; len as usize];
        if CM_Get_Device_ID_ListW(w!("USB"), &mut list, flags) != CR_SUCCESS {
            return None;
        }
        for item in list.split_inclusive(|u| *u == 0) {
            if item.last() != Some(&0) {
                return None;
            }
            let name = String::from_utf16_lossy(item).to_ascii_uppercase();
            let Some((id, _)) = name.rsplit_once('\\') else {
                continue;
            };
            if !matches!(id, PAD | MOUSE) {
                continue;
            }
            let mut node = 0;
            if CM_Locate_DevNodeW(&mut node, PCWSTR(item.as_ptr()), CM_LOCATE_DEVNODE_NORMAL)
                != CR_SUCCESS
            {
                return None;
            }
            let mut kind = DEVPROPTYPE::default();
            let mut paths = [0u16; 1024];
            let mut bytes = std::mem::size_of_val(&paths) as u32;
            if CM_Get_DevNode_PropertyW(
                node,
                &DEVPKEY_Device_LocationPaths,
                &mut kind,
                Some(paths.as_mut_ptr().cast()),
                &mut bytes,
                0,
            ) != CR_SUCCESS
                || kind != DEVPROP_TYPE_STRING_LIST
            {
                return None;
            }
            let mut status = CM_DEVNODE_STATUS_FLAGS::default();
            let mut problem = CM_PROB::default();
            if CM_Get_DevNode_Status(&mut status, &mut problem, node, 0) != CR_SUCCESS {
                return None;
            }
            for path in paths[..bytes as usize / 2].split(|u| *u == 0) {
                devices.record(
                    id,
                    &String::from_utf16_lossy(path),
                    status.contains(DN_STARTED) && problem.0 == 0,
                );
            }
        }
    }
    devices.mode()
}

#[derive(Default)]
struct Tracker {
    current: Option<Mode>,
    candidate: Option<Mode>,
    count: u8,
}

impl Tracker {
    fn reset(&mut self) {
        *self = Self::default();
    }
    fn observe(&mut self, sample: Option<Mode>) -> Option<Mode> {
        let Some(mode) = sample else {
            self.reset();
            return None;
        };
        if sample != self.candidate {
            self.count = 0;
            self.candidate = sample;
        }
        self.count = self.count.saturating_add(1);
        if self.count != 3 || self.current == sample {
            return None;
        }
        self.current.replace(mode).map(|_| mode)
    }
}

#[derive(Default)]
pub struct InputMode(Mutex<Option<Mode>>);

#[tauri::command]
pub fn input_mode(state: tauri::State<'_, InputMode>) -> Option<Mode> {
    *state.0.lock().ok()?
}

pub fn listen(app: AppHandle) {
    std::thread::spawn(move || {
        let mut tracker = Tracker::default();
        let mut last = SystemTime::now();
        loop {
            let now = SystemTime::now();
            if !matches!(now.duration_since(last),Ok(delta) if delta < Duration::from_secs(2)) {
                tracker.reset();
            }
            last = now;
            let event = tracker.observe(detect());
            if let Ok(mut mode) = app.state::<InputMode>().0.lock() {
                *mode = tracker.current;
            }
            if let Some(mode) = event {
                super::notice::notify(&app, mode);
            }
            std::thread::sleep(Duration::from_millis(450));
        }
    });
}

#[cfg(test)]
#[test]
#[ignore = "requires a G1618-04 with its internal USB devices"]
fn live_internal_mode() {
    println!("Input: {:?}", detect().expect("internal USB devices"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_internal_usb_paths_count() {
        let mut usb = Devices::default();
        usb.record(PAD, PAD_PATH, true);
        assert_eq!(usb.mode(), None);
        usb.record(MOUSE, MOUSE_PATH, true);
        assert_eq!(usb.mode(), Some(Mode::Gamepad));

        let mut mouse = Devices::default();
        mouse.record(MOUSE, MOUSE_PATH, true);
        mouse.record(PAD, "USBROOT(0)#USB(1)", true);
        mouse.record("BTHENUM", PAD_PATH, true);
        assert_eq!(mouse.mode(), Some(Mode::Mouse));
        mouse.record(PAD, PAD_PATH, false);
        assert_eq!(mouse.mode(), None);
    }

    #[test]
    fn start_bounce_device_loss_and_resume_are_silent() {
        let mut tracker = Tracker::default();
        let pad = Some(Mode::Gamepad);
        let mouse = Some(Mode::Mouse);
        for signal in [pad, pad, pad, mouse, pad, None, mouse, mouse, mouse] {
            assert_eq!(tracker.observe(signal), None);
        }
        assert_eq!(tracker.current, mouse);
        for signal in [pad, pad] {
            assert_eq!(tracker.observe(signal), None);
        }
        assert_eq!(tracker.observe(pad), pad);
        assert_eq!(tracker.observe(pad), None);
        tracker.reset();
        for _ in 0..3 {
            assert_eq!(tracker.observe(mouse), None);
        }
    }
}
