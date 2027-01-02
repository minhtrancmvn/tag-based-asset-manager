use super::drop_add_tests::{everything, names, setup, Setup};
use super::*;
use crate::backend::drop_add::{
    add_dropped_domain, preview_drop_domain, wait_for_unpacking_domain, AddedItem, DropOutcome,
    DropPreview, DroppedItem, Tools, DISK,
};
use crate::drop_in::DropState;
use flate2::Crc;
use std::io::Write;

/// One entry of a ZIP made by hand, so that it can lie.
#[derive(Clone)]
struct Entry {
    name: Vec<u8>,
    data: Vec<u8>,
    flags: u16,
    method: u16,
    size: u32,
    checksum: u32,
    mode: u32,
    /// The header of another entry, instead of its own.
    header: Option<u32>,
}

fn entry(name: &str, data: &str) -> Entry {
    let mut checksum = Crc::new();
    checksum.update(data.as_bytes());
    Entry {
        name: name.into(),
        data: data.into(),
        flags: 0,
        method: 0,
        size: data.len() as u32,
        checksum: checksum.sum(),
        mode: 0,
        header: None,
    }
}

fn zip_bytes(entries: &[Entry]) -> Vec<u8> {
    let (mut bytes, mut directory) = (Vec::new(), Vec::new());
    for entry in entries {
        let header = entry.header.unwrap_or(bytes.len() as u32);
        let mut shared = Vec::new();
        shared.extend(20_u16.to_le_bytes());
        shared.extend(entry.flags.to_le_bytes());
        shared.extend(entry.method.to_le_bytes());
        // 12:30:10 on 15 March 2024.
        shared.extend(((12 << 11 | 30 << 5 | 5) as u16).to_le_bytes());
        shared.extend(((44 << 9 | 3 << 5 | 15) as u16).to_le_bytes());
        shared.extend(entry.checksum.to_le_bytes());
        shared.extend((entry.data.len() as u32).to_le_bytes());
        shared.extend(entry.size.to_le_bytes());
        shared.extend((entry.name.len() as u16).to_le_bytes());
        shared.extend(0_u16.to_le_bytes());
        bytes.extend(b"PK\x03\x04");
        bytes.extend(&shared);
        bytes.extend(&entry.name);
        bytes.extend(&entry.data);
        directory.extend(b"PK\x01\x02");
        directory.extend([20, 3]);
        directory.extend(&shared);
        directory.extend([0; 6]);
        directory.extend((entry.mode << 16).to_le_bytes());
        directory.extend(header.to_le_bytes());
        directory.extend(&entry.name);
    }
    let start = bytes.len() as u32;
    bytes.extend(&directory);
    bytes.extend(b"PK\x05\x06\0\0\0\0");
    bytes.extend([(entries.len() as u16).to_le_bytes(); 2].concat());
    bytes.extend((directory.len() as u32).to_le_bytes());
    bytes.extend(start.to_le_bytes());
    bytes.extend([0, 0]);
    bytes
}

impl Setup {
    fn zip(&self, name: &str, entries: &[Entry]) -> PathBuf {
        let path = self.outside.join(name);
        fs::write(&path, zip_bytes(entries)).unwrap();
        path
    }

    fn unpacked(&self, paths: &[PathBuf]) -> Vec<DroppedItem> {
        let (_, unpacked) = self.preview_both("path:F", paths).unwrap();
        unpacked.expect("a ZIP file")
    }

    /// What is new in `F` after adding, without the folder's own name.
    fn add_unpacked(&self, paths: &[PathBuf]) -> Vec<(String, Option<String>)> {
        let before = everything(&self.library.root);
        let result = self.add_choosing("path:F", paths, true, &DISK).unwrap();
        assert!(result.not_added.is_empty(), "{:?}", result.not_added);
        everything(&self.library.root)
            .into_iter()
            .filter(|(name, _)| !before.contains_key(name))
            .map(|(name, content)| {
                let content = content.map(|content| String::from_utf8(content).unwrap());
                (name.strip_prefix("F/").unwrap().to_string(), content)
            })
            .collect()
    }

    /// Why the ZIP stays as it is. Adding then copies the ZIP.
    fn note(&self, entries: &[Entry]) -> String {
        let zip = self.zip("bad.zip", entries);
        self.note_of(&zip)
    }

    fn note_of(&self, zip: &Path) -> String {
        let paths = [zip.to_path_buf()];
        let shown = self.unpacked(&paths);
        assert_eq!((shown[0].name.as_str(), &shown[0].from), ("bad.zip", &None));
        assert_eq!(shown[0].problem, None);
        let added = self.library.root.join("F/bad.zip");
        let result = self.add_choosing("path:F", &paths, true, &DISK).unwrap();
        assert_eq!(names(&result), ["bad.zip"]);
        assert_eq!(fs::read(&added).unwrap(), fs::read(zip).unwrap());
        fs::remove_file(added).unwrap();
        shown[0].note.clone().expect("a reason")
    }

