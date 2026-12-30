//! The shell's programs for "Open with". Those it offers are asked for by file type and started by the shell; a program
//! chosen by hand is started directly.

use super::*;
use crate::shown_path::shown_path;
use std::process::Command;
use std::sync::mpsc;
use std::time::Duration;
use windows::core::{Result as WinResult, HSTRING, PWSTR};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, IDataObject, COINIT_APARTMENTTHREADED,
    COINIT_DISABLE_OLE1DDE,
};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    AssocQueryStringW, BHID_DataObject, IAssocHandler, IAssocHandlerInvoker, ILFree,
    SHAssocEnumHandlers, SHCreateShellItemArrayFromIDLists, SHParseDisplayName, ASSOCF_NONE,
    ASSOCSTR_EXECUTABLE, ASSOC_FILTER_RECOMMENDED,
};

/// After this long the program is taken as started: Windows may be asking the user something about it.
const ANSWER_WITHIN: Duration = Duration::from_secs(15);

pub(super) const PROGRAM_EXTENSION: &str = "exe";

pub(super) fn programs_folder() -> Option<PathBuf> {
    std::env::var_os("ProgramFiles").map(PathBuf::from)
}

pub(super) struct System(pub tauri::AppHandle);

/// Balances a successful `CoInitializeEx` on this thread.
struct Com(bool);
impl Com {
    fn start() -> Self {
        // SAFETY: balanced in `drop`. An error means the thread already runs COM in another mode, which works as well.
        Self(unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).is_ok()
        })
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: `CoInitializeEx` succeeded on this thread.
            unsafe { CoUninitialize() }
        }
    }
}

fn is_program(path: &Path) -> bool {
    extension_of(path) == PROGRAM_EXTENSION && path.is_file()
}

/// Reads and frees a string the shell allocated.
fn taken(text: WinResult<PWSTR>) -> Option<String> {
    let text = text.ok().filter(|text| !text.is_null())?;
    // SAFETY: the shell allocated the string for the caller; it is read once and then freed once.
    unsafe {
        let read = text.to_string().ok();
        CoTaskMemFree(Some(text.0 as *const _));
        read
    }
}

/// With the dot, as the shell wants it.
fn dotted(file: &Path) -> Option<HSTRING> {
    let extension = file.extension()?.to_str()?;
    Some(HSTRING::from(format!(".{extension}")))
}

/// COM must run on this thread for as long as the handlers are used.
fn handlers(file: &Path) -> Vec<(Program, IAssocHandler)> {
    let Some(extension) = dotted(file) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    // SAFETY: every pointer passed is valid for the call, and `Next` fills the one slot it is given.
    unsafe {
        let Ok(list) = SHAssocEnumHandlers(&extension, ASSOC_FILTER_RECOMMENDED) else {
            return found;
        };
        loop {
            let mut next = [None];
            if list.Next(&mut next, None).is_err() {
                return found;
            }
            let [Some(handler)] = next else {
                return found;
            };
            if let (Some(path), Some(name)) = (taken(handler.GetName()), taken(handler.GetUIName()))
            {
                let program = Program {
                    path,
                    name,
                    by_hand: false,
                };
                found.push((program, handler));
            }
        }
    }
}

fn default_program(file: &Path) -> Option<String> {
    let extension = dotted(file)?;
    let mut text = [0u16; 1024];
    let mut length = text.len() as u32;
    // SAFETY: the buffer and its length belong together, and the call ends the text with a zero.
    unsafe {
        AssocQueryStringW(
            ASSOCF_NONE,
            ASSOCSTR_EXECUTABLE,
            &extension,
            None,
            Some(PWSTR(text.as_mut_ptr())),
            &mut length,
        )
        .ok()
        .ok()?;
    }
    let end = text.iter().position(|unit| *unit == 0)?;
    String::from_utf16(&text[..end]).ok()
}

pub(super) fn offered_for(file: &Path) -> Offered {
    let _com = Com::start();
    let programs: Vec<Program> = handlers(file)
        .into_iter()
        .map(|(program, _)| program)
        .collect();
    let default = default_program(file).and_then(|path| {
        programs
            .iter()
            .find(|program| program.path.to_lowercase() == path.to_lowercase())
            .cloned()
    });
    Offered { programs, default }
}

pub(super) fn chosen_program(path: &Path) -> Result<Program, String> {
    let name = path
        .file_stem()
        .and_then(|name| name.to_str())
        .filter(|_| is_program(path))
        .ok_or("This is not a program")?;
    Ok(Program {
        path: path.to_str().ok_or("The path is not Unicode")?.into(),
        name: name.into(),
        by_hand: true,
    })
}

struct Ids(Vec<*mut ITEMIDLIST>);
impl Drop for Ids {
    fn drop(&mut self) {
        for id in &self.0 {
            // SAFETY: `SHParseDisplayName` allocated it for the caller; freed once.
            unsafe { ILFree(Some(*id)) }
        }
    }
}

