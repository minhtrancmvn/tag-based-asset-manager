//! System file IDs, used to recognize a file after it was renamed or moved outside the app.
//!
//! IDs come from folder listings and file attributes only. Nothing here opens a file's contents, so an online-only
//! file stays online-only.

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::path::{Component, Path, PathBuf};

/// The inode number on macOS, the file ID on Windows. Means something only together with its volume.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) struct FileId(pub(crate) u64);

/// Written as decimal text: JSON readers may round large numbers.
impl Serialize for FileId {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for FileId {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        text.parse().map(FileId).map_err(serde::de::Error::custom)
    }
}

/// The volume and file ID in attributes a scan already read. Windows attributes don't hold them; see
/// `ids_in_folder`.
#[cfg(unix)]
pub(crate) fn device_and_id(metadata: &std::fs::Metadata) -> (Option<u64>, Option<FileId>) {
    use std::os::unix::fs::MetadataExt;
    (Some(metadata.dev()), Some(FileId(metadata.ino())))
}

#[cfg(not(unix))]
pub(crate) fn device_and_id(_metadata: &std::fs::Metadata) -> (Option<u64>, Option<FileId>) {
    (None, None)
}

/// IDs of the items in the folders a move touches. Windows attributes hold none, so there each folder is listed once,
/// the way a scan does it.
#[derive(Default)]
pub(crate) struct ItemIds {
    #[cfg(windows)]
    listed:
        std::collections::HashMap<PathBuf, std::collections::HashMap<std::ffi::OsString, FileId>>,
}

impl ItemIds {
    #[cfg(not(windows))]
    pub(crate) fn device_and_id(&mut self, path: &Path) -> (Option<u64>, Option<FileId>) {
        std::fs::symlink_metadata(path)
            .map(|metadata| device_and_id(&metadata))
            .unwrap_or_default()
    }

    #[cfg(windows)]
    pub(crate) fn device_and_id(&mut self, path: &Path) -> (Option<u64>, Option<FileId>) {
        let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else {
            return (None, None);
        };
        let ids = self
            .listed
            .entry(folder.to_path_buf())
            .or_insert_with(|| ids_in_folder(folder).0);
        (None, ids.get(name).copied())
    }
}

/// What a scan needs to know about the volume of a library root, read once per scan.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct RootVolume {
    /// Stays the same while the volume exists. File IDs of another identity mean nothing.
    pub(crate) identity: Option<String>,
    /// The file system keeps a file's ID until the file is deleted.
    lasting: bool,
    device: Option<u64>,
    /// Sync folders the system names itself (Windows environment variables).
    cloud_roots: Vec<PathBuf>,
}

impl RootVolume {
    /// Anything that can't be read counts as a drive without lasting IDs.
    pub(crate) fn read(root: &Path) -> Self {
        // Windows names a volume even for a folder that doesn't exist.
        let Ok(metadata) = std::fs::symlink_metadata(root) else {
            return Self::default();
        };
        let identity = volume_identity(root);
        let lasting = identity.is_some()
            && crate::watch::volume_info(root)
                .is_ok_and(|(fs_name, local)| file_system_is_trusted(&fs_name, local));
        Self {
            identity,
            lasting,
            device: device_and_id(&metadata).0,
            cloud_roots: named_cloud_roots(),
        }
    }

    /// Whether IDs seen on `device` belong to this volume's identity.
    pub(crate) fn contains(&self, device: Option<u64>) -> bool {
        self.identity.is_some() && device == self.device
    }

    /// Whether IDs in `dir` last. `device` is the folder's own, so a volume mounted inside the library doesn't
    /// inherit the root's answer.
    pub(crate) fn ids_are_lasting(&self, dir: &Path, device: Option<u64>) -> bool {
        self.lasting
            && self.contains(device)
            && !self.cloud_roots.iter().any(|root| dir.starts_with(root))
            && !in_untested_cloud_folder(&component_names(dir), cfg!(windows))
    }
}

/// Whether an item in one folder can be renamed into the other. When the system doesn't say, they count as two drives:
/// copying works for both.
pub(crate) fn on_same_drive(one: &Path, two: &Path) -> bool {
    #[cfg(unix)]
    {
        let device = |path: &Path| {
            std::fs::symlink_metadata(path)
                .ok()
                .and_then(|item| device_and_id(&item).0)
        };
        device(one).is_some() && device(one) == device(two)
    }
    #[cfg(not(unix))]
    {
        let drive = volume_identity(one);
        drive.is_some() && drive == volume_identity(two)
    }
}