    /// Adding fails and leaves nothing behind.
    fn fails(&self, zip: PathBuf, tools: &Tools) -> String {
        let (library, outside) = (everything(&self.library.root), everything(&self.outside));
        let error = self
            .add_choosing("path:F", &[zip], true, tools)
            .unwrap_err();
        assert_eq!(everything(&self.library.root), library);
        assert_eq!(everything(&self.outside), outside);
        error.message
    }
}

fn file(name: &str, content: &str) -> (String, Option<String>) {
    (name.into(), Some(content.into()))
}

fn folder(name: &str) -> (String, Option<String>) {
    (name.into(), None)
}

#[test]
fn one_folder_keeps_its_name() {
    let setup = setup();
    let zip = setup.zip(
        "download (3).zip",
        &[
            entry("Dragon/", ""),
            entry("Dragon/body.stl", "body"),
            // Folders don't need an entry of their own.
            entry("Dragon/Parts/Left/wing.stl", "wing"),
            entry("Dragon/Empty/", ""),
            entry("Dragon/.hidden", "h"),
        ],
    );
    let original = fs::read(&zip).unwrap();
    let paths = [zip.clone()];
    let (items, unpacked) = setup.preview_both("path:F", &paths).unwrap();
    assert_eq!(items[0].name, "download (3).zip");
    assert_eq!((&items[0].from, &items[0].note), (&None, &None));
    let shown = &unpacked.unwrap()[0];
    assert_eq!(
        (shown.name.as_str(), shown.kind.as_str()),
        ("Dragon", "folder")
    );
    assert_eq!((shown.files, shown.size_bytes), (3, 9));
    assert_eq!(shown.from.as_deref(), Some("download (3).zip"));
    assert_eq!(
        setup.add_unpacked(&paths),
        [
            folder("Dragon"),
            file("Dragon/.hidden", "h"),
            folder("Dragon/Empty"),
            folder("Dragon/Parts"),
            folder("Dragon/Parts/Left"),
            file("Dragon/Parts/Left/wing.stl", "wing"),
            file("Dragon/body.stl", "body"),
        ]
    );
    assert_eq!(fs::read(&zip).unwrap(), original);
    let found = fs::metadata(setup.library.root.join("F/Dragon/body.stl")).unwrap();
    let time = chrono::DateTime::<chrono::Local>::from(found.modified().unwrap());
    assert_eq!(time.format("%F %T").to_string(), "2024-03-15 12:30:10");
}

#[test]
fn one_file_stays_a_file_and_several_items_get_the_name_of_the_zip() {
    let setup = setup();
    let one = setup.zip("one.ZIP", &[entry("wing.stl", "wing")]);
    let many = setup.zip("My Set .zip", &[entry("b.stl", "b"), entry("C/c.stl", "c")]);
    let shown = setup.unpacked(&[one.clone(), many.clone()]);
    let shown: Vec<_> = shown
        .iter()
        .map(|item| (item.name.as_str(), item.kind.as_str()))
        .collect();
    assert_eq!(shown, [("wing.stl", "file"), ("My Set", "folder")]);
    assert_eq!(
        setup.add_unpacked(&[one, many]),
        [
            folder("My Set"),
            folder("My Set/C"),
            file("My Set/C/c.stl", "c"),
            file("My Set/b.stl", "b"),
            file("wing.stl", "wing"),
        ]
    );
}

#[test]
fn helper_files_stay_out_and_do_not_count() {
    let setup = setup();
    let zip = setup.zip(
        "x.zip",
        &[
            entry("Dragon/body.stl", "body"),
            entry("__MACOSX/Dragon/._body.stl", "attributes"),
            entry("Dragon/.DS_Store", "finder"),
            entry("Dragon/._wing.stl", "attributes"),
            entry("Thumbs.db", "pictures"),
            entry("Dragon/Desktop.ini", "windows"),
        ],
    );
    assert_eq!(setup.unpacked(std::slice::from_ref(&zip))[0].files, 1);
    assert_eq!(
        setup.add_unpacked(&[zip]),
        [folder("Dragon"), file("Dragon/body.stl", "body")]
    );
}

#[test]
fn packed_files_are_unpacked_and_a_zip_inside_stays_one() {
    let setup = setup();
    let path = setup.outside.join("Packed.zip");
    let mut writer = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let text = "solid dragon\n".repeat(200_000);
    let inner = zip_bytes(&[entry("in.stl", "in")]);
    writer.start_file("big.stl", options).unwrap();
    writer.write_all(text.as_bytes()).unwrap();
    writer.start_file("inner.zip", options).unwrap();
    writer.write_all(&inner).unwrap();
    writer.finish().unwrap();
    let result = setup.add_choosing("path:F", &[path], true, &DISK).unwrap();
    assert_eq!(names(&result), ["Packed"]);
    let added = setup.library.root.join("F/Packed");
    assert!(fs::read(added.join("big.stl")).unwrap() == text.as_bytes());
    assert_eq!(fs::read(added.join("inner.zip")).unwrap(), inner);
}

