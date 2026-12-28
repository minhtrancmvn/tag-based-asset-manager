//! `NSWorkspace` for "Open with". Its calls used here work on any thread.

use super::*;
use block2::RcBlock;
use objc2::runtime::NSObjectProtocol;
use objc2::sel;
use objc2_app_kit::{NSRunningApplication, NSWorkspace, NSWorkspaceOpenConfiguration};
use objc2_foundation::{NSArray, NSError, NSFileManager, NSString, NSURL};
use std::sync::mpsc;
use std::time::Duration;

/// After this long the program is taken as started: macOS may be asking the user something about it.
const ANSWER_WITHIN: Duration = Duration::from_secs(15);

pub(super) const PROGRAM_EXTENSION: &str = "app";

pub(super) fn programs_folder() -> Option<PathBuf> {
    Some("/Applications".into())
}

pub(super) struct System(#[allow(dead_code)] pub tauri::AppHandle);

fn url_of(path: &str) -> objc2::rc::Retained<NSURL> {
    NSURL::fileURLWithPath(&NSString::from_str(path))
}

fn is_application(path: &Path) -> bool {
    extension_of(path) == PROGRAM_EXTENSION && path.join("Contents/Info.plist").is_file()
}

fn program_at(path: &str, by_hand: bool) -> Program {
    let shown = NSFileManager::defaultManager()
        .displayNameAtPath(&NSString::from_str(path))
        .to_string();
    Program {
        path: path.into(),
        // Finder can be set to show the ending.
        name: shown.strip_suffix(".app").unwrap_or(&shown).into(),
        by_hand,
    }
}

fn program_of(url: &NSURL) -> Option<Program> {
    Some(program_at(&url.path()?.to_string(), false))
}

pub(super) fn offered_for(file: &Path) -> Offered {
    let Some(file) = file.to_str() else {
        return Offered::default();
    };
    let workspace = NSWorkspace::sharedWorkspace();
    let url = url_of(file);
    Offered {
        // Only macOS 12 and later have the list.
        programs: if workspace.respondsToSelector(sel!(URLsForApplicationsToOpenURL:)) {
            workspace
                .URLsForApplicationsToOpenURL(&url)
                .iter()
                .filter_map(|url| program_of(&url))
                .collect()
        } else {
            Vec::new()
        },
        default: workspace
            .URLForApplicationToOpenURL(&url)
            .and_then(|url| program_of(&url)),
    }
}

pub(super) fn chosen_program(path: &Path) -> Result<Program, String> {
    let text = path
        .to_str()
        .filter(|_| is_application(path))
        .ok_or("This is not an application")?;
    Ok(program_at(text, true))
}

impl Programs for System {
    fn offered(&self, file: &Path) -> Offered {
        offered_for(file)
    }

    fn is_there(&self, program: &Program) -> bool {
        is_application(Path::new(&program.path))
    }

    fn open(&self, program: &Program, files: &[PathBuf]) -> Result<(), String> {
        if !self.is_there(program) {
            return Err("The program is no longer there".into());
        }
        let urls: Vec<_> = files
            .iter()
            .filter_map(|file| file.to_str())
            .map(url_of)
            .collect();
        let (answer, answered) = mpsc::channel();
        let done = RcBlock::new(move |_: *mut NSRunningApplication, error: *mut NSError| {
            // SAFETY: macOS passes nil or an error that lives through this call.
            let error = unsafe { error.as_ref() }.map(|error| error.localizedDescription());
            let _ = answer.send(error.map(|error| error.to_string()));
        });
        NSWorkspace::sharedWorkspace()
            .openURLs_withApplicationAtURL_configuration_completionHandler(
                &NSArray::from_retained_slice(&urls),
                &url_of(&program.path),
                &NSWorkspaceOpenConfiguration::configuration(),
                Some(&done),
            );
        match answered.recv_timeout(ANSWER_WITHIN) {
            Ok(Some(error)) => Err(error),
            _ => Ok(()),
        }
    }
}