pub(in crate::backend) fn data_object(files: &[PathBuf]) -> WinResult<IDataObject> {
    let mut ids = Ids(Vec::new());
    // SAFETY: the shell fills `id`, which lives in `ids` until the array was made from it.
    unsafe {
        for file in files {
            let mut id = std::ptr::null_mut();
            // The shell doesn't take the `\\?\` form.
            let name = HSTRING::from(shown_path(&file.to_string_lossy()).as_ref());
            SHParseDisplayName(&name, None, &mut id, 0, None)?;
            ids.0.push(id);
        }
        let ids: Vec<*const ITEMIDLIST> = ids.0.iter().map(|id| id.cast_const()).collect();
        SHCreateShellItemArrayFromIDLists(&ids)?.BindToHandler(None, &BHID_DataObject)
    }
}

fn invoker(handler: &IAssocHandler, files: &[PathBuf]) -> Result<IAssocHandlerInvoker, String> {
    // SAFETY: plain COM calls on objects that live through them.
    unsafe {
        let invoker = data_object(files)
            .and_then(|data| handler.CreateInvoker(&data))
            .map_err(|error| error.to_string())?;
        if files.len() > 1 && invoker.SupportsSelection().is_err() {
            return Err("This program doesn't open several files at once".into());
        }
        Ok(invoker)
    }
}

fn open_offered(program: &Program, files: &[PathBuf]) -> Result<(), String> {
    let _com = Com::start();
    let first = files.first().ok_or("No files to open")?;
    let (_, handler) = handlers(first)
        .into_iter()
        .find(|(offered, _)| offered.is_same(program))
        .ok_or("The program is no longer there")?;
    // SAFETY: as in `invoker`.
    unsafe { invoker(&handler, files)?.Invoke() }.map_err(|error| error.to_string())
}

/// Never through a command line shell: each path is one argument, whatever it contains.
fn command_for(program: &Program, files: &[PathBuf]) -> Command {
    let mut command = Command::new(&program.path);
    command.args(
        files
            .iter()
            .map(|file| shown_path(&file.to_string_lossy()).into_owned()),
    );
    if let Some(folder) = Path::new(&program.path).parent() {
        command.current_dir(folder);
    }
    command
}

impl Programs for System {
    fn offered(&self, file: &Path) -> Offered {
        offered_for(file)
    }

    fn is_there(&self, program: &Program) -> bool {
        program.by_hand && is_program(Path::new(&program.path))
    }

    fn open(&self, program: &Program, files: &[PathBuf]) -> Result<(), String> {
        if program.by_hand {
            if !self.is_there(program) {
                return Err("The program is no longer there".into());
            }
            return command_for(program, files)
                .spawn()
                .map(|_| ())
                .map_err(|error| error.to_string());
        }
        // The shell can go on working after `Invoke` returned, and then needs a thread that stays and handles messages.
        let (answer, answered) = mpsc::channel();
        let (program, files) = (program.clone(), files.to_vec());
        self.0
            .run_on_main_thread(move || {
                let _ = answer.send(open_offered(&program, &files));
            })
            .map_err(|error| error.to_string())?;
        answered.recv_timeout(ANSWER_WITHIN).unwrap_or(Ok(()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real shell calls, without starting anything.
    #[test]
    fn the_shell_names_programs_and_takes_two_files_from_different_folders() {
        let folder = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(folder.path()).unwrap();
        fs::create_dir(root.join("Mẫu one")).unwrap();
        let files = [root.join("a b.txt"), root.join("Mẫu one/ghế.txt")];
        for file in &files {
            fs::write(file, b"x").unwrap();
        }
        assert!(!offered_for(&files[0]).programs.is_empty());
        assert!(offered_for(&root.join("none")).programs.is_empty());
        let _com = Com::start();
        data_object(&files).unwrap();
        let (_, handler) = handlers(&files[0]).remove(0);
        invoker(&handler, &files[..1]).unwrap();
    }

    #[test]
    fn a_program_chosen_by_hand_gets_each_file_as_one_ordinary_argument() {
        let program = Program {
            path: r"C:\Tools\Slicer\slicer.exe".into(),
            name: "slicer".into(),
            by_hand: true,
        };
        let files = [
            PathBuf::from(r"\\?\C:\Models\a b & c.stl"),
            PathBuf::from(r"\\?\C:\Models\ghế %PATH%.stl"),
        ];
        let command = command_for(&program, &files);
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            [r"C:\Models\a b & c.stl", r"C:\Models\ghế %PATH%.stl"]
        );
        assert_eq!(
            command.get_current_dir(),
            Some(Path::new(r"C:\Tools\Slicer"))
        );
        assert!(chosen_program(Path::new(r"C:\Windows\win.ini")).is_err());
    }
}
