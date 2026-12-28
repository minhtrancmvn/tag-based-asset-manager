use super::*;
use std::cell::RefCell;
use tempfile::tempdir;

fn program(name: &str) -> Program {
    Program {
        path: format!("/Applications/{name}.app"),
        name: name.into(),
        by_hand: false,
    }
}

#[derive(Default)]
struct Fake {
    /// Extension, programs offered, default.
    known: Vec<(&'static str, Vec<Program>, Option<Program>)>,
    gone: Vec<&'static str>,
    refuses: Option<&'static str>,
    opened: RefCell<Vec<(String, Vec<PathBuf>)>>,
}

impl Programs for Fake {
    fn offered(&self, file: &Path) -> Offered {
        self.known
            .iter()
            .find(|(extension, ..)| *extension == extension_of(file))
            .map_or_else(Offered::default, |(_, programs, default)| Offered {
                programs: programs.clone(),
                default: default.clone(),
            })
    }
    fn is_there(&self, program: &Program) -> bool {
        !self.gone.contains(&program.name.as_str())
    }
    fn open(&self, program: &Program, files: &[PathBuf]) -> Result<(), String> {
        if let Some(error) = self.refuses {
            return Err(error.into());
        }
        self.opened
            .borrow_mut()
            .push((program.name.clone(), files.to_vec()));
        Ok(())
    }
}

struct Setup {
    _temporary: tempfile::TempDir,
    root: PathBuf,
    state: BackendState,
    store: ProgramStore,
    listed: ListedPrograms,
    system: Fake,
}

impl Setup {
    fn new(names: &[&str]) -> Self {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("library");
        fs::create_dir(&root).unwrap();
        let root = fs::canonicalize(root).unwrap();
        for name in names {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, name).unwrap();
        }
        let state = BackendState::load(temporary.path().join("settings.json")).unwrap();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "library".into(),
                    name: "Test".into(),
                    root_path: root.to_str().unwrap().into(),
                    asset_count: 0,
                    last_scan_at: None,
                });
                Ok(())
            })
            .unwrap();
        let result = scan_tree(&root, "library", "scan", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &result);
        let (slicer, viewer, cad) = (program("Slicer"), program("Viewer"), program("CAD"));
        Self {
            store: ProgramStore::new(temporary.path()),
            _temporary: temporary,
            root,
            state,
            listed: ListedPrograms::default(),
            system: Fake {
                known: vec![
                    (
                        "stl",
                        vec![viewer.clone(), slicer.clone(), cad.clone()],
                        Some(viewer),
                    ),
                    ("3mf", vec![slicer.clone(), cad.clone()], Some(cad)),
                ],
                ..Fake::default()
            },
        }
    }

    fn list(&self, names: &[&str]) -> CommandResult<Vec<ProgramChoice>> {
        list_programs_domain(
            &self.state,
            &self.listed,
            &self.store,
            &self.system,
            "library",
            &ids(names),
        )
    }

    fn open(&self, library_id: &str, names: &[&str], program_id: &str) -> CommandResult<()> {
        open_with_domain(
            &self.state,
            &self.listed,
            &self.store,
            &self.system,
            library_id,
            &ids(names),
            program_id,
        )
    }

    fn open_named(&self, names: &[&str], program: &str) -> CommandResult<()> {
        let id = self
            .list(names)
            .unwrap()
            .into_iter()
            .find(|choice| choice.name == program)
            .unwrap()
            .id;
        self.open("library", names, &id)
    }

    fn choose(&self, names: &[&str], chosen: Option<Program>) -> CommandResult<bool> {
        choose_program_domain(
            &self.state,
            &self.store,
            &self.system,
            "library",
            &ids(names),
            || Ok(chosen),
        )
    }

    fn opened(&self) -> usize {
        self.system.opened.borrow().len()
    }
}

fn ids(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| format!("path:{name}")).collect()
}

fn shown(choices: &[ProgramChoice]) -> Vec<(&str, bool)> {
    choices
        .iter()
        .map(|choice| (choice.name.as_str(), choice.is_default))
        .collect()
}

#[test]
fn used_programs_come_first_then_the_default_one_then_the_rest_by_name() {
    let setup = Setup::new(&["a.STL"]);
    assert_eq!(
        shown(&setup.list(&["a.STL"]).unwrap()),
        [("Viewer", true), ("CAD", false), ("Slicer", false)]
    );
    setup.open_named(&["a.STL"], "CAD").unwrap();
    setup.open_named(&["a.STL"], "Slicer").unwrap();
    assert_eq!(
        shown(&setup.list(&["a.STL"]).unwrap()),
        [("Slicer", false), ("CAD", false), ("Viewer", true)]
    );
}

#[test]
fn several_types_list_only_programs_that_fit_all_of_them() {
    let setup = Setup::new(&["a.stl", "b.3mf", "c.xyz", "none"]);
    assert_eq!(
        shown(&setup.list(&["a.stl", "b.3mf"]).unwrap()),
        [("CAD", false), ("Slicer", false)]
    );
    assert!(setup.list(&["a.stl", "c.xyz"]).unwrap().is_empty());
    assert!(setup.list(&["none"]).unwrap().is_empty());
}