#[test]
fn says_why_a_zip_stays_a_zip() {
    let setup = setup();
    let good = entry("good.stl", "good");
    let with = |change: &dyn Fn(&mut Entry)| {
        let mut bad = entry("bad.stl", "bad");
        change(&mut bad);
        setup.note(&[good.clone(), bad])
    };
    let named = |name: &str| setup.note(&[good.clone(), entry(name, "bad")]);

    assert!(with(&|bad| bad.flags = 1).contains("password"));
    assert!(with(&|bad| bad.method = 9).contains("packed in a way"));
    assert!(with(&|bad| bad.mode = 0o120_777).contains("link"));
    assert!(with(&|bad| bad.header = Some(0)).contains("overlap"));
    for name in [
        "../up.stl",
        "a/../../up.stl",
        "a/..",
        "/etc/x",
        "a//b",
        "//x/y",
    ] {
        assert!(named(name).contains("leads outside"), "{name}");
    }
    for name in [
        "C:/x",
        "a\\b",
        "..\\up.stl",
        "a:stream",
        "con.stl",
        "a./b",
        "a /b",
        "what?",
        "line\nbreak",
        "nul\0",
        "...",
    ] {
        assert!(named(name).contains("can't be used"), "{name}");
    }
    for name in ["good.stl", "GOOD.stl", "good.stl/in.stl"] {
        assert!(named(name).contains("same name"), "{name}");
    }
    assert!(setup
        .note(&[good.clone(), entry("Good.stl/", "")])
        .contains("same name"));
    assert!(named("folder/").contains("damaged"));
    let forms = [entry("r\u{e9}.stl", "1"), entry("re\u{301}.stl", "2")];
    assert!(setup.note(&forms).contains("same name"));
    let folders = [entry("Set/a.stl", "1"), entry("set/b.stl", "2")];
    assert!(setup.note(&folders).contains("same name"));
    assert!(named(&"a".repeat(1_001)).contains("too long"));
    assert!(setup.note(&[]).contains("empty"));
    assert!(setup.note(&[entry("__MACOSX/x", "x")]).contains("empty"));
    assert!(setup.note(&[entry(".only", "x")]).contains("can't be used"));
}

#[test]
fn a_huge_or_damaged_zip_stays_a_zip() {
    let setup = setup();
    let many: Vec<_> = (0..10_001).map(|n| entry(&format!("{n}"), "")).collect();
    assert!(setup.note(&many).contains("10,000"));
    // Few entries, but many folders.
    let deep: Vec<_> = (0..30)
        .map(|n| entry(&format!("{n}/{}x", "a/".repeat(450)), ""))
        .collect();
    assert!(setup.note(&deep).contains("10,000"));
    let path = setup.outside.join("bad.zip");
    for bytes in [
        &b""[..],
        b"not a ZIP file, only the name of one",
        b"PK\x05\x06",
    ] {
        fs::write(&path, bytes).unwrap();
        assert!(setup.note_of(&path).contains("damaged"));
    }
    // The first half, as after a broken download.
    let whole = zip_bytes(&[entry("a.stl", &"a".repeat(500)), entry("b.stl", "b")]);
    fs::write(&path, &whole[..whole.len() / 2]).unwrap();
    assert!(setup.note_of(&path).contains("damaged"));
}

#[test]
fn any_changed_byte_gives_an_answer_and_nothing_outside() {
    let setup = setup();
    let whole = zip_bytes(&[entry("Set/a.stl", "aaaa"), entry("Set/b.stl", "bbbb")]);
    let path = setup.outside.join("odd.zip");
    let outside = setup.library.dir.path().to_path_buf();
    let count = || fs::read_dir(&outside).unwrap().count();
    let before = count();
    for at in 0..whole.len() {
        for value in [0x00, 0x2f, 0x2e, 0xff] {
            let mut bytes = whole.clone();
            bytes[at] = value;
            fs::write(&path, bytes).unwrap();
            let _ = setup.unpacked(std::slice::from_ref(&path));
            if value == 0xff {
                let _ = setup.add_choosing("path:F", std::slice::from_ref(&path), true, &DISK);
            }
        }
    }
    assert_eq!(count(), before);
    let left = everything(&setup.library.root);
    assert!(left.keys().all(|name| !name.contains(".tmp-")), "{left:?}");
}

