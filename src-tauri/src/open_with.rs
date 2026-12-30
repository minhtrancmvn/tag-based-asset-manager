//! "Open with": lists the programs for files of a library and opens the files in one of them (docs/design/open-with.md).
//! The page sends row IDs and gets names with random IDs; it never sees or sends a program's path.

use super::milestone5::{existing_asset_path, scanned_row};
use super::*;
use crate::program_prefs::{Program, ProgramStore};

#[cfg(target_os = "macos")]
#[path = "open_with_macos.rs"]
mod system;
#[cfg(windows)]
#[path = "open_with_windows.rs"]
mod system;
#[cfg(windows)]
pub(super) use system::data_object;
#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    use super::*;

    pub(super) struct System(pub tauri::AppHandle);

    impl Programs for System {
        fn offered(&self, _: &Path) -> Offered {
            Offered::default()
        }
        fn is_there(&self, _: &Program) -> bool {
            false
        }
        fn open(&self, _: &Program, _: &[PathBuf]) -> Result<(), String> {
            Err("Not available on this system".into())
        }
    }

    pub(super) const PROGRAM_EXTENSION: &str = "";

    pub(super) fn programs_folder() -> Option<PathBuf> {
        None
    }

    pub(super) fn chosen_program(_: &Path) -> Result<Program, String> {
        Err("Not available on this system".into())
    }
}

/// Keeps a slip from opening hundreds of files.
const MAX_FILES: usize = 50;

/// What the system knows for one file type.
#[derive(Default)]
pub(super) struct Offered {
    pub programs: Vec<Program>,
    pub default: Option<Program>,
}

/// The system calls, which tests replace so that no test starts a program.
pub(super) trait Programs {
    fn offered(&self, file: &Path) -> Offered;
    /// Whether a remembered program the system doesn't offer can still be started.
    fn is_there(&self, program: &Program) -> bool;
    /// Hands all files to the program at once, in this order.
    fn open(&self, program: &Program, files: &[PathBuf]) -> Result<(), String>;
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProgramChoice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

struct Listed {
    library_id: String,
    programs: Vec<(String, Program)>,
}

/// The programs of the list made last; only those can be opened by ID.
#[derive(Clone, Default)]
pub struct ListedPrograms(Arc<Mutex<Option<Listed>>>);

impl ListedPrograms {
    fn lock(&self) -> MutexGuard<'_, Option<Listed>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn find(&self, library_id: &str, program_id: &str) -> CommandResult<Program> {
        self.lock()
            .as_ref()
            .filter(|listed| listed.library_id == library_id)
            .and_then(|listed| listed.programs.iter().find(|(id, _)| id == program_id))
            .map(|(_, program)| program.clone())
            .ok_or_else(|| AppError::from("The list of programs is out of date. Open it again."))
    }
}

/// The chosen rows, read under the backend lock and checked on disk without it.
struct Files {
    root: PathBuf,
    rows: Vec<Asset>,
    /// Every library's folder. A program in one of them is never started: a shared library could bring its own.
    libraries: Vec<PathBuf>,
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map_or_else(String::new, str::to_lowercase)
}

impl Files {
    fn resolve(
        state: &BackendState,
        library_id: &str,
        asset_ids: &[String],
    ) -> CommandResult<Self> {
        if asset_ids.is_empty() {
            return Err("No files to open".into());
        }
        if asset_ids.len() > MAX_FILES {
            return Err(format!("Open at most {MAX_FILES} files at once").into());
        }
        let inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        let root = approved_edit_root(&inner, library_id)?;
        let mut seen = HashSet::new();
        let rows = asset_ids
            .iter()
            .filter(|id| seen.insert(id.as_str()))
            .map(|id| {
                let row = scanned_row(&inner, &root, library_id, id)?;
                if row.kind != "file" {
                    return Err(AppError::at_path(
                        "Only files can be opened with a chosen program",
                        &root.join(&row.relative_path),
                    ));
                }
                Ok(row.clone())
            })
            .collect::<CommandResult<Vec<_>>>()?;
        let libraries = inner
            .libraries
            .iter()
            .map(|library| PathBuf::from(&library.root_path))
            .collect();
        Ok(Self {
            root,
            rows,
            libraries,
        })
    }