#[test]
fn a_program_chosen_by_hand_opens_the_files_and_is_listed_until_it_is_gone() {
    let mut setup = Setup::new(&["a.stl", "c.xyz"]);
    let blender = Program {
        by_hand: true,
        ..program("Blender")
    };
    assert!(!setup.choose(&["a.stl"], None).unwrap());
    assert_eq!(setup.opened(), 0);
    assert!(setup.choose(&["a.stl", "c.xyz"], Some(blender)).unwrap());
    assert_eq!(setup.opened(), 1);
    assert_eq!(
        shown(&setup.list(&["a.stl", "c.xyz"]).unwrap()),
        [("Blender", false)]
    );
    assert_eq!(setup.list(&["a.stl"]).unwrap()[0].name, "Blender");
    setup.system.gone = vec!["Blender"];
    assert!(setup.list(&["c.xyz"]).unwrap().is_empty());
}

#[test]
fn files_are_handed_over_together_in_the_given_order() {
    let names = ["Mẫu nhà/ghế 'x' \"y\".stl", "a & b.stl"];
    #[cfg(windows)]
    let names = ["Mẫu nhà/ghế 'x'.stl", names[1]];
    let setup = Setup::new(&names);
    setup.open_named(&names, "Slicer").unwrap();
    let expected = names.iter().map(|name| setup.root.join(name)).collect();
    assert_eq!(
        *setup.system.opened.borrow(),
        [("Slicer".to_string(), expected)]
    );
}

#[test]
fn one_bad_file_opens_nothing() {
    let setup = Setup::new(&["a.stl", "b.stl", "folder/c.stl"]);
    let id = setup.list(&["a.stl"]).unwrap()[0].id.clone();
    fs::remove_file(setup.root.join("b.stl")).unwrap();
    let gone = setup.open("library", &["a.stl", "b.stl"], &id).unwrap_err();
    assert!(gone.path.unwrap().ends_with("b.stl"));
    fs::create_dir(setup.root.join("b.stl")).unwrap();
    assert!(setup.open("library", &["a.stl", "b.stl"], &id).is_err());
    for other in ["folder", "../settings.json", "unknown.stl"] {
        assert!(setup.open("library", &["a.stl", other], &id).is_err());
        assert!(setup.list(&["a.stl", other]).is_err());
    }
    #[cfg(unix)]
    {
        fs::remove_dir(setup.root.join("b.stl")).unwrap();
        std::os::unix::fs::symlink(setup.root.join("a.stl"), setup.root.join("b.stl")).unwrap();
        assert!(setup.open("library", &["b.stl"], &id).is_err());
    }
    assert_eq!(setup.opened(), 0);
    assert!(setup.store.used_for("stl").is_empty());
}

#[test]
fn only_ids_of_the_latest_list_of_the_same_library_work() {
    let setup = Setup::new(&["a.stl"]);
    let old = setup.list(&["a.stl"]).unwrap()[0].id.clone();
    let new = setup.list(&["a.stl"]).unwrap()[0].id.clone();
    assert!(setup.open("library", &["a.stl"], &old).is_err());
    assert!(setup.open("other", &["a.stl"], &new).is_err());
    assert!(setup
        .open("library", &["a.stl"], "/Applications/Viewer.app")
        .is_err());
    assert_eq!(setup.opened(), 0);
    setup.open("library", &["a.stl"], &new).unwrap();
}

#[test]
fn between_one_and_fifty_files_are_accepted() {
    let names: Vec<String> = (0..51).map(|index| format!("{index}.stl")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let setup = Setup::new(&names);
    assert!(setup.list(&[]).is_err());
    assert!(setup.list(&names).is_err());
    setup.open_named(&names[..50], "Slicer").unwrap();
    assert_eq!(setup.system.opened.borrow()[0].1.len(), 50);
}

#[test]
fn a_program_inside_a_library_is_neither_listed_nor_started() {
    let mut setup = Setup::new(&["a.stl", "Slicer.app/Contents/Info.plist"]);
    let planted = Program {
        path: setup.root.join("Slicer.app").to_str().unwrap().into(),
        name: "Slicer".into(),
        by_hand: true,
    };
    setup.system.known = vec![("stl", vec![planted.clone()], Some(planted.clone()))];
    assert!(setup.list(&["a.stl"]).unwrap().is_empty());
    assert!(setup.choose(&["a.stl"], Some(planted)).is_err());
    assert_eq!(setup.opened(), 0);
}

#[test]
fn a_program_that_fails_is_named_and_not_remembered() {
    let mut setup = Setup::new(&["a.stl"]);
    setup.system.refuses = Some("no");
    let error = setup.open_named(&["a.stl"], "Slicer").unwrap_err();
    assert_eq!(error.message, "Could not open with Slicer");
    assert_eq!(error.details.as_deref(), Some("no"));
    assert!(setup.store.used_for("stl").is_empty());
}

#[test]
fn the_list_has_the_shape_the_page_expects() {
    let text = include_str!("../../fixtures/open-programs.json");
    let choices: Vec<ProgramChoice> = serde_json::from_str(text).unwrap();
    assert_eq!(
        serde_json::to_value(&choices).unwrap(),
        serde_json::from_str::<serde_json::Value>(text).unwrap()
    );
}

/// Real system calls, without starting anything.
#[cfg(target_os = "macos")]
#[test]
fn the_mac_names_programs_for_a_text_file() {
    let folder = tempdir().unwrap();
    let file = folder.path().join("a b.txt");
    fs::write(&file, b"x").unwrap();
    let offered = system::offered_for(&file);
    let default = offered.default.unwrap();
    assert!(!default.name.is_empty() && !default.name.ends_with(".app"));
    assert!(offered.programs.iter().any(|known| known.is_same(&default)));
    assert!(system::chosen_program(&file).is_err());
    assert!(system::chosen_program(Path::new("/System/Applications/TextEdit.app/")).is_ok());
}
