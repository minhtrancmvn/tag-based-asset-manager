use super::*;
use std::fs;

#[cfg(unix)]
fn id_of(path: &Path) -> FileId {
    device_and_id(&fs::symlink_metadata(path).unwrap())
        .1
        .unwrap()
}

#[cfg(windows)]
fn id_of(path: &Path) -> FileId {
    ids_in_folder(path.parent().unwrap()).0[path.file_name().unwrap()]
}

fn names(path: &str) -> Vec<String> {
    path.split(['/', '\\'])
        .filter(|part| !part.is_empty())
        .map(str::to_lowercase)
        .collect()
}

#[test]
fn file_id_survives_rename_and_move() {
    let dir = tempfile::tempdir().unwrap();
    let (a, b) = (dir.path().join("a.stl"), dir.path().join("b.stl"));
    let moved = dir.path().join("sub/c.stl");
    fs::create_dir(dir.path().join("sub")).unwrap();
    fs::write(&a, b"model").unwrap();
    let id = id_of(&a);
    fs::rename(&a, &b).unwrap();
    assert_eq!(id_of(&b), id);
    fs::rename(&b, &moved).unwrap();
    assert_eq!(id_of(&moved), id);
}

#[test]
fn file_id_differs_for_a_copy() {
    let dir = tempfile::tempdir().unwrap();
    let (a, b) = (dir.path().join("a.stl"), dir.path().join("b.stl"));
    fs::write(&a, b"model").unwrap();
    fs::copy(&a, &b).unwrap();
    assert_ne!(id_of(&a), id_of(&b));
}

#[test]
fn file_id_volume_identity_is_stable() {
    let dir = tempfile::tempdir().unwrap();
    let sub = dir.path().join("sub");
    fs::create_dir(&sub).unwrap();
    let first = RootVolume::read(dir.path());
    assert!(first.identity.is_some());
    assert_eq!(first, RootVolume::read(dir.path()));
    assert_eq!(first.identity, RootVolume::read(&sub).identity);
}

#[test]
fn file_id_not_trusted_on_other_file_systems() {
    assert!(file_system_is_trusted("apfs", true));
    assert!(file_system_is_trusted("NTFS", true));
    for name in ["exfat", "exFAT", "smbfs", "CloudMounter/googledrive", ""] {
        assert!(!file_system_is_trusted(name, true), "{name}");
    }
    assert!(!file_system_is_trusted("NTFS", false), "network share");
}

#[test]
fn file_id_not_trusted_on_untested_cloud_folders() {
    for path in [
        "/Users/me/Library/CloudStorage/Dropbox/Models",
        "/Users/me/Library/CloudStorage/GoogleDrive-me/My Drive",
        "/Users/me/Dropbox/Models",
        "/Users/me/Dropbox (Personal)/Models",
        "/Users/me/My Drive/Models",
        "/Users/me/Google Drive/Models",
    ] {
        assert!(in_untested_cloud_folder(&names(path), false), "{path}");
    }
    for path in [
        "/Users/me/Models",
        "/Users/me/Library/CloudStorage/OneDrive-Personal/Models",
        "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Models",
    ] {
        assert!(!in_untested_cloud_folder(&names(path), false), "{path}");
    }
    for path in [
        r"C:\Users\me\OneDrive\Models",
        r"C:\Users\me\OneDrive - Studio\Models",
        r"C:\Users\me\iCloudDrive\Models",
        r"D:\Dropbox\Models",
        r"C:\CloudMounter\Drive",
        r"C:\Users\me\My Drive\Models",
        r"C:\Users\me\Google Drive\Models",
    ] {
        assert!(in_untested_cloud_folder(&names(path), true), "{path}");
    }
    assert!(!in_untested_cloud_folder(
        &names(r"C:\Users\me\Models"),
        true
    ));
}

#[test]
fn file_id_not_trusted_on_another_volume_or_named_sync_folder() {
    let volume = RootVolume {
        identity: Some("volume".into()),
        lasting: true,
        device: Some(1),
        cloud_roots: vec![PathBuf::from("/library/Sync")],
    };
    let models = Path::new("/library/Models");
    assert!(volume.ids_are_lasting(models, Some(1)));
    assert!(!volume.ids_are_lasting(models, Some(2)), "other volume");
    assert!(!volume.ids_are_lasting(models, None), "unknown volume");
    assert!(!volume.ids_are_lasting(Path::new("/library/Sync/a"), Some(1)));
    assert!(!RootVolume::default().ids_are_lasting(models, None));
}

