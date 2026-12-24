//! Full paths as people see them. Windows resolves a folder to a form that starts with `\\?\`, and the app stores and
//! compares library folders in that form. Only text that is shown or copied goes through here.

use crate::backend::LibrarySummary;
use serde::{Serialize, Serializer};
use std::borrow::Cow;

/// `\\?\C:\x` as `C:\x` and `\\?\UNC\server\share` as `\\server\share`. Every other path stays as it is, because
/// forms such as `\\?\Volume{…}\` mean nothing without the prefix.
pub(crate) fn shown_path(path: &str) -> Cow<'_, str> {
    if let Some(share) = path.strip_prefix(r"\\?\UNC\") {
        return Cow::Owned(format!(r"\\{share}"));
    }
    match path.strip_prefix(r"\\?\") {
        Some(rest) if matches!(rest.as_bytes(), [letter, b':', b'\\', ..] if letter.is_ascii_alphabetic()) => {
            Cow::Borrowed(rest)
        }
        _ => Cow::Borrowed(path),
    }
}

/// For an error's `path` on its way to the interface.
pub(crate) fn serialize_shown<S: Serializer>(
    path: &Option<String>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    path.as_deref().map(shown_path).serialize(serializer)
}

/// For the libraries in `LibraryState`. The settings file keeps the stored form.
pub(crate) fn serialize_shown_roots<S: Serializer>(
    libraries: &[LibrarySummary],
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.collect_seq(libraries.iter().map(|library| LibrarySummary {
        root_path: shown_path(&library.root_path).into_owned(),
        ..library.clone()
    }))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::indexing_slicing)]
mod tests {
    use super::*;
    use crate::backend::{AppError, LibraryState};

    #[test]
    fn drive_and_server_paths_lose_the_prefix_and_others_stay() {
        for (stored, shown) in [
            (r"\\?\C:\Users\日本語\Models", r"C:\Users\日本語\Models"),
            (r"\\?\d:\", r"d:\"),
            (r"\\?\UNC\server\share\folder", r"\\server\share\folder"),
            (r"C:\Users", r"C:\Users"),
            (r"\\server\share", r"\\server\share"),
            (r"\\?\Volume{12ab}\Models", r"\\?\Volume{12ab}\Models"),
            (r"\\?\C:", r"\\?\C:"),
            (r"\\?\é:\x", r"\\?\é:\x"),
            (r"\\?\", r"\\?\"),
            ("/Users/me/Models", "/Users/me/Models"),
            ("", ""),
        ] {
            assert_eq!(shown_path(stored), shown, "{stored}");
        }
    }

    #[test]
    fn the_interface_gets_plain_paths_while_a_stored_library_keeps_its_own() {
        let library = LibrarySummary {
            id: "one".into(),
            name: "One".into(),
            root_path: r"\\?\C:\Models".into(),
            asset_count: 3,
            last_scan_at: None,
        };
        let stored = serde_json::to_value(&library).unwrap();
        assert_eq!(stored["rootPath"], r"\\?\C:\Models");
        let state = LibraryState {
            libraries: vec![library],
            active_library_id: None,
            saved_searches: Vec::new(),
            pinned_categories: Vec::new(),
            theme: Default::default(),
            usage: Default::default(),
        };
        let mut expected = stored;
        expected["rootPath"] = r"C:\Models".into();
        assert_eq!(
            serde_json::to_value(&state).unwrap()["libraries"],
            serde_json::json!([expected])
        );

        let mut error = AppError {
            message: "Gone".into(),
            path: Some(r"\\?\C:\Models\fox.stl".into()),
            details: None,
        };
        assert_eq!(
            serde_json::to_value(&error).unwrap()["path"],
            r"C:\Models\fox.stl"
        );
        error.path = None;
        assert!(serde_json::to_value(&error).unwrap()["path"].is_null());
    }
}