#[test]
fn a_zip_that_lies_about_its_contents_adds_nothing() {
    let setup = setup();
    let text = "a".repeat(5_000);
    // Packed by the real writer; then the table of contents says less.
    let path = setup.outside.join("more.zip");
    let mut writer = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    writer.start_file("a.stl", options).unwrap();
    writer.write_all(text.as_bytes()).unwrap();
    writer.finish().unwrap();
    let mut bytes = fs::read(&path).unwrap();
    let directory = bytes
        .windows(4)
        .rposition(|part| part == b"PK\x01\x02")
        .unwrap();
    bytes[directory + 24..directory + 28].copy_from_slice(&100_u32.to_le_bytes());
    fs::write(&path, bytes).unwrap();
    assert_eq!(
        setup.unpacked(std::slice::from_ref(&path))[0].size_bytes,
        100
    );
    let error = setup.fails(path, &DISK);
    assert!(
        error.contains("more.zip") && error.contains("because it "),
        "{error}"
    );

    let mut wrong = entry("a.stl", "aaaa");
    wrong.checksum ^= 1;
    let error = setup.fails(setup.zip("sum.zip", &[entry("b.stl", "b"), wrong]), &DISK);
    assert!(
        error.contains("damaged") && error.contains("Turn off"),
        "{error}"
    );
}

#[test]
fn needs_room_for_the_unpacked_size() {
    let setup = setup();
    let zip = setup.zip("a.zip", &[entry("a.stl", &"a".repeat(500))]);
    let full = Tools {
        free_space: &|_| Some(499),
        ..DISK
    };
    assert!(setup.fails(zip, &full).contains("enough free space"));
}

#[test]
fn a_stop_leaves_nothing() {
    let setup = setup();
    let zip = setup.zip("a.zip", &[entry("a.stl", "a"), entry("b.stl", "b")]);
    let before = everything(&setup.library.root);
    let drops = DropState::with_drop("drop", vec![zip]);
    let state = &setup.library.state;
    let names = ("library", "path:F", "drop");
    let outcome = add_dropped_domain(state, &drops, names, true, "run", &DISK, &mut |_| {
        cancel_scan_domain(state, "library", "run").unwrap();
    });
    assert_eq!(outcome.unwrap(), DropOutcome::Cancelled);
    assert_eq!(everything(&setup.library.root), before);
}

#[test]
fn a_zip_that_changes_while_it_waits_is_looked_at_again() {
    let setup = setup();
    let zip = setup.zip("a.zip", &[entry("old.stl", "old")]);
    assert_eq!(
        setup.unpacked(std::slice::from_ref(&zip))[0].name,
        "old.stl"
    );
    setup.zip("a.zip", &[entry("new.stl", "new")]);
    assert_eq!(
        setup.add_unpacked(std::slice::from_ref(&zip)),
        [file("new.stl", "new")]
    );
    // And while it is added.
    let swap = Tools {
        free_space: &|_| {
            setup.zip("a.zip", &[entry("third.stl", "3")]);
            None
        },
        ..DISK
    };
    let error = setup
        .add_choosing("path:F", &[zip], true, &swap)
        .unwrap_err();
    assert!(error.message.contains("changed in the meantime"));
    assert!(!setup.library.root.join("F/third.stl").exists());
}

#[test]
fn taken_names_are_numbered_in_each_list() {
    let setup = setup();
    setup.library.file("F/Dragon/old.stl");
    setup.library.file("F/b.zip");
    setup.library.snapshot();
    let paths = [
        setup.zip("a.zip", &[entry("Dragon/x.stl", "x")]),
        setup.zip("b.zip", &[entry("dragon/y.stl", "y")]),
    ];
    let (items, unpacked) = setup.preview_both("path:F", &paths).unwrap();
    let new = |items: &[DroppedItem]| -> Vec<Option<String>> {
        items.iter().map(|item| item.new_name.clone()).collect()
    };
    assert_eq!(new(&items), [None, Some("b 2.zip".into())]);
    assert_eq!(
        new(&unpacked.unwrap()),
        [Some("Dragon 2".into()), Some("dragon 3".into())]
    );
    let result = setup.add_choosing("path:F", &paths, true, &DISK).unwrap();
    assert_eq!(
        result.added[1],
        AddedItem {
            id: "path:F/dragon 3".into(),
            name: "dragon 3".into(),
            source: None
        }
    );
    let plain = setup.add_choosing("path:F", &paths, false, &DISK).unwrap();
    assert_eq!(names(&plain), ["a.zip", "b 2.zip"]);
}

#[test]
fn only_zip_files_offer_the_choice() {
    let setup = setup();
    let model = setup.zip("model.3mf", &[entry("a", "a")]);
    fs::create_dir(setup.outside.join("folder.zip")).unwrap();
    let paths = [model, setup.outside.join("folder.zip")];
    assert_eq!(setup.preview_both("path:F", &paths).unwrap().1, None);
}

