use super::*;
use std::sync::Barrier;
use tempfile::tempdir;

const ROOT: &str = "/library";

fn drawing(path: &str) -> Drawing {
    Drawing {
        asset_id: format!("path:{path}"),
        size_bytes: 10,
        modified_at: "2026-12-27T00:00:00.000Z".into(),
    }
}

/// The parts of a PNG or JPEG the cache looks at, `extra` bytes longer.
pub(crate) fn png(width: u32, height: u32, extra: usize) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    bytes.extend(width.to_be_bytes());
    bytes.extend(height.to_be_bytes());
    bytes.extend(vec![0; extra]);
    bytes.extend(b"\0\0\0\0IEND\xaeB`\x82");
    bytes
}

fn jpeg(width: u16, height: u16) -> Vec<u8> {
    let mut bytes = vec![
        0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xff, 0xc0, 0, 9, 8,
    ];
    bytes.extend(height.to_be_bytes());
    bytes.extend(width.to_be_bytes());
    bytes.extend([1, 1, 0xff, 0xda, 9, 9, 0xff, 0xd9]);
    bytes
}

fn kept(cache: &ThumbnailCache) -> usize {
    cache.pictures().len()
}

#[test]
fn a_kept_picture_comes_back_as_it_was() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    assert!(cache.load("lib", ROOT, &drawing("a.png")).is_none());
    for (name, picture, start) in [
        ("a.png", png(400, 300, 5), "data:image/png;base64,"),
        ("b.jpg", jpeg(400, 300), "data:image/jpeg;base64,"),
    ] {
        assert!(cache.save("lib", ROOT, &drawing(name), &picture));
        // A new cache is a new start of the app.
        let url = ThumbnailCache::new(dir.path())
            .load("lib", ROOT, &drawing(name))
            .unwrap();
        assert!(url.starts_with(start), "{url}");
        assert_eq!(picture_bytes(&url).unwrap(), picture);
    }
}

#[test]
fn another_size_time_row_root_or_library_finds_nothing() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    let a = drawing("a.png");
    assert!(cache.save("lib", ROOT, &a, &png(400, 300, 0)));
    let mut size = a.clone();
    size.size_bytes = 11;
    let mut time = a.clone();
    time.modified_at = "2026-12-27T00:00:00.001Z".into();
    for other in [size, time, drawing("b.png")] {
        assert!(cache.load("lib", ROOT, &other).is_none(), "{other:?}");
    }
    assert!(cache.load("lib", "/moved", &a).is_none());
    assert!(cache.load("other", ROOT, &a).is_none());
    assert!(cache.load("lib", ROOT, &a).is_some());
}

#[test]
fn only_a_whole_jpeg_or_png_of_the_thumbnail_size_is_kept() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    let whole = png(400, 300, 100);
    for bad in [
        Vec::new(),
        b"<svg xmlns='http://www.w3.org/2000/svg'/>".to_vec(),
        png(400, 301, 0),
        jpeg(300, 400),
        whole[..60].to_vec(),
        vec![0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0xff, 0xd9],
        vec![0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9],
        png(400, 300, MAX_PICTURE),
    ] {
        assert!(!cache.save("lib", ROOT, &drawing("a.png"), &bad));
    }
    assert_eq!(kept(&cache), 0);
    for bad in [
        "",
        "data:image/svg+xml;base64,AAAA",
        "data:image/png;base64,?",
    ] {
        assert!(picture_bytes(bad).is_none());
    }
    let long = format!("data:image/png;base64,{}", "A".repeat(MAX_PICTURE * 2));
    assert!(picture_bytes(&long).is_none());
}

#[test]
fn a_damaged_picture_counts_as_none_and_is_deleted() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    let a = drawing("a.png");
    cache.save("lib", ROOT, &a, &png(400, 300, 100));
    let path = cache.pictures().remove(0).path;
    fs::write(&path, &png(400, 300, 100)[..50]).unwrap();
    assert!(cache.load("lib", ROOT, &a).is_none());
    assert!(!path.exists());
}

