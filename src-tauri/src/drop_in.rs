//! Files dragged from another program onto the window. The paths stay here; the page gets a position, a number of items
//! and, after a drop, a random ID. Rules: `docs/design/drag-in.md`.

use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};
use tauri::ipc::Channel;
use tauri::{DragDropEvent, State};

/// What the page hears about a drag. Positions are in the page's own units, but count from the top of the web view, which
/// on newer macOS versions reaches under the title bar while the page starts below it. `view_height` tells the page how
/// far.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(
    tag = "phase",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DropSignal {
    Over {
        x: f64,
        y: f64,
        view_height: f64,
        count: usize,
    },
    Dropped {
        x: f64,
        y: f64,
        view_height: f64,
        count: usize,
        drop_id: String,
    },
    Left,
}

#[derive(Default)]
struct Drops {
    listener: Option<Channel<DropSignal>>,
    /// Items of the drag over the window. None for a drag without files.
    count: usize,
    /// The latest drop only.
    latest: Option<(String, Vec<PathBuf>)>,
}

#[derive(Default)]
pub struct DropState(Mutex<Drops>);

impl DropState {
    fn lock(&self) -> MutexGuard<'_, Drops> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Paths of the drop with this ID, while it is the latest.
    pub(crate) fn paths(&self, drop_id: &str) -> Option<Vec<PathBuf>> {
        let drops = self.lock();
        let (id, paths) = drops.latest.as_ref()?;
        (id == drop_id).then(|| paths.clone())
    }

    pub(crate) fn forget(&self, drop_id: &str) {
        let mut drops = self.lock();
        if drops.latest.as_ref().is_some_and(|(id, _)| id == drop_id) {
            drops.latest = None;
        }
    }

    #[cfg(test)]
    pub(crate) fn with_drop(drop_id: &str, paths: Vec<PathBuf>) -> Self {
        Self(Mutex::new(Drops {
            latest: Some((drop_id.to_string(), paths)),
            ..Drops::default()
        }))
    }

    /// `scale` is the window's scale factor, `view_height` the height of its contents in the page's units.
    pub(crate) fn on_event(&self, event: &DragDropEvent, scale: f64, view_height: f64) {
        let mut drops = self.lock();
        let Some(signal) = drops.signal(event, scale, view_height) else {
            return;
        };
        let listener = drops.listener.clone();
        drop(drops);
        if let Some(listener) = listener {
            let _ = listener.send(signal);
        }
    }
}

impl Drops {
    fn signal(
        &mut self,
        event: &DragDropEvent,
        scale: f64,
        view_height: f64,
    ) -> Option<DropSignal> {
        // On macOS the position comes in points, although its type says pixels.
        let scale = if cfg!(target_os = "macos") {
            1.0
        } else {
            scale
        };
        match event {
            DragDropEvent::Enter { paths, position } => {
                self.count = paths.len();
                self.latest = None;
                (self.count > 0).then_some(DropSignal::Over {
                    x: position.x / scale,
                    y: position.y / scale,
                    view_height,
                    count: self.count,
                })
            }
            DragDropEvent::Over { position } => (self.count > 0).then_some(DropSignal::Over {
                x: position.x / scale,
                y: position.y / scale,
                view_height,
                count: self.count,
            }),
            DragDropEvent::Drop { paths, position } => {
                self.count = 0;
                if paths.is_empty() {
                    return None;
                }
                let drop_id = uuid::Uuid::new_v4().to_string();
                self.latest = Some((drop_id.clone(), paths.clone()));
                Some(DropSignal::Dropped {
                    x: position.x / scale,
                    y: position.y / scale,
                    view_height,
                    count: paths.len(),
                    drop_id,
                })
            }
            DragDropEvent::Leave => {
                let had_files = std::mem::take(&mut self.count) > 0;
                had_files.then_some(DropSignal::Left)
            }
            _ => None,
        }
    }
}

/// The page listens from now on. A reloaded page takes the place of the one before.
#[tauri::command]
pub fn watch_drops(on_signal: Channel<DropSignal>, drops: State<'_, DropState>) {
    drops.lock().listener = Some(on_signal);
}

/// The page is done with a drop it won't add.
#[tauri::command]
pub fn forget_drop(drop_id: String, drops: State<'_, DropState>) {
    drops.forget(&drop_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::PhysicalPosition;

    fn at(x: f64, y: f64) -> PhysicalPosition<f64> {
        PhysicalPosition::new(x, y)
    }

    #[test]
    fn a_drop_names_no_path_and_only_the_latest_is_kept() {
        let mut drops = Drops::default();
        let paths = vec![PathBuf::from("/secret/a.stl"), PathBuf::from("/secret/b")];
        let enter = DragDropEvent::Enter {
            paths: paths.clone(),
            position: at(20.0, 40.0),
        };
        assert!(matches!(
            drops.signal(&enter, 1.0, 700.0),
            Some(DropSignal::Over { count: 2, .. })
        ));
        let event = DragDropEvent::Drop {
            paths: paths.clone(),
            position: at(20.0, 40.0),
        };
        let signal = drops.signal(&event, 1.0, 700.0).unwrap();
        let text = serde_json::to_string(&signal).unwrap();
        assert!(!text.contains("secret"), "{text}");
        assert!(text.contains(r#""phase":"dropped""#) && text.contains(r#""dropId":""#));
        let first = drops.latest.clone().unwrap();
        assert_eq!(first.1, paths);
        drops.signal(&event, 1.0, 700.0);
        assert_ne!(drops.latest.clone().unwrap().0, first.0);
        drops.signal(&enter, 1.0, 700.0);
        assert!(drops.latest.is_none());
    }

    #[test]
    fn a_drag_without_files_says_nothing() {
        let mut drops = Drops::default();
        for event in [
            DragDropEvent::Enter {
                paths: vec![],
                position: at(1.0, 1.0),
            },
            DragDropEvent::Over {
                position: at(2.0, 2.0),
            },
            DragDropEvent::Drop {
                paths: vec![],
                position: at(2.0, 2.0),
            },
            DragDropEvent::Leave,
        ] {
            assert_eq!(drops.signal(&event, 2.0, 700.0), None);
        }
    }

    #[test]
    fn positions_fit_the_page() {
        let mut drops = Drops {
            count: 1,
            ..Drops::default()
        };
        let over = DragDropEvent::Over {
            position: at(300.0, 150.0),
        };
        let expected = if cfg!(target_os = "macos") {
            (300.0, 150.0)
        } else {
            (200.0, 100.0)
        };
        assert_eq!(
            drops.signal(&over, 1.5, 700.0),
            Some(DropSignal::Over {
                x: expected.0,
                y: expected.1,
                view_height: 700.0,
                count: 1
            })
        );
    }
}
