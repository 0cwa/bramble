//! The vault window's size and place across launches (#303).
//!
//! Saved when the window goes away (a close, Hide to tray, a quit), not on every resize event,
//! which arrives per frame during a drag. Restored by building the window at those bounds (see
//! `lifetime::build_main`) rather than resizing it after: the window is visible from creation, so
//! a resize would show as a jump at every launch.
//!
//! Logical pixels, so a window saved on a 2x screen comes back the same size on a 1x one. A place is
//! kept only while a screen still shows it, or a window saved on an unplugged monitor would come
//! back where nobody can reach it. Wayland neither reports a position nor takes one, so there it is
//! the size alone.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{utils::config::WindowConfig, AppHandle, Manager, Monitor, WebviewWindow};

const FILE: &str = "window.json";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    /// The size above is the one it had before, to come back to when it is un-maximised.
    #[serde(default)]
    pub maximized: bool,
}

/// A screen's usable area (without the menu bar, Dock or taskbar), in logical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Area {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }
}

/// Where the saved window can go on these screens, the primary first.
///
/// The place stands if a screen still shows the middle of its title bar, which is what someone
/// needs to drag it. The size is cut to fit that screen (or the primary one, centred), and the
/// place moved in so all of it shows.
pub fn fit(saved: Bounds, min: (f64, f64), areas: &[Area]) -> Bounds {
    let placed = match (saved.x, saved.y) {
        (Some(x), Some(y)) => areas
            .iter()
            .find(|a| a.contains(x + saved.width / 2.0, y + 8.0)),
        _ => None,
    };
    let screen = placed.or(areas.first());
    let width = screen
        .map_or(saved.width, |a| saved.width.min(a.width))
        .max(min.0);
    let height = screen
        .map_or(saved.height, |a| saved.height.min(a.height))
        .max(min.1);
    let (x, y) = match (placed, saved.x, saved.y) {
        (Some(a), Some(x), Some(y)) => (
            Some(x.min(a.x + a.width - width).max(a.x)),
            Some(y.min(a.y + a.height - height).max(a.y)),
        ),
        _ => (None, None),
    };
    Bounds {
        width,
        height,
        x,
        y,
        maximized: saved.maximized,
    }
}

/// Build the window config at the saved bounds, if there are any that still make sense.
pub fn apply(app: &AppHandle, config: &mut WindowConfig) {
    let Some(saved) = load(app) else { return };
    let primary = app.primary_monitor().ok().flatten();
    let mut monitors = app.available_monitors().unwrap_or_default();
    if let Some(p) = &primary {
        monitors.sort_by_key(|m| m.position() != p.position());
    }
    let areas: Vec<Area> = monitors.iter().map(area_of).collect();
    let min = (
        config.min_width.unwrap_or(0.0),
        config.min_height.unwrap_or(0.0),
    );
    let fitted = fit(saved, min, &areas);
    config.width = fitted.width;
    config.height = fitted.height;
    config.maximized = fitted.maximized;
    if let (Some(x), Some(y)) = (fitted.x, fitted.y) {
        config.x = Some(x);
        config.y = Some(y);
        config.center = false;
    }
}

/// Remember where the window is now. Not while minimised or full screen, where its size says
/// nothing about the window someone arranged.
pub fn save(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let app = window.app_handle();
    let bounds = if window.is_maximized().unwrap_or(false) {
        // A maximised window is the screen's size; keep the one it had before.
        match load(app).or_else(|| default_bounds(app)) {
            Some(before) => Bounds {
                maximized: true,
                ..before
            },
            None => return,
        }
    } else {
        let (Ok(scale), Ok(size)) = (window.scale_factor(), window.inner_size()) else {
            return;
        };
        // A window on its way out can report nothing, which must not replace what it had.
        if size.width == 0 || size.height == 0 {
            return;
        }
        let size = size.to_logical::<f64>(scale);
        let place = if crate::lifetime::wayland() {
            None
        } else {
            window
                .outer_position()
                .ok()
                .map(|p| p.to_logical::<f64>(scale))
        };
        Bounds {
            width: size.width,
            height: size.height,
            x: place.map(|p| p.x),
            y: place.map(|p| p.y),
            maximized: false,
        }
    };
    if let Err(e) = write(app, &bounds) {
        log::warn!("window bounds not saved: {e}");
    }
}

fn area_of(m: &Monitor) -> Area {
    let scale = m.scale_factor();
    let work = m.work_area();
    Area {
        x: f64::from(work.position.x) / scale,
        y: f64::from(work.position.y) / scale,
        width: f64::from(work.size.width) / scale,
        height: f64::from(work.size.height) / scale,
    }
}

fn default_bounds(app: &AppHandle) -> Option<Bounds> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == crate::lifetime::MAIN)?;
    Some(Bounds {
        width: config.width,
        height: config.height,
        x: None,
        y: None,
        maximized: false,
    })
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(FILE))
}

fn load(app: &AppHandle) -> Option<Bounds> {
    let text = std::fs::read_to_string(path(app)?).ok()?;
    let b: Bounds = serde_json::from_str(&text).ok()?;
    let finite = [Some(b.width), Some(b.height), b.x, b.y]
        .into_iter()
        .flatten()
        .all(f64::is_finite);
    (finite && b.width > 0.0 && b.height > 0.0).then_some(b)
}

fn write(app: &AppHandle, bounds: &Bounds) -> Result<(), String> {
    let path = path(app).ok_or("no config dir")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string(bounds).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: (f64, f64) = (420.0, 420.0);
    const LAPTOP: Area = Area {
        x: 0.0,
        y: 25.0,
        width: 1440.0,
        height: 875.0,
    };
    const RIGHT: Area = Area {
        x: 1440.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
    };

    fn at(width: f64, height: f64, x: f64, y: f64) -> Bounds {
        Bounds {
            width,
            height,
            x: Some(x),
            y: Some(y),
            maximized: false,
        }
    }

    #[test]
    fn keeps_a_window_where_it_was() {
        let saved = at(800.0, 900.0, 1600.0, 40.0);
        assert_eq!(fit(saved, MIN, &[LAPTOP, RIGHT]), saved);
    }

    #[test]
    fn centres_a_window_whose_screen_is_gone() {
        let fitted = fit(at(800.0, 700.0, 1600.0, 40.0), MIN, &[LAPTOP]);
        assert_eq!((fitted.x, fitted.y), (None, None));
        assert_eq!((fitted.width, fitted.height), (800.0, 700.0));
    }

    #[test]
    fn shrinks_to_a_smaller_screen_and_moves_in_to_show_all_of_it() {
        let fitted = fit(at(1000.0, 1050.0, 900.0, 30.0), MIN, &[LAPTOP]);
        assert_eq!((fitted.width, fitted.height), (1000.0, 875.0));
        assert_eq!((fitted.x, fitted.y), (Some(440.0), Some(25.0)));
    }

    #[test]
    fn never_goes_below_the_minimum() {
        let fitted = fit(at(200.0, 100.0, 10.0, 30.0), MIN, &[LAPTOP]);
        assert_eq!((fitted.width, fitted.height), (420.0, 420.0));
    }

    #[test]
    fn takes_the_size_alone_without_a_place() {
        let saved = Bounds {
            width: 700.0,
            height: 800.0,
            x: None,
            y: None,
            maximized: true,
        };
        assert_eq!(fit(saved, MIN, &[LAPTOP]), saved);
    }

    #[test]
    fn reads_a_file_without_a_place() {
        let b: Bounds = serde_json::from_str(r#"{"width":700,"height":800}"#).unwrap();
        assert_eq!((b.x, b.maximized), (None, false));
    }
}
