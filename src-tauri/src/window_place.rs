//! Size and place of the window, remembered between starts in `window.json` (docs/design/quality-of-life.md).
//!
//! The window starts hidden (`visible` in `tauri.conf.json`), so it never shows at one size and then jumps to another.
//! `restore` always shows it, also when nothing is remembered.

use crate::app_data_file::AppDataFile;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Mutex, PoisonError};
use tauri::{LogicalPosition, LogicalSize, PhysicalPosition, Window, WindowEvent};

const VERSION: u32 = 1;
const FILE: &str = "window.json";
/// `minWidth` and `minHeight` of `tauri.conf.json`.
const MIN_SIZE: (f64, f64) = (820.0, 600.0);
/// So much of the window's top edge must be on a screen, or nobody could drag it back.
const GRIP: (f64, f64) = (160.0, 20.0);

/// Sizes are in points. Positions are in points on macOS and in pixels elsewhere, because only those are the same on
/// every screen of a computer whose screens have different scales.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Place {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    maximized: bool,
}

/// A screen: position as in `Place`, size in the unit of the position, and how many of these units a point has.
#[derive(Clone, Copy)]
struct Screen {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    per_point: f64,
}

#[derive(Serialize, Deserialize)]
struct PlaceFile {
    version: u32,
    window: Place,
}

/// The place to open at, no larger than its screen; `None` when the window could not be reached there.
fn fit(place: Place, screens: &[Screen]) -> Option<Place> {
    let numbers = [place.x, place.y, place.width, place.height];
    if !numbers.iter().all(|number| number.is_finite()) {
        return None;
    }
    screens.iter().find_map(|screen| {
        let right = place.x + place.width * screen.per_point;
        let on_screen = right.min(screen.x + screen.width) - place.x.max(screen.x);
        let grip = (GRIP.0 * screen.per_point, GRIP.1 * screen.per_point);
        let reachable = on_screen >= grip.0
            && place.y >= screen.y
            && place.y + grip.1 <= screen.y + screen.height;
        reachable.then(|| Place {
            width: place
                .width
                .min(screen.width / screen.per_point)
                .max(MIN_SIZE.0),
            height: place
                .height
                .min(screen.height / screen.per_point)
                .max(MIN_SIZE.1),
            ..place
        })
    })
}

pub struct WindowPlace {
    file: AppDataFile,
    now: Mutex<Option<Place>>,
}

impl WindowPlace {
    pub fn new(app_data: &Path) -> Self {
        let file = AppDataFile::new(app_data, FILE);
        let saved = file
            .read()
            .and_then(|bytes| serde_json::from_slice::<PlaceFile>(&bytes).ok())
            .filter(|file| file.version == VERSION)
            .map(|file| file.window);
        Self {
            file,
            now: Mutex::new(saved),
        }
    }

    /// Puts the window where it was and shows it.
    pub fn restore(&self, window: &Window) {
        let saved = *self.now.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(place) = saved.and_then(|place| fit(place, &screens(window))) {
            // First the position: on Windows the size in points depends on the screen.
            let _ = if cfg!(target_os = "macos") {
                window.set_position(LogicalPosition::new(place.x, place.y))
            } else {
                window.set_position(PhysicalPosition::new(place.x as i32, place.y as i32))
            };
            let _ = window.set_size(LogicalSize::new(place.width, place.height));
            if place.maximized {
                let _ = window.maximize();
            }
        }
        let _ = window.show();
        let _ = window.set_focus();
    }

    /// Remembers every change of size or place, but not those of a full-screen, maximized or minimized window: the
    /// size to return to is the one before.
    pub fn on_event(&self, window: &Window, event: &WindowEvent) {
        if !matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_))
            || !window.is_visible().unwrap_or(false)
            || window.is_minimized().unwrap_or(true)
            || window.is_fullscreen().unwrap_or(true)
        {
            return;
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let measured = measure(window, maximized);
        let mut now = self.now.lock().unwrap_or_else(PoisonError::into_inner);
        match (&mut *now, maximized) {
            (Some(place), true) => place.maximized = true,
            _ => *now = measured.or(*now),
        }
    }

    /// Written once, when the app ends. Failing to is no reason to keep it open.
    pub fn save(&self) {
        let place = *self.now.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(window) = place else { return };
        let file = PlaceFile {
            version: VERSION,
            window,
        };
        if let Ok(bytes) = serde_json::to_vec_pretty(&file) {
            let _ = self.file.save(&bytes);
        }
    }
}

