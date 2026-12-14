// WinRT returns angular velocity in degrees/s and acceleration in g.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    gx: f64,
    gy: f64,
    gz: f64,
    ax: f64,
    ay: f64,
    az: f64,
    timestamp_ms: i64,
}

#[cfg(any(windows, test))]
fn unix_ms(ticks: i64) -> Option<i64> {
    const UNIX_EPOCH: i64 = 116_444_736_000_000_000;
    (ticks >= UNIX_EPOCH).then(|| (ticks - UNIX_EPOCH) / 10_000)
}

#[cfg(windows)]
mod stream {
    use super::{unix_ms, Sample};
    use std::{
        sync::{Arc, Mutex},
        time::{Duration, Instant},
    };
    use windows::{Devices::Sensors::*, Foundation::TypedEventHandler};
    type GyroHandler = TypedEventHandler<Gyrometer, GyrometerReadingChangedEventArgs>;
    type AccelHandler = TypedEventHandler<Accelerometer, AccelerometerReadingChangedEventArgs>;
    struct Session {
        gyro: Gyrometer,
        accel: Accelerometer,
        gyro_token: i64,
        accel_token: i64,
        angular: Arc<Mutex<Option<GyrometerReading>>>,
        gravity: Arc<Mutex<Option<AccelerometerReading>>>,
        requested: Instant,
    }
    static SESSION: Mutex<Option<Session>> = Mutex::new(None);
    impl Drop for Session {
        fn drop(&mut self) {
            let _ = self.gyro.RemoveReadingChanged(self.gyro_token);
            let _ = self.accel.RemoveReadingChanged(self.accel_token);
            let _ = self.gyro.SetReportInterval(0);
            let _ = self.accel.SetReportInterval(0);
        }
    }
    impl Session {
        fn open() -> windows::core::Result<Self> {
            let gyro = Gyrometer::GetDefault()?;
            let accel = Accelerometer::GetDefault()?;
            // Request 30 Hz from the Windows sensor broker for the UI session.
            gyro.SetReportInterval(33.max(gyro.MinimumReportInterval()?))?;
            accel.SetReportInterval(33.max(accel.MinimumReportInterval()?))?;
            // A zero threshold here restores the driver's large default deadband.
            // Ask for small nonzero changes so calibration also sees quiet samples.
            if let Ok(t) = gyro.ReportThreshold() {
                t.SetXAxisInDegreesPerSecond(0.001)?;
                t.SetYAxisInDegreesPerSecond(0.001)?;
                t.SetZAxisInDegreesPerSecond(0.001)?;
            }
            if let Ok(t) = accel.ReportThreshold() {
                t.SetXAxisInGForce(0.00001)?;
                t.SetYAxisInGForce(0.00001)?;
                t.SetZAxisInGForce(0.00001)?;
            }
            let angular = Arc::new(Mutex::new(None));
            let gravity = Arc::new(Mutex::new(None));
            let g = angular.clone();
            let a = gravity.clone();
            let gyro_token = gyro.ReadingChanged(&GyroHandler::new(move |_, args| {
                if let Ok(mut latest) = g.lock() {
                    *latest = Some(args.ok()?.Reading()?);
                }
                Ok(())
            }))?;
            let accel_token = accel
                .ReadingChanged(&AccelHandler::new(move |_, args| {
                    if let Ok(mut latest) = a.lock() {
                        *latest = Some(args.ok()?.Reading()?);
                    }
                    Ok(())
                }))
                .inspect_err(|_| {
                    let _ = gyro.RemoveReadingChanged(gyro_token);
                })?;
            Ok(Self {
                gyro,
                accel,
                gyro_token,
                accel_token,
                angular,
                gravity,
                requested: Instant::now(),
            })
        }
        fn sample(&self) -> Option<Sample> {
            let gyro = self.angular.lock().ok()?.clone()?;
            let accel = self.gravity.lock().ok()?.clone()?;
            let timestamp_ms = unix_ms(gyro.Timestamp().ok()?.UniversalTime)?;
            let accel_time = unix_ms(accel.Timestamp().ok()?.UniversalTime)?;
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()?
                .as_millis() as i64;
            if now.abs_diff(timestamp_ms) > 340 || now.abs_diff(accel_time) > 340 {
                return None;
            }
            let values = Sample {
                gx: gyro.AngularVelocityX().ok()?,
                gy: gyro.AngularVelocityY().ok()?,
                gz: gyro.AngularVelocityZ().ok()?,
                ax: accel.AccelerationX().ok()?,
                ay: accel.AccelerationY().ok()?,
                az: accel.AccelerationZ().ok()?,
                timestamp_ms,
            };
            [
                values.gx, values.gy, values.gz, values.ax, values.ay, values.az,
            ]
            .iter()
            .all(|v| v.is_finite())
            .then_some(values)
        }
    }
    #[cfg(test)]
    pub fn stopped() -> bool {
        SESSION.lock().unwrap().is_none()
    }
    pub fn read() -> Option<Sample> {
        let mut session = SESSION.lock().ok()?;
        if session.is_none() {
            *session = Some(Session::open().ok()?);
            // Stop both streams when the UI stops polling, including navigation,
            // minimise, tray hide, and disabled motion. No idle worker remains.
            std::thread::spawn(|| loop {
                std::thread::sleep(Duration::from_millis(250));
                let Ok(mut active) = SESSION.lock() else {
                    return;
                };
                if !active
                    .as_ref()
                    .is_some_and(|s| s.requested.elapsed() < Duration::from_millis(500))
                {
                    *active = None;
                    return;
                }
            });
        }
        // Motionless gyros can stop publishing changes even with low thresholds.
        // Reopen stale streams to get a fresh report without fabricating time.
        else if session.as_ref()?.sample().is_none() {
            *session = None;
            *session = Some(Session::open().ok()?);
        }
        let stream = session.as_mut()?;
        for _ in 0..50 {
            if let Some(value) = stream.sample() {
                stream.requested = Instant::now();
                return Some(value);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        None
    }
}
#[cfg(windows)]
use stream::read;

#[tauri::command]
pub async fn motion_sample(window: tauri::WebviewWindow) -> Option<Sample> {
    if window.label() != "main" || (!super::shown(&window) && !super::link::paired()) {
        return None;
    }
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(read)
        .await
        .ok()
        .flatten();
    #[cfg(not(windows))]
    None
}

#[cfg(all(test, windows))]
#[test]
#[ignore = "requires a physical WinRT IMU"]
fn live_sensor_clock_advances() {
    let first = read().expect("first sample");
    std::thread::sleep(std::time::Duration::from_millis(150));
    let start = std::time::Instant::now();
    let mut second = read().expect("second sample");
    for _ in 0..36 {
        std::thread::sleep(std::time::Duration::from_millis(33));

        second = read().expect("repeated sample");
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap();
    assert!(start.elapsed().as_millis() < 2500, "slow readings");
    assert!(second.timestamp_ms > first.timestamp_ms);
    assert!((now.as_millis() as i64 - second.timestamp_ms).abs() < 1000);
    std::thread::sleep(std::time::Duration::from_millis(950));
    assert!(stream::stopped(), "idle sensors still subscribed");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_winrt_ticks_and_rejects_invalid_timestamps() {
        assert_eq!(unix_ms(116_444_736_000_000_000 + 12_345_678), Some(1234));
        assert_eq!(unix_ms(0), None);
    }
}