#[test]
fn only_pictures_that_fit_a_row_stay_and_an_older_scan_removes_nothing() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    let (a, b) = (drawing("a.png"), drawing("b.png"));
    for library in ["lib", "other"] {
        cache.save(library, ROOT, &a, &png(400, 300, 0));
        cache.save(library, ROOT, &b, &png(400, 300, 0));
    }
    cache.prune(2, "lib", ROOT, std::slice::from_ref(&a));
    assert!(cache.load("lib", ROOT, &a).is_some());
    assert!(cache.load("lib", ROOT, &b).is_none());
    assert!(cache.load("other", ROOT, &b).is_some());
    cache.prune(1, "lib", ROOT, &[]);
    assert!(cache.load("lib", ROOT, &a).is_some());
}

#[test]
fn a_removed_library_loses_its_pictures_and_a_late_save_is_refused() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    let a = drawing("a.png");
    cache.save("lib", ROOT, &a, &png(400, 300, 0));
    cache.save("other", ROOT, &a, &png(400, 300, 0));
    cache.remove("lib");
    assert!(!cache.folder_for("lib").exists());
    assert!(!cache.save("lib", ROOT, &a, &png(400, 300, 0)));
    assert!(cache.load("lib", ROOT, &a).is_none());
    assert!(cache.load("other", ROOT, &a).is_some());
}

#[test]
fn the_start_deletes_unknown_libraries_and_unfinished_files_only() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    let a = drawing("a.png");
    cache.save("lib", ROOT, &a, &png(400, 300, 0));
    cache.save("gone", ROOT, &a, &png(400, 300, 0));
    let unfinished = cache.folder_for("lib").join(".x.tmp");
    fs::write(&unfinished, b"x").unwrap();
    let beside = dir.path().join("something else");
    fs::write(&beside, b"x").unwrap();
    cache.sweep(&["lib".into()]);
    assert!(!cache.folder_for("gone").exists());
    assert!(!unfinished.exists());
    assert!(beside.exists());
    assert!(cache.load("lib", ROOT, &a).is_some());
}

#[test]
fn above_the_limit_the_longest_unseen_pictures_go() {
    let dir = tempdir().unwrap();
    let picture = png(400, 300, 1000);
    let mut cache = ThumbnailCache::new(dir.path());
    cache.limit = picture.len() as u64 * 4;
    cache.target = picture.len() as u64 * 3;
    let now = SystemTime::now();
    for (index, name) in ["a", "b", "c", "d"].into_iter().enumerate() {
        // Spread over two libraries: the limit is for all of them.
        let library = ["lib", "other"][index % 2];
        assert!(cache.save(library, ROOT, &drawing(name), &picture));
        let path = cache
            .folder_for(library)
            .join(drawing(name).file_name(ROOT));
        let days = Duration::from_secs((10 - index as u64) * 24 * 60 * 60);
        let file = fs::OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(now - days).unwrap();
    }
    assert_eq!(kept(&cache), 4);
    // Shown again, so the oldest one is now "b".
    assert!(cache.load("lib", ROOT, &drawing("a")).is_some());
    assert!(cache.save("lib", ROOT, &drawing("e"), &picture));
    assert_eq!(kept(&cache), 3);
    assert!(cache.load("lib", ROOT, &drawing("a")).is_some());
    assert!(cache.load("other", ROOT, &drawing("b")).is_none());
    assert!(cache.load("lib", ROOT, &drawing("c")).is_none());
    assert!(cache.load("other", ROOT, &drawing("d")).is_some());
    assert!(cache.load("lib", ROOT, &drawing("e")).is_some());
}

#[test]
fn two_saves_of_one_picture_at_once_leave_one_whole_file() {
    let dir = tempdir().unwrap();
    let cache = ThumbnailCache::new(dir.path());
    let start = Barrier::new(4);
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                start.wait();
                assert!(cache.save("lib", ROOT, &drawing("a"), &png(400, 300, 5000)));
            });
        }
    });
    assert_eq!(kept(&cache), 1);
    assert!(cache.load("lib", ROOT, &drawing("a")).is_some());
}