    fn paths(&self) -> CommandResult<Vec<PathBuf>> {
        self.rows
            .iter()
            .map(|row| {
                let path = existing_asset_path(&self.root, row)?;
                if path.to_str().is_none() {
                    return Err(AppError::at_path("Asset path is not Unicode", &path));
                }
                Ok(path)
            })
            .collect()
    }

    /// One file of each type, which is all the system needs to name its programs.
    fn one_of_each_type(&self) -> CommandResult<Vec<(String, PathBuf)>> {
        let mut types: Vec<(String, PathBuf)> = Vec::new();
        for row in &self.rows {
            let extension = extension_of(Path::new(&row.relative_path));
            if !types.iter().any(|(known, _)| *known == extension) {
                types.push((extension, existing_asset_path(&self.root, row)?));
            }
        }
        Ok(types)
    }

    fn holds(&self, program: &Program) -> bool {
        let path = Path::new(&program.path);
        let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        self.libraries.iter().any(|root| path.starts_with(root))
    }
}

struct Candidate {
    program: Program,
    is_default: bool,
    /// 0 is the program used last; `MAX` was never used here.
    used: usize,
}

fn candidates(
    system: &impl Programs,
    store: &ProgramStore,
    extension: &str,
    file: &Path,
) -> Vec<Candidate> {
    let offered = system.offered(file);
    let used = store.used_for(extension);
    let mut found: Vec<Candidate> = Vec::new();
    for program in offered.programs.into_iter().chain(offered.default.clone()) {
        if !found.iter().any(|known| known.program.is_same(&program)) {
            found.push(Candidate {
                is_default: offered
                    .default
                    .as_ref()
                    .is_some_and(|default| default.is_same(&program)),
                used: used
                    .iter()
                    .position(|known| known.is_same(&program))
                    .unwrap_or(usize::MAX),
                program,
            });
        }
    }
    for (index, program) in used.into_iter().enumerate() {
        if !found.iter().any(|known| known.program.is_same(&program)) && system.is_there(&program) {
            found.push(Candidate {
                program,
                is_default: false,
                used: index,
            });
        }
    }
    found
}

/// The programs that fit every one of the file types: those used here first, then the default one, then by name.
fn common_programs(
    system: &impl Programs,
    store: &ProgramStore,
    files: &Files,
) -> CommandResult<Vec<Candidate>> {
    let mut common: Option<Vec<Candidate>> = None;
    for (extension, file) in files.one_of_each_type()? {
        let next = candidates(system, store, &extension, &file);
        common = Some(match common {
            None => next,
            Some(before) => before
                .into_iter()
                .filter_map(|mut known| {
                    let same = next
                        .iter()
                        .find(|other| other.program.is_same(&known.program))?;
                    known.is_default &= same.is_default;
                    known.used = known.used.min(same.used);
                    Some(known)
                })
                .collect(),
        });
    }
    let mut common = common.unwrap_or_default();
    common.retain(|known| !files.holds(&known.program));
    common.sort_by_cached_key(|known| {
        (
            known.used,
            !known.is_default,
            known.program.name.to_lowercase(),
        )
    });
    Ok(common)
}

pub(super) fn list_programs_domain(
    state: &BackendState,
    listed: &ListedPrograms,
    store: &ProgramStore,
    system: &impl Programs,
    library_id: &str,
    asset_ids: &[String],
) -> CommandResult<Vec<ProgramChoice>> {
    let files = Files::resolve(state, library_id, asset_ids)?;
    let mut programs = Vec::new();
    let mut choices = Vec::new();
    for found in common_programs(system, store, &files)? {
        let id = Uuid::new_v4().to_string();
        choices.push(ProgramChoice {
            id: id.clone(),
            name: found.program.name.clone(),
            is_default: found.is_default,
        });
        programs.push((id, found.program));
    }
    *listed.lock() = Some(Listed {
        library_id: library_id.into(),
        programs,
    });
    Ok(choices)
}