#[test]
fn tags_come_along_unless_their_ids_are_used() {
    let setup = setup();
    let tags = |number: u8| {
        setup.library.sidecar("spare", &[("x.stl", number)]);
        let text = fs::read_to_string(setup.library.sidecar_path("spare")).unwrap();
        fs::remove_dir_all(setup.library.root.join("spare")).unwrap();
        text
    };
    let zip = |name: &str, number: u8| {
        let entries = [
            entry("x.stl", "x"),
            entry(manifest::MANIFEST_NAME, &tags(number)),
        ];
        setup.zip(name, &entries)
    };
    let paths = [zip("Used.zip", 1), zip("New.zip", 5), zip("Again.zip", 5)];
    let shown: Vec<_> = setup
        .unpacked(&paths)
        .into_iter()
        .map(|item| item.problem.is_some())
        .collect();
    assert_eq!(shown, [true, false, true]);
    let result = setup.add_choosing("path:F", &paths, true, &DISK).unwrap();
    assert_eq!(names(&result), ["New"]);
    assert_eq!(setup.library.entries("F/New"), [("x.stl".to_string(), 5)]);
    assert!(result.not_added[0].reason.contains("already belong"));
    // As ZIP files they can all come.
    let plain = setup.add_choosing("path:F", &paths, false, &DISK).unwrap();
    assert_eq!(plain.added.len(), 3);
}

#[test]
fn accented_names_are_read_with_and_without_the_hint() {
    let setup = setup();
    let mut hinted = entry("Rồng/đầu.stl", "1");
    hinted.flags = 1 << 11;
    let mut dos = entry("", "3");
    dos.name = b"Rag\x94n.stl".to_vec();
    let zip = setup.zip("a.zip", &[hinted, entry("Rồng/đuôi.stl", "2"), dos]);
    assert_eq!(
        setup.add_unpacked(&[zip]),
        [
            folder("a"),
            file("a/Ragön.stl", "3"),
            folder("a/Rồng"),
            file("a/Rồng/đuôi.stl", "2"),
            file("a/Rồng/đầu.stl", "1"),
        ]
    );
}

#[cfg(target_os = "macos")]
#[test]
fn files_from_the_internet_stay_marked() {
    let setup = setup();
    let zip = setup.zip("a.zip", &[entry("Set/run.command", "echo")]);
    let mark = "0083;65f4a1b2;Safari;0E8A";
    let xattr = |arguments: &[&str], path: &Path| {
        let output = std::process::Command::new("xattr")
            .args(arguments)
            .arg(path)
            .output()
            .unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout).unwrap()
    };
    xattr(&["-w", "com.apple.quarantine", mark], &zip);
    let source = "com.apple.metadata:kMDItemWhereFroms";
    xattr(&["-w", source, "where it came from"], &zip);
    setup.add_unpacked(&[zip]);
    let added = setup.library.root.join("F/Set/run.command");
    assert_eq!(xattr(&["-p", "com.apple.quarantine"], &added).trim(), mark);
    assert_eq!(xattr(&["-p", source], &added).trim(), "where it came from");
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(
        fs::metadata(&added).unwrap().permissions().mode() & 0o111,
        0
    );
}

#[cfg(windows)]
#[test]
fn files_from_the_internet_stay_marked() {
    let setup = setup();
    let zip = setup.zip("a.zip", &[entry("Set/run.cmd", "echo")]);
    let stream = |path: &Path| PathBuf::from(format!("{}:Zone.Identifier", path.display()));
    let mark = "[ZoneTransfer]\r\nZoneId=3\r\n";
    fs::write(stream(&zip), mark).unwrap();
    setup.add_choosing("path:F", &[zip], true, &DISK).unwrap();
    let added = setup.library.root.join("F/Set/run.cmd");
    assert_eq!(fs::read_to_string(stream(&added)).unwrap(), mark);
}

impl Setup {
    /// Lets ZIP files of the library wait, as the row menu does.
    fn wait(&self, drops: &DropState, ids: &[&str]) -> CommandResult<String> {
        let ids: Vec<_> = ids.iter().map(ToString::to_string).collect();
        wait_for_unpacking_domain(&self.library.state, drops, "library", &ids, None)
    }

    /// Takes one item out of a ZIP of the library, as the list of its contents does.
    fn take_out(&self, drops: &DropState, zip: &str, inside: &str) -> (DroppedItem, DropOutcome) {
        let state = &self.library.state;
        let id = wait_for_unpacking_domain(
            state,
            drops,
            "library",
            &[zip.to_string()],
            Some(inside.to_string()),
        )
        .unwrap();
        let names = ("library", "path:F", id.as_str());
        let DropPreview::Ready { mut items, .. } =
            preview_drop_domain(state, drops, names, "run", &DISK).unwrap()
        else {
            panic!("cancelled");
        };
        let outcome =
            add_dropped_domain(state, drops, names, true, "run", &DISK, &mut |_| {}).unwrap();
        (items.remove(0), outcome)
    }

    fn library_zip(&self, path: &str, entries: &[Entry]) {
        fs::write(self.library.root.join(path), zip_bytes(entries)).unwrap();
    }
}