#[test]
fn file_id_not_trusted_on_a_missing_root() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("missing");
    let volume = RootVolume::read(&missing);
    assert_eq!(volume, RootVolume::default());
    assert!(!volume.ids_are_lasting(&missing, volume.device));
}

#[test]
fn file_id_is_saved_as_text() {
    let id = FileId(u64::MAX - 1);
    let json = serde_json::to_string(&id).unwrap();
    assert_eq!(json, "\"18446744073709551614\"");
    assert_eq!(serde_json::from_str::<FileId>(&json).unwrap(), id);
    assert!(serde_json::from_str::<FileId>("\"-1\"").is_err());
    assert!(serde_json::from_str::<FileId>("5").is_err());
}

fn record(name: &str, id: u64, last: bool) -> Vec<u8> {
    use directory_record::{ID, NAME, NAME_BYTES};
    let name: Vec<u8> = name.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut bytes = vec![0u8; NAME];
    bytes[NAME_BYTES..NAME_BYTES + 4].copy_from_slice(&(name.len() as u32).to_le_bytes());
    bytes[ID..ID + 8].copy_from_slice(&id.to_le_bytes());
    bytes.extend(name);
    bytes.resize(bytes.len().next_multiple_of(8), 0);
    if !last {
        let next = (bytes.len() as u32).to_le_bytes();
        bytes[..4].copy_from_slice(&next);
    }
    bytes
}

#[test]
fn file_id_listing_records_are_parsed_and_bounded() {
    let wide = |text: &str| text.encode_utf16().collect::<Vec<u16>>();
    let mut buffer = record("ä.stl", 7, false);
    buffer.extend(record("no-id.stl", 0, false));
    buffer.extend(record("b.stl", 9, true));
    let expected = vec![(wide("ä.stl"), FileId(7)), (wide("b.stl"), FileId(9))];
    assert_eq!(parse_directory_records(&buffer), expected);
    // A record that claims more than the buffer holds ends the list instead of reading past it.
    buffer.truncate(buffer.len() - 16);
    assert_eq!(parse_directory_records(&buffer), expected[..1]);
    assert!(parse_directory_records(&[]).is_empty());
}

#[cfg(windows)]
#[test]
fn file_id_listing_matches_each_file() {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ID_BOTH_DIR_INFO,
    };
    assert_eq!(
        directory_record::NEXT,
        std::mem::offset_of!(FILE_ID_BOTH_DIR_INFO, NextEntryOffset)
    );
    assert_eq!(
        directory_record::NAME_BYTES,
        std::mem::offset_of!(FILE_ID_BOTH_DIR_INFO, FileNameLength)
    );
    assert_eq!(
        directory_record::ID,
        std::mem::offset_of!(FILE_ID_BOTH_DIR_INFO, FileId)
    );
    assert_eq!(
        directory_record::NAME,
        std::mem::offset_of!(FILE_ID_BOTH_DIR_INFO, FileName)
    );
    let dir = tempfile::tempdir().unwrap();
    // More than one buffer's worth.
    for index in 0..900 {
        fs::write(dir.path().join(format!("asset-{index:04}-ä.stl")), b"x").unwrap();
    }
    let (ids, all) = ids_in_folder(dir.path());
    assert!(all);
    assert!(!ids_in_folder(&dir.path().join("missing")).1);
    for index in 0..900 {
        let name = format!("asset-{index:04}-ä.stl");
        let file = fs::File::open(dir.path().join(&name)).unwrap();
        // SAFETY: zero is a valid value for every field.
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        // SAFETY: `file` is open and `info` is valid for writes.
        assert_ne!(
            unsafe { GetFileInformationByHandle(file.as_raw_handle(), &raw mut info) },
            0
        );
        let expected = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
        assert_eq!(ids[std::ffi::OsStr::new(&name)], FileId(expected), "{name}");
    }
}
