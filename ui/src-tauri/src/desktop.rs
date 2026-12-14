// Work areas and native frame dimensions are physical pixels.
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

pub fn fit_main(window: &WebviewWindow) -> tauri::Result<()> {
    let Some(monitor) = window.current_monitor()?.or(window.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let outer = window.outer_size()?;
    let inner = window.inner_size()?;
    let (x, w) = main_axis(
        area.position.x,
        area.size.width,
        scale,
        outer.width.saturating_sub(inner.width),
        1120.,
        360.,
    );
    let (y, h) = main_axis(
        area.position.y,
        area.size.height,
        scale,
        outer.height.saturating_sub(inner.height),
        740.,
        460.,
    );
    window.set_size(PhysicalSize::new(w, h))?;
    window.set_position(PhysicalPosition::new(x, y))
}

fn main_axis(
    start: i32,
    length: u32,
    scale: f64,
    frame: u32,
    ideal: f64,
    minimum: f64,
) -> (i32, u32) {
    let space = length.saturating_sub(frame);
    let size = space.saturating_sub((32. * scale).round() as u32).clamp(
        (minimum * scale).round() as u32,
        (ideal * scale).round() as u32,
    );
    (start + (space.saturating_sub(size) / 2) as i32, size)
}

#[cfg(any(windows, test))]
pub fn notice_axis(start: i32, length: u32, scale: f64, logical: f64) -> (i32, u32) {
    let gap = ((16. * scale).round() as u32).min(length / 2);
    let size = ((logical * scale).round() as u32).min(length - 2 * gap);
    (start + (length - gap - size) as i32, size)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centers_main_in_work_area_including_windows_chrome() {
        assert_eq!(main_axis(-1920, 1920, 1., 16, 1120., 360.), (-1528, 1120));
        assert_eq!(main_axis(48, 1032, 2., 64, 740., 460.), (72, 920));
        assert_eq!(main_axis(0, 840, 1.5, 60, 740., 460.), (24, 732));
    }

    #[test]
    fn notice_uses_bottom_right_and_fits_small_screens() {
        assert_eq!(notice_axis(-1920, 1920, 1.5, 396.), (-618, 594));
        assert_eq!(notice_axis(40, 320, 1., 396.), (56, 288));
    }
}
