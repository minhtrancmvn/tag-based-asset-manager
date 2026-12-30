//! The Windows part of dragging out: the shell's own drag, with its picture, cursor and Escape.

use super::super::open_with::data_object;
use super::*;
use std::sync::mpsc;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Ole::{
    IDropSource, OleInitialize, OleUninitialize, DROPEFFECT_COPY, DROPEFFECT_NONE,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::Shell::SHDoDragDrop;
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};

/// Balances a successful `OleInitialize` on this thread.
pub(in crate::backend) struct Ole;
impl Ole {
    pub(in crate::backend) fn start() -> Result<Self, String> {
        // SAFETY: balanced in `drop`.
        unsafe { OleInitialize(None) }.map_err(|error| error.to_string())?;
        Ok(Self)
    }
}
impl Drop for Ole {
    fn drop(&mut self) {
        // SAFETY: `OleInitialize` succeeded on this thread.
        unsafe { OleUninitialize() }
    }
}

/// Waits for the end of the drag, so never call it on the main thread.
pub(super) fn drag(window: &tauri::WebviewWindow, paths: Vec<PathBuf>) -> Result<bool, String> {
    let (ended, wait) = mpsc::channel();
    let target = window.clone();
    // The drag has to run on the thread of the window that was pressed. It handles messages until the drop.
    window
        .run_on_main_thread(move || {
            let _ = ended.send(run(&target, &paths));
        })
        .map_err(|error| error.to_string())?;
    wait.recv().unwrap_or(Ok(false))
}

fn run(window: &tauri::WebviewWindow, paths: &[PathBuf]) -> Result<bool, String> {
    let _ole = Ole::start()?;
    let files = data_object(paths).map_err(|error| error.to_string())?;
    let handle = window.hwnd().map_err(|error| error.to_string())?;
    // The button may be up by now, and there is nothing left to drag then.
    if !button_is_down() {
        return Ok(false);
    }
    // SAFETY: the window is alive and this is its thread. Copy only: a move would take the file from the library and
    // leave its tags behind.
    let effect = unsafe {
        SHDoDragDrop(
            Some(HWND(handle.0)),
            &files,
            None::<&IDropSource>,
            DROPEFFECT_COPY,
        )
    }
    .map_err(|error| error.to_string())?;
    Ok(effect != DROPEFFECT_NONE)
}

/// The button people drag with, which is the right one after "Switch primary and secondary buttons".
fn button_is_down() -> bool {
    // SAFETY: neither call takes a pointer.
    unsafe {
        let button = if GetSystemMetrics(SM_SWAPBUTTON) == 0 {
            VK_LBUTTON
        } else {
            VK_RBUTTON
        };
        GetAsyncKeyState(i32::from(button.0)) < 0
    }
}