#[test]
fn a_zip_of_the_library_is_unpacked_beside_itself() {
    let setup = setup();
    setup.library_zip("F/one.zip", &[entry("Dragon/body.stl", "body")]);
    setup.library_zip("F/two.zip", &[entry("a.stl", "other")]);
    let mut locked = entry("x.stl", "x");
    locked.flags = 1;
    setup.library_zip("F/locked.zip", &[locked]);
    setup.library.snapshot();
    let before = everything(&setup.library.root);
    let state = &setup.library.state;
    let drops = DropState::default();
    let ids = ["path:F/one.zip", "path:F/locked.zip", "path:F/two.zip"];
    let id = setup.wait(&drops, &ids).unwrap();
    let names = ("library", "path:F", id.as_str());

    let DropPreview::Ready { items, unpacked } =
        preview_drop_domain(state, &drops, names, "run", &DISK).unwrap()
    else {
        panic!("cancelled");
    };
    assert_eq!(unpacked, None);
    assert_eq!(items[0].name, "Dragon");
    assert_eq!(items[0].from.as_deref(), Some("one.zip"));
    let problem = Some("It is protected with a password".to_string());
    assert_eq!((&items[1].problem, &items[1].note), (&problem, &None));
    assert_eq!(items[2].new_name.as_deref(), Some("a 2.stl"));

    // Never as ZIP files, and only in their own folder.
    let add =
        |names, unpack| add_dropped_domain(state, &drops, names, unpack, "run", &DISK, &mut |_| {});
    assert!(add(names, false).is_err());
    let DropOutcome::Done { result } = add(("library", "path:.", id.as_str()), true).unwrap()
    else {
        panic!("cancelled");
    };
    assert_eq!(result.added, []);
    assert!(result.not_added[0]
        .reason
        .contains("no longer in this folder"));
    assert_eq!(everything(&setup.library.root), before);

    let DropOutcome::Done { result } = add(names, true).unwrap() else {
        panic!("cancelled");
    };
    let added: Vec<_> = result
        .added
        .iter()
        .map(|item| (item.id.as_str(), item.source.as_deref()))
        .collect();
    assert_eq!(
        added,
        [
            ("path:F/Dragon", Some("path:F/one.zip")),
            ("path:F/a 2.stl", Some("path:F/two.zip")),
        ]
    );
    assert_eq!(result.not_added[0].name, "locked.zip");
    let after = everything(&setup.library.root);
    assert_eq!(after.len(), before.len() + 3);
    for (name, content) in before {
        assert_eq!(after[&name], content, "{name}");
    }
}

#[test]
fn one_item_comes_out_without_the_folders_around_it() {
    let setup = setup();
    let pack = [
        entry("Pack/Dragon/body.stl", "body"),
        entry("Pack/Dragon/parts/wing.stl", "wing"),
        entry("Pack/Dragon 2/body.stl", "second"),
        entry("Pack/read me.txt", "text"),
    ];
    setup.library_zip("F/pack.zip", &pack);
    setup.library.snapshot();
    let drops = DropState::default();
    let root = &setup.library.root;
    let (item, _) = setup.take_out(&drops, "path:F/pack.zip", "Pack/Dragon");
    assert_eq!((item.name.as_str(), item.files), ("Dragon", 2));
    assert_eq!(
        fs::read_to_string(root.join("F/Dragon/parts/wing.stl")).unwrap(),
        "wing"
    );
    assert!(!root.join("F/Pack").exists() && !root.join("F/Dragon 2").exists());

    // One file, and never over a taken name.
    let (item, _) = setup.take_out(&drops, "path:F/pack.zip", "Pack/Dragon 2/body.stl");
    assert_eq!((item.name.as_str(), &item.new_name), ("body.stl", &None));
    let (item, _) = setup.take_out(&drops, "path:F/pack.zip", "Pack/Dragon/body.stl");
    assert_eq!(item.new_name.as_deref(), Some("body 2.stl"));
    assert_eq!(
        fs::read_to_string(root.join("F/body.stl")).unwrap(),
        "second"
    );
    assert_eq!(
        fs::read_to_string(root.join("F/body 2.stl")).unwrap(),
        "body"
    );
    assert_eq!(fs::read(root.join("F/pack.zip")).unwrap(), zip_bytes(&pack));
}

#[test]
fn only_a_path_of_the_zip_comes_out_and_only_of_a_good_zip() {
    let setup = setup();
    setup.library_zip("F/pack.zip", &[entry("Pack/a.stl", "a")]);
    setup.library_zip(
        "F/bad.zip",
        &[entry("Pack/a.stl", "a"), entry("../b.stl", "b")],
    );
    setup.library.snapshot();
    let before = everything(&setup.library.root);
    let drops = DropState::default();
    for inside in [
        "",
        "Pack/b.stl",
        "Pac",
        "pack/a.stl",
        "../F/a.stl",
        "/etc/hosts",
        "Pack/a.stl/",
    ] {
        let (item, outcome) = setup.take_out(&drops, "path:F/pack.zip", inside);
        assert_eq!(
            item.problem.as_deref(),
            Some("This item is no longer in it"),
            "{inside}"
        );
        assert!(matches!(outcome, DropOutcome::Done { result } if result.added.is_empty()));
    }
    let (item, _) = setup.take_out(&drops, "path:F/bad.zip", "Pack/a.stl");
    assert_eq!(item.problem.as_deref(), Some("A path in it leads outside"));
    assert_eq!(everything(&setup.library.root), before);
    let both = ["path:F/pack.zip".to_string(), "path:F/bad.zip".to_string()];
    assert!(wait_for_unpacking_domain(
        &setup.library.state,
        &drops,
        "library",
        &both,
        Some("Pack".into())
    )
    .is_err());
}