/// Only file systems known to keep IDs through a rename, a move and a restart. Names are the ones the system
/// reports: `apfs` on macOS, `NTFS` on Windows.
fn file_system_is_trusted(fs_name: &str, local: bool) -> bool {
    local && matches!(fs_name, "apfs" | "NTFS")
}

fn component_names(path: &Path) -> Vec<String> {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(name) => Some(name.to_string_lossy().to_lowercase()),
            _ => None,
        })
        .collect()
}

/// Whether a path lies in a sync folder whose client has not been shown to keep IDs. `names` are lowercase.
///
/// Tested on 2026-12-23 (`docs/progress-log.md`): OneDrive and iCloud Drive on macOS keep them. Nothing has been
/// tested on Windows.
fn in_untested_cloud_folder(names: &[String], windows: bool) -> bool {
    let is_dropbox = |name: &String| name == "dropbox" || name.starts_with("dropbox (");
    // Where Google Drive mirrors files. A client that downloads a renamed file anew would make the old one look
    // deleted.
    let is_google = |name: &String| name == "my drive" || name == "google drive";
    if names.iter().any(|name| is_dropbox(name) || is_google(name)) {
        return true;
    }
    if windows {
        return names.iter().any(|name| {
            name == "onedrive"
                || name.starts_with("onedrive - ")
                || name == "iclouddrive"
                || name == "icloud drive"
                || name.starts_with("cloudmounter")
        });
    }
    names.windows(3).any(|part| {
        matches!(part, [library, storage, service]
            if library == "library" && storage == "cloudstorage" && !service.starts_with("onedrive"))
    })
}

#[cfg(windows)]
fn named_cloud_roots() -> Vec<PathBuf> {
    ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
        .iter()
        .filter_map(std::env::var_os)
        // Library roots are canonical, so these must be too.
        .filter_map(|path| std::fs::canonicalize(path).ok())
        .collect()
}

#[cfg(not(windows))]
fn named_cloud_roots() -> Vec<PathBuf> {
    Vec::new()
}

/// The volume's UUID, which survives a remount and a restart.
#[cfg(target_os = "macos")]
fn volume_identity(root: &Path) -> Option<String> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    #[repr(C, packed(4))]
    struct Answer {
        length: u32,
        uuid: [u8; 16],
    }

    let path = CString::new(root.as_os_str().as_bytes()).ok()?;
    let mut stats = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: `path` is NUL-terminated and `stats` is valid for writes.
    if unsafe { libc::statfs(path.as_ptr(), stats.as_mut_ptr()) } != 0 {
        return None;
    }
    // SAFETY: `statfs` returned 0, so it filled `stats`.
    let stats = unsafe { stats.assume_init() };
    let mut request = libc::attrlist {
        bitmapcount: libc::ATTR_BIT_MAP_COUNT,
        reserved: 0,
        commonattr: 0,
        volattr: libc::ATTR_VOL_INFO | libc::ATTR_VOL_UUID,
        dirattr: 0,
        fileattr: 0,
        forkattr: 0,
    };
    let mut answer = Answer {
        length: 0,
        uuid: [0; 16],
    };
    let size = std::mem::size_of::<Answer>();
    // Volume attributes are only answered for the mount point itself.
    // SAFETY: `f_mntonname` is a NUL-terminated array filled by `statfs`; `request` and `answer` are valid for
    // the call and `answer` holds its stated size.
    let failed = unsafe {
        libc::getattrlist(
            stats.f_mntonname.as_ptr(),
            (&raw mut request).cast(),
            (&raw mut answer).cast(),
            size,
            0,
        )
    } != 0;
    let uuid = answer.uuid;
    if failed || answer.length as usize != size || uuid == [0; 16] {
        return None;
    }
    Some(uuid::Uuid::from_bytes(uuid).to_string())
}