fn measure(window: &Window, maximized: bool) -> Option<Place> {
    let scale = window.scale_factor().ok()?;
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    let unit = if cfg!(target_os = "macos") {
        scale
    } else {
        1.0
    };
    Some(Place {
        x: f64::from(position.x) / unit,
        y: f64::from(position.y) / unit,
        width: size.width,
        height: size.height,
        maximized,
    })
}

fn screens(window: &Window) -> Vec<Screen> {
    let monitors = window.available_monitors().unwrap_or_default();
    let screen = |monitor: &tauri::Monitor| {
        let scale = monitor.scale_factor();
        let (unit, per_point) = if cfg!(target_os = "macos") {
            (scale, 1.0)
        } else {
            (1.0, scale)
        };
        Screen {
            x: f64::from(monitor.position().x) / unit,
            y: f64::from(monitor.position().y) / unit,
            width: f64::from(monitor.size().width) / unit,
            height: f64::from(monitor.size().height) / unit,
            per_point,
        }
    };
    monitors.iter().map(screen).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const LAPTOP: Screen = Screen {
        x: 0.0,
        y: 0.0,
        width: 1512.0,
        height: 982.0,
        per_point: 1.0,
    };
    const SECOND: Screen = Screen {
        x: 1512.0,
        y: -200.0,
        width: 3840.0,
        height: 2160.0,
        per_point: 2.0,
    };
    const PLACE: Place = Place {
        x: 100.0,
        y: 50.0,
        width: 1200.0,
        height: 800.0,
        maximized: false,
    };

    #[test]
    fn a_window_opens_where_it_was_while_its_screen_is_there() {
        assert_eq!(fit(PLACE, &[LAPTOP]), Some(PLACE));
        let there = Place {
            x: 2000.0,
            y: -150.0,
            ..PLACE
        };
        assert_eq!(fit(there, &[LAPTOP, SECOND]), Some(there));
        assert_eq!(fit(there, &[LAPTOP]), None);
    }

    #[test]
    fn a_window_partly_outside_opens_only_when_its_top_can_be_reached() {
        let at = |x: f64, y: f64| fit(Place { x, y, ..PLACE }, &[LAPTOP]).is_some();
        assert!(at(-1000.0, 50.0));
        assert!(!at(-1100.0, 50.0));
        assert!(at(1340.0, 50.0));
        assert!(!at(1400.0, 50.0));
        assert!(!at(100.0, -5.0));
        assert!(!at(100.0, 970.0));
        assert!(!at(f64::NAN, 50.0));
    }

    #[test]
    fn a_window_is_never_larger_than_the_screen_or_smaller_than_allowed() {
        let large = Place {
            width: 3000.0,
            height: 2000.0,
            ..PLACE
        };
        let fitted = fit(large, &[LAPTOP]).unwrap();
        assert_eq!((fitted.width, fitted.height), (1512.0, 982.0));
        let on_second = fit(Place { x: 1600.0, ..large }, &[SECOND]).unwrap();
        assert_eq!((on_second.width, on_second.height), (1920.0, 1080.0));
        let small = Place {
            width: 200.0,
            height: 10.0,
            ..PLACE
        };
        let fitted = fit(small, &[LAPTOP]).unwrap();
        assert_eq!((fitted.width, fitted.height), MIN_SIZE);
    }

    #[test]
    fn the_place_survives_a_restart_and_a_damaged_file_counts_as_none() {
        let data = tempfile::tempdir().unwrap();
        let place = |store: &WindowPlace| *store.now.lock().unwrap();
        let first = WindowPlace::new(data.path());
        first.save();
        assert!(!data.path().join(FILE).exists());
        *first.now.lock().unwrap() = Some(PLACE);
        first.save();
        assert_eq!(place(&WindowPlace::new(data.path())), Some(PLACE));
        for text in ["{", r#"{"version":2,"window":{}}"#] {
            fs::write(data.path().join(FILE), text).unwrap();
            assert_eq!(place(&WindowPlace::new(data.path())), None);
        }
    }
}
