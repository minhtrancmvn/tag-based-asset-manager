//! Where a file was downloaded from, as the browser noted it (docs/design/downloaded-from.md). macOS keeps it in an
//! attribute of the file, Windows in its `Zone.Identifier` stream. Only that is read, never the file itself, so a file
//! that is only in the cloud stays there.

use super::drag_out::outgoing_paths;
use super::*;

/// Longer ones are mostly signed addresses that no longer work.
const MAX_ADDRESS: usize = 2048;

/// Plain web addresses only. A browser may leave either out.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSource {
    /// The page with the link to the file.
    page: Option<String>,
    /// The file itself.
    file: Option<String>,
}

fn web_address(text: &str) -> Option<String> {
    let text = text.trim();
    let web = text.starts_with("https://") || text.starts_with("http://");
    (web && text.len() <= MAX_ADDRESS && !text.chars().any(char::is_control))
        .then(|| text.to_owned())
}

#[cfg(target_os = "macos")]
fn read(path: &Path) -> Option<FileSource> {
    from_attribute(&attribute::read(path, attribute::WHERE_FROM)?)
}

/// A property list with the address of the file and then that of the page.
#[cfg(target_os = "macos")]
fn from_attribute(bytes: &[u8]) -> Option<FileSource> {
    let list = plist::Value::from_reader(std::io::Cursor::new(bytes)).ok()?;
    let list = list.as_array()?;
    let at = |index: usize| list.get(index)?.as_string().and_then(web_address);
    Some(FileSource {
        file: at(0),
        page: at(1),
    })
}

#[cfg(windows)]
fn read(path: &Path) -> Option<FileSource> {
    use std::io::Read;
    let mut stream = path.as_os_str().to_os_string();
    stream.push(":Zone.Identifier");
    let mut bytes = Vec::new();
    let file = fs::File::open(stream).ok()?;
    file.take(64 * 1024).read_to_end(&mut bytes).ok()?;
    Some(from_zone(&String::from_utf8_lossy(&bytes)))
}

#[cfg(any(windows, test))]
fn from_zone(text: &str) -> FileSource {
    let value = |name: &str| {
        text.lines()
            .filter_map(|line| line.split_once('='))
            .find(|(key, _)| key.trim().eq_ignore_ascii_case(name))
            .and_then(|(_, value)| web_address(value))
    };
    FileSource {
        page: value("ReferrerUrl"),
        file: value("HostUrl"),
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn read(_: &Path) -> Option<FileSource> {
    None
}

/// Extended attributes of a file itself, never of what a link points to.
#[cfg(target_os = "macos")]
pub(super) mod attribute {
    use std::ffi::{CStr, CString};
    use std::io;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    /// Makes the system ask before it opens a program from the internet.
    pub(crate) const QUARANTINE: &CStr = c"com.apple.quarantine";
    pub(crate) const WHERE_FROM: &CStr = c"com.apple.metadata:kMDItemWhereFroms";

    pub(crate) fn read(path: &Path, name: &CStr) -> Option<Vec<u8>> {
        let path = CString::new(path.as_os_str().as_bytes()).ok()?;
        let mut value = vec![0_u8; 16 * 1024];
        // SAFETY: both strings end in a zero byte, and `value` is valid for writes of its length.
        let length = unsafe {
            libc::getxattr(
                path.as_ptr(),
                name.as_ptr(),
                value.as_mut_ptr().cast(),
                value.len(),
                0,
                libc::XATTR_NOFOLLOW,
            )
        };
        value.truncate(usize::try_from(length).ok()?);
        Some(value)
    }

    pub(crate) fn write(path: &Path, name: &CStr, value: &[u8]) -> io::Result<()> {
        let path = CString::new(path.as_os_str().as_bytes())?;
        // SAFETY: both strings end in a zero byte, and `value` is valid for reads of its length.
        let answer = unsafe {
            libc::setxattr(
                path.as_ptr(),
                name.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
                libc::XATTR_NOFOLLOW,
            )
        };
        if answer == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
}

/// Nothing when the file has no such note, or none with a plain web address.
pub(super) fn file_source_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
) -> CommandResult<Option<FileSource>> {
    let paths = outgoing_paths(state, library_id, &[asset_id.to_owned()])?;
    let source = paths.first().and_then(|path| read(path));
    Ok(source.filter(|source| *source != FileSource::default()))
}

#[tauri::command]
pub async fn file_source(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<Option<FileSource>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || file_source_domain(&state, &library_id, &asset_id))
        .await
        .map_err(|error| AppError::from(format!("Source task failed: {error}")))?
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn source(page: Option<&str>, file: Option<&str>) -> FileSource {
        FileSource {
            page: page.map(str::to_owned),
            file: file.map(str::to_owned),
        }
    }

    #[test]
    fn a_windows_mark_gives_page_and_file() {
        let text = "[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=https://example.com/thing/1\r\nHostUrl=https://cdn.example.com/a.zip?x=1=2\r\n";
        let expected = source(
            Some("https://example.com/thing/1"),
            Some("https://cdn.example.com/a.zip?x=1=2"),
        );
        assert_eq!(from_zone(text), expected);
        assert_eq!(from_zone("[ZoneTransfer]\r\nZoneId=3"), source(None, None));
        assert_eq!(
            from_zone("HostUrl=about:internet\nReferrerUrl=C:\\a.zip"),
            source(None, None)
        );
    }

    #[test]
    fn only_plain_web_addresses_count() {
        for bad in ["", "file:///a", "javascript:alert(1)", "https://a\u{7}b"] {
            assert_eq!(web_address(bad), None, "{bad}");
        }
        assert_eq!(
            web_address(&format!("https://{}", "a".repeat(MAX_ADDRESS))),
            None
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_mac_attribute_gives_page_and_file() {
        let bytes = |texts: &[&str]| {
            let list = texts.iter().map(|text| plist::Value::from(*text)).collect();
            let mut bytes = Vec::new();
            plist::Value::Array(list)
                .to_writer_binary(&mut bytes)
                .unwrap();
            bytes
        };
        let both = bytes(&[
            "https://cdn.example.com/a.zip",
            "https://example.com/thing/1",
        ]);
        let expected = source(
            Some("https://example.com/thing/1"),
            Some("https://cdn.example.com/a.zip"),
        );
        assert_eq!(from_attribute(&both), Some(expected));
        let only_file = bytes(&["https://example.com/a.zip", ""]);
        assert_eq!(
            from_attribute(&only_file),
            Some(source(None, Some("https://example.com/a.zip")))
        );
        assert_eq!(from_attribute(b"not a list"), None);

        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a.zip");
        fs::write(&path, b"x").unwrap();
        assert_eq!(read(&path), None);
        attribute::write(&path, attribute::WHERE_FROM, &both).unwrap();
        assert_eq!(read(&path), from_attribute(&both));
    }
}