fn open_files(
    store: &ProgramStore,
    system: &impl Programs,
    files: &Files,
    program: &Program,
) -> CommandResult<()> {
    if files.holds(program) {
        return Err("A program inside a library can't be used. Choose one outside it.".into());
    }
    let paths = files.paths()?;
    system.open(program, &paths).map_err(|error| AppError {
        message: format!("Could not open with {}", program.name),
        path: None,
        details: Some(error),
    })?;
    let mut extensions: Vec<String> = paths.iter().map(|path| extension_of(path)).collect();
    extensions.sort();
    extensions.dedup();
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    // The files are open. Not remembering the program is no reason to report a failure.
    let _ = store.remember(&extensions, program);
    Ok(())
}

pub(super) fn open_with_domain(
    state: &BackendState,
    listed: &ListedPrograms,
    store: &ProgramStore,
    system: &impl Programs,
    library_id: &str,
    asset_ids: &[String],
    program_id: &str,
) -> CommandResult<()> {
    let program = listed.find(library_id, program_id)?;
    let files = Files::resolve(state, library_id, asset_ids)?;
    open_files(store, system, &files, &program)
}

/// `false` when nothing was chosen.
pub(super) fn choose_program_domain(
    state: &BackendState,
    store: &ProgramStore,
    system: &impl Programs,
    library_id: &str,
    asset_ids: &[String],
    pick: impl FnOnce() -> CommandResult<Option<Program>>,
) -> CommandResult<bool> {
    Files::resolve(state, library_id, asset_ids)?;
    let Some(program) = pick()? else {
        return Ok(false);
    };
    // Again, because the file window can stay open for long.
    let files = Files::resolve(state, library_id, asset_ids)?;
    open_files(store, system, &files, &program)?;
    Ok(true)
}

#[tauri::command]
pub async fn list_programs(
    app: tauri::AppHandle,
    library_id: String,
    asset_ids: Vec<String>,
    state: State<'_, BackendState>,
    listed: State<'_, ListedPrograms>,
    store: State<'_, ProgramStore>,
) -> CommandResult<Vec<ProgramChoice>> {
    let (state, listed, store) = (
        state.inner().clone(),
        listed.inner().clone(),
        store.inner().clone(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        let system = system::System(app);
        list_programs_domain(&state, &listed, &store, &system, &library_id, &asset_ids)
    })
    .await
    .map_err(|error| AppError::from(format!("Listing the programs failed: {error}")))?
}

#[tauri::command]
pub async fn open_with(
    app: tauri::AppHandle,
    library_id: String,
    asset_ids: Vec<String>,
    program_id: String,
    state: State<'_, BackendState>,
    listed: State<'_, ListedPrograms>,
    store: State<'_, ProgramStore>,
) -> CommandResult<()> {
    let (state, listed, store) = (
        state.inner().clone(),
        listed.inner().clone(),
        store.inner().clone(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        open_with_domain(
            &state,
            &listed,
            &store,
            &system::System(app),
            &library_id,
            &asset_ids,
            &program_id,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Opening the files failed: {error}")))?
}

#[tauri::command]
pub async fn choose_program(
    app: tauri::AppHandle,
    library_id: String,
    asset_ids: Vec<String>,
    state: State<'_, BackendState>,
    store: State<'_, ProgramStore>,
) -> CommandResult<bool> {
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        choose_program_domain(
            &state,
            &store,
            &system::System(app.clone()),
            &library_id,
            &asset_ids,
            || {
                let mut window = app
                    .dialog()
                    .file()
                    .set_title("Choose a program")
                    .add_filter("Programs", &[system::PROGRAM_EXTENSION]);
                if let Some(folder) = system::programs_folder() {
                    window = window.set_directory(folder);
                }
                let Some(selected) = window.blocking_pick_file() else {
                    return Ok(None);
                };
                let path = selected.into_path().map_err(|error| {
                    AppError::from(format!("Invalid selected program path: {error}"))
                })?;
                system::chosen_program(&path)
                    .map(Some)
                    .map_err(AppError::from)
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Opening the files failed: {error}")))?
}

#[cfg(test)]
#[path = "open_with_tests.rs"]
mod open_with_tests;