/// The serial number the volume got when it was formatted.
#[cfg(windows)]
fn volume_identity(root: &Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{GetVolumeInformationW, GetVolumePathNameW};

    let path: Vec<u16> = root.as_os_str().encode_wide().chain([0]).collect();
    let mut volume = vec![0u16; 32_768];
    // SAFETY: `path` is NUL-terminated; `volume` holds its stated length.
    if unsafe { GetVolumePathNameW(path.as_ptr(), volume.as_mut_ptr(), volume.len() as u32) } == 0 {
        return None;
    }
    let length = volume.iter().position(|&c| c == 0).unwrap_or(volume.len());
    let mut volume = crate::watch::win32_root(volume.get(..length).unwrap_or_default());
    volume.push(0);
    let mut serial = 0u32;
    // SAFETY: `volume` is NUL-terminated and `serial` is valid for writes; the other out-parameters are optional
    // and passed as null.
    let ok = unsafe {
        GetVolumeInformationW(
            volume.as_ptr(),
            std::ptr::null_mut(),
            0,
            &raw mut serial,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };
    (ok != 0 && serial != 0).then(|| format!("{serial:08x}"))
}

#[cfg(not(any(target_os = "macos", windows)))]
fn volume_identity(_root: &Path) -> Option<String> {
    None
}

/// Where Windows puts each field of `FILE_ID_BOTH_DIR_INFO`; a test on Windows compares them with the real type.
#[cfg_attr(not(windows), allow(dead_code))]
mod directory_record {
    pub(super) const NEXT: usize = 0;
    pub(super) const NAME_BYTES: usize = 60;
    pub(super) const ID: usize = 96;
    pub(super) const NAME: usize = 104;
}

/// Names (UTF-16) and IDs from one answer of a folder listing. Stops at anything that doesn't fit the buffer, and
/// leaves out entries for which the file system has no ID.
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_directory_records(buffer: &[u8]) -> Vec<(Vec<u16>, FileId)> {
    use directory_record::{ID, NAME, NAME_BYTES, NEXT};
    let u32_at = |at: usize| {
        let bytes = buffer.get(at..at.checked_add(4)?)?;
        Some(u32::from_le_bytes(bytes.try_into().ok()?) as usize)
    };
    let mut records = Vec::new();
    let mut start = 0usize;
    loop {
        let record = (|| {
            let next = u32_at(start.checked_add(NEXT)?)?;
            let name_bytes = u32_at(start.checked_add(NAME_BYTES)?)?;
            let id_at = start.checked_add(ID)?;
            let id = u64::from_le_bytes(buffer.get(id_at..id_at.checked_add(8)?)?.try_into().ok()?);
            let name_at = start.checked_add(NAME)?;
            let name: Vec<u16> = buffer
                .get(name_at..name_at.checked_add(name_bytes)?)?
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| u16::from_le_bytes(*pair))
                .collect();
            Some((next, name, id))
        })();
        let Some((next, name, id)) = record else {
            break;
        };
        // 0 and all ones mean "no ID".
        if id != 0 && id != u64::MAX {
            records.push((name, FileId(id)));
        }
        if next == 0 {
            break;
        }
        let Some(following) = start.checked_add(next) else {
            break;
        };
        start = following;
    }
    records
}

/// The IDs of everything directly in `dir`, from one listing, without opening the entries. The second value is false
/// if the listing failed or stopped early: an ID that is not in it may still exist.
#[cfg(windows)]
pub(crate) fn ids_in_folder(
    dir: &Path,
) -> (std::collections::HashMap<std::ffi::OsString, FileId>, bool) {
    use std::os::windows::{ffi::OsStringExt, fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Foundation::ERROR_NO_MORE_FILES;
    use windows_sys::Win32::Storage::FileSystem::{
        FileIdBothDirectoryInfo, GetFileInformationByHandleEx, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_LIST_DIRECTORY, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };

    let mut ids = std::collections::HashMap::new();
    let Ok(folder) = std::fs::OpenOptions::new()
        .access_mode(FILE_LIST_DIRECTORY)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(dir)
    else {
        return (ids, false);
    };
    // The records need 8-byte alignment.
    let mut buffer = vec![0u64; 8 * 1024];
    let size = std::mem::size_of_val(buffer.as_slice());
    loop {
        buffer.fill(0);
        // SAFETY: `folder` is an open directory handle and `buffer` holds its stated size in bytes.
        let ok = unsafe {
            GetFileInformationByHandleEx(
                folder.as_raw_handle(),
                FileIdBothDirectoryInfo,
                buffer.as_mut_ptr().cast(),
                size as u32,
            )
        };
        // Each call continues where the last one stopped, until there is nothing left.
        if ok == 0 {
            let error = std::io::Error::last_os_error().raw_os_error();
            return (ids, error == Some(ERROR_NO_MORE_FILES as i32));
        }
        // SAFETY: every byte of `buffer` is initialized, and `u8` has no alignment need.
        let bytes = unsafe { std::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), size) };
        ids.extend(
            parse_directory_records(bytes)
                .into_iter()
                .map(|(name, id)| (std::ffi::OsString::from_wide(&name), id)),
        );
    }
}

#[cfg(test)]
#[path = "file_id_tests.rs"]
mod tests;