#[test]
fn only_unchanged_zip_files_of_one_folder_can_wait() {
    let setup = setup();
    let zip = [entry("x.stl", "x")];
    setup.library_zip("F/one.zip", &zip);
    setup.library_zip("top.zip", &zip);
    fs::create_dir(setup.library.root.join("F/folder.zip")).unwrap();
    setup.library.snapshot();
    let drops = DropState::default();
    let refused = |ids: &[&str]| setup.wait(&drops, ids).unwrap_err().message;
    assert!(refused(&[]).contains("at least one"));
    assert!(refused(&["path:F/a.stl"]).contains("not a ZIP file"));
    assert!(refused(&["path:F/folder.zip"]).contains("not a ZIP file"));
    assert!(refused(&["path:F/one.zip", "path:top.zip"]).contains("one folder"));
    assert!(refused(&["path:F/../../x.zip"]).contains("rescan"));
    assert!(setup.wait(&drops, &["path:top.zip"]).is_ok());
    setup.library_zip("F/one.zip", &[entry("longer.stl", "longer")]);
    assert!(refused(&["path:F/one.zip"]).contains("rescan"));
    // Added from outside, a ZIP of the library is refused as before.
    let path = setup.library.root.join("top.zip");
    let (items, _) = setup.preview_both("path:F", &[path]).unwrap();
    assert!(items[0]
        .problem
        .as_ref()
        .unwrap()
        .contains("already in a library"));
}

#[test]
fn a_zip_of_the_library_that_breaks_gets_no_hint_about_adding() {
    let setup = setup();
    let mut wrong = entry("a.stl", "aaaa");
    wrong.checksum ^= 1;
    setup.library_zip("F/one.zip", &[wrong]);
    setup.library.snapshot();
    let drops = DropState::default();
    let id = setup.wait(&drops, &["path:F/one.zip"]).unwrap();
    let names = ("library", "path:F", id.as_str());
    let state = &setup.library.state;
    let error = add_dropped_domain(state, &drops, names, true, "run", &DISK, &mut |_| {});
    assert!(error
        .unwrap_err()
        .message
        .ends_with("only one part of a ZIP file"));
}

fn listed(entries: &[Entry]) -> Result<crate::backend::zip_contents::ZipContents, String> {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.zip");
    fs::write(&path, zip_bytes(entries)).unwrap();
    crate::backend::zip_contents::read(fs::File::open(path).unwrap(), &|| false)
}

#[test]
fn the_contents_of_a_zip_match_the_shared_fixture() {
    let found = listed(&[
        entry("Dragon/", ""),
        entry("Dragon/Dragon v2.stl", "solid"),
        entry("Dragon/parts/Flügel.3mf", "12"),
        entry("read me.txt", "hello"),
        entry("__MACOSX/Dragon/._Dragon v2.stl", "x"),
        entry("Dragon/.DS_Store", "x"),
    ])
    .unwrap();
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/zip-contents.json")).unwrap();
    assert_eq!(serde_json::to_value(found).unwrap(), fixture);
}

#[test]
fn what_cannot_be_unpacked_is_still_listed() {
    let mut secret = entry("secret.stl", "abc");
    secret.flags = 1;
    let mut link = entry("link", "target");
    link.mode = 0o120_777;
    let mut odd = entry("odd.bin", "abc");
    odd.method = 99;
    let found = listed(&[
        secret,
        link,
        odd,
        entry("../outside.txt", "1"),
        entry("/a//b/./c.txt", "1"),
    ])
    .unwrap();
    assert!(found.protected);
    let paths: Vec<_> = found.entries.iter().map(|entry| &entry.path[..]).collect();
    assert_eq!(
        paths,
        [
            "secret.stl",
            "link",
            "odd.bin",
            "../outside.txt",
            "a/b/c.txt"
        ]
    );
    assert_eq!(listed(&[]).unwrap().entries, []);
    let long = "a/".repeat(600) + "b";
    assert!(listed(&[entry(&long, "1")])
        .unwrap_err()
        .contains("too long"));
}

#[test]
fn a_newer_request_stops_listing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.zip");
    fs::write(&path, zip_bytes(&[entry("a", "1")])).unwrap();
    let file = fs::File::open(path).unwrap();
    assert!(crate::backend::zip_contents::read(file, &|| true).is_err());
}

impl Setup {
    /// Content or message, and whether it was cut.
    fn shown(&self, inside: &str) -> Result<(String, bool), String> {
        crate::backend::asset_operations::preview_zip_item_domain(
            &self.library.state,
            "library",
            "path:Pack.zip",
            inside,
            &|_| false,
            &|| false,
        )
        .map(|found| (found.content.or(found.message).unwrap(), found.truncated))
        .map_err(|error| error.message)
    }

