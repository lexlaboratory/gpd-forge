//! PDH data is optional. GPU = busiest hardware engine summed across processes.
use std::{collections::HashMap, time::Duration};
use tauri::{AppHandle, Manager};
use windows::{
    core::{w, PCWSTR},
    Win32::System::Performance::*,
};
fn engines(v: &[PDH_FMT_COUNTERVALUE_ITEM_W]) -> Option<f64> {
    let mut totals = HashMap::new();
    for item in v {
        if item.FmtValue.CStatus > 1 || item.szName.is_null() {
            continue;
        }
        // SAFETY: names and formatted double values are in the live PDH-owned output buffer.
        let Ok(name) = (unsafe { item.szName.to_string() }) else {
            continue;
        };
        if let Some((_, engine)) = name.split_once("_luid_") {
            *totals.entry(engine.to_owned()).or_insert(0.) +=
                unsafe { item.FmtValue.Anonymous.doubleValue };
        }
    }
    totals
        .into_values()
        .reduce(f64::max)
        .map(|v| v.clamp(0., 100.))
}
pub fn listen(a: AppHandle) {
    std::thread::spawn(move || {
        // SAFETY: one query on this thread, handles closed on loop exit. PDH sizes are bytes.
        unsafe {
            let mut q = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut q) != 0 {
                return;
            }
            let mut cpu = PDH_HCOUNTER::default();
            let mut gpu = PDH_HCOUNTER::default();
            let c =
                PdhAddEnglishCounterW(q, w!(r"\Processor(_Total)\% Processor Time"), 0, &mut cpu)
                    == 0;
            let g =
                PdhAddEnglishCounterW(q, w!(r"\GPU Engine(*)\Utilization Percentage"), 0, &mut gpu)
                    == 0;
            PdhCollectQueryData(q);
            loop {
                std::thread::sleep(Duration::from_secs(2));
                let Some(win) = a.get_webview_window("main") else {
                    break;
                };
                let mut v = PDH_FMT_COUNTERVALUE::default();
                let ok = PdhCollectQueryData(q) == 0;
                let cpu = if ok
                    && c
                    && PdhGetFormattedCounterValue(cpu, PDH_FMT_DOUBLE, None, &mut v) == 0
                    && v.CStatus <= 1
                {
                    Some(v.Anonymous.doubleValue)
                } else {
                    None
                };
                let (mut bytes, mut count) = (0, 0);
                let mut usage = None;
                if ok && g {
                    PdhGetFormattedCounterArrayW(gpu, PDH_FMT_DOUBLE, &mut bytes, &mut count, None);
                    if (1..4_000_000).contains(&bytes) {
                        let mut buf =
                            vec![
                                PDH_FMT_COUNTERVALUE_ITEM_W::default();
                                (bytes as usize)
                                    .div_ceil(std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>())
                            ];
                        if PdhGetFormattedCounterArrayW(
                            gpu,
                            PDH_FMT_DOUBLE,
                            &mut bytes,
                            &mut count,
                            Some(buf.as_mut_ptr()),
                        ) == 0
                            && count as usize <= buf.len()
                        {
                            usage = engines(&buf[..count as usize])
                        }
                    }
                }
                let detail = serde_json::json!({"cpu":cpu,"gpu":usage});
                let _ = win.eval(format!(
                    "window.dispatchEvent(new CustomEvent('forge-load',{{detail:{detail}}}))"
                ));
            }
            PdhCloseQuery(q);
        }
    });
}