    /// The bytes that reach the STEP helper stand for the mesh of a STEP file.
    fn model(&self, inside: &str) -> Result<Vec<u8>, String> {
        crate::backend::asset_operations::preview_zip_model_domain(
            &self.library.state,
            "library",
            "path:Pack.zip",
            inside,
            &|_| false,
            &|| false,
            &|source, _| Ok(source.to_vec()),
        )
        .map_err(|error| error.message)
    }

    fn with_pack(entries: &[Entry]) -> Self {
        let setup = setup();
        setup.library_zip("Pack.zip", entries);
        setup.library.snapshot();
        setup
    }
}

const TRIANGLE: &str = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";

#[test]
fn one_file_of_a_zip_is_shown_without_unpacking() {
    let long = "a".repeat(70_000);
    let setup = Setup::with_pack(&[
        entry("Dragon/", ""),
        entry("/Dragon//front.PNG", "picture"),
        entry("Dragon/read me.txt", "Grüße"),
        entry("Dragon/long.txt", &long),
        entry("Dragon/body.obj", TRIANGLE),
        entry("Dragon/part.step", "ISO"),
        entry("Dragon/plan.pdf", "%PDF"),
    ]);
    let before = everything(&setup.library.root);
    let (picture, _) = setup.shown("Dragon/front.PNG").unwrap();
    assert_eq!(picture, "data:image/png;base64,cGljdHVyZQ==");
    assert_eq!(
        setup.shown("Dragon/read me.txt"),
        Ok(("Grüße".into(), false))
    );
    assert_eq!(
        setup.shown("Dragon/long.txt"),
        Ok((long[..64 * 1024].into(), true))
    );
    let mesh = setup.model("Dragon/body.obj").unwrap();
    assert!(crate::model_mesh::check_encoded(&mesh, &Default::default()));
    assert_eq!(setup.model("Dragon/part.step").unwrap(), b"ISO");
    let (message, _) = setup.shown("Dragon/plan.pdf").unwrap();
    assert!(message.contains("unavailable"), "{message}");
    assert!(setup.model("Dragon/front.PNG").is_err());
    assert_eq!(everything(&setup.library.root), before);
}

#[test]
fn says_why_a_file_of_a_zip_is_not_shown() {
    let mut secret = entry("secret.txt", "abc");
    secret.flags = 1;
    // bzip2
    let mut odd = entry("odd.txt", "abc");
    odd.method = 12;
    let mut broken = entry("broken.obj", TRIANGLE);
    broken.checksum ^= 1;
    let setup = Setup::with_pack(&[
        secret,
        odd,
        broken,
        entry("empty.obj", ""),
        entry("__MACOSX/a.txt", "helper"),
        entry("folder.txt/", ""),
    ]);
    let why = |inside: &str| setup.shown(inside).unwrap_err();
    assert!(why("secret.txt").contains("password"));
    assert!(why("odd.txt").contains("packed in a way"));
    assert!(setup.model("broken.obj").unwrap_err().contains("damaged"));
    assert!(setup.model("empty.obj").is_err());
    for gone in ["../secret.txt", "a.txt", "__MACOSX/a.txt", "folder.txt"] {
        assert!(why(gone).contains("no longer"), "{gone}");
    }
}

#[test]
fn a_file_of_a_zip_stops_at_its_limit() {
    use crate::backend::zip_contents::{read_item, Amount};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.zip");
    let mut packed = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    packed.write_all(&vec![0; 5_000_000]).unwrap();
    let mut large = entry("a.png", "");
    large.data = packed.finish().unwrap();
    large.method = 8;
    large.size = 5_000_000;
    let mut liar = large.clone();
    liar.name = b"liar.png".to_vec();
    liar.size = 10;
    fs::write(&path, zip_bytes(&[large, liar, entry("b.png", "12345")])).unwrap();
    let read = |inside: &str, most, stopped: bool| {
        let file = fs::File::open(&path).unwrap();
        read_item(file, inside, Amount::Whole(most, "too large"), &|| stopped)
    };
    assert_eq!(read("a.png", 2_000_000, false).unwrap_err(), "too large");
    assert!(read("liar.png", 2_000_000, false).is_err());
    assert_eq!(read("b.png", 5, false).unwrap(), b"12345");
    assert_eq!(read("b.png", 4, false).unwrap_err(), "too large");
    assert!(read("b.png", 5, true).is_err());
}

#[test]
fn a_zip_in_the_cloud_is_not_read_for_one_file() {
    let setup = Setup::with_pack(&[entry("a.txt", "abc")]);
    let error = crate::backend::asset_operations::preview_zip_item_domain(
        &setup.library.state,
        "library",
        "path:Pack.zip",
        "a.txt",
        &|_| true,
        &|| false,
    );
    assert!(error.unwrap_err().message.contains("only in the cloud"));
}
