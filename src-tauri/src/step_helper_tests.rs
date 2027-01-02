use super::*;
#[cfg(unix)]
use crate::model_mesh::Mesh;

#[cfg(unix)]
fn triangle_reply() -> Vec<u8> {
    model_mesh::encode(&Mesh {
        positions: vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
        indices: vec![0, 1, 2],
        millimetres: true,
        colors: Vec::new(),
    })
}

/// A shell script as the helper. Scripts end in `exec` so the process the app stops is the one holding the pipes,
/// as the real helper (a single process) does.
#[cfg(unix)]
fn script(body: &str) -> HelperCommand {
    HelperCommand {
        program: "/bin/sh".into(),
        args: vec!["-c".into(), body.into()],
    }
}

#[cfg(unix)]
fn never() -> bool {
    false
}

#[cfg(unix)]
#[test]
fn passes_a_checked_reply_through() {
    // `cat` echoes the input: here the input is already a valid reply.
    let reply = triangle_reply();
    let out = mesh_in_helper(&script("cat"), &reply, TIMEOUT, &Limits::default(), &never).unwrap();
    assert_eq!(out, reply);
}

#[cfg(unix)]
#[test]
fn maps_exit_codes_to_reasons_and_a_crash_to_damaged() {
    let run =
        |body: &str| mesh_in_helper(&script(body), b"step", TIMEOUT, &Limits::default(), &never);
    assert_eq!(
        run("cat >/dev/null; exit 11"),
        Err(ModelError::TooManyTriangles)
    );
    assert_eq!(run("cat >/dev/null; exit 13"), Err(ModelError::Empty));
    assert_eq!(
        run("cat >/dev/null; exit 15"),
        Err(ModelError::Unsupported("STEP features"))
    );
    assert_eq!(run("cat >/dev/null; exit 101"), Err(ModelError::Damaged));
    assert_eq!(run("cat >/dev/null; kill -9 $$"), Err(ModelError::Damaged));
}

#[cfg(unix)]
#[test]
fn refuses_a_reply_that_is_not_a_valid_mesh() {
    let run =
        |body: &str| mesh_in_helper(&script(body), b"step", TIMEOUT, &Limits::default(), &never);
    assert_eq!(
        run("cat >/dev/null; printf 'TAMMgarbage'"),
        Err(ModelError::Damaged)
    );
    let mut bad_index = triangle_reply();
    let last = bad_index.len() - 4;
    bad_index[last..].copy_from_slice(&7u32.to_le_bytes());
    let out = mesh_in_helper(
        &script("cat"),
        &bad_index,
        TIMEOUT,
        &Limits::default(),
        &never,
    );
    assert_eq!(out, Err(ModelError::Damaged));
}

#[cfg(unix)]
#[test]
fn stops_a_helper_that_runs_past_the_time_limit() {
    let started = Instant::now();
    let out = mesh_in_helper(
        &script("cat >/dev/null; exec sleep 30"),
        b"step",
        Duration::from_millis(300),
        &Limits::default(),
        &never,
    );
    assert_eq!(out, Err(ModelError::TimedOut));
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "took {:?}",
        started.elapsed()
    );
}

#[cfg(unix)]
#[test]
fn stops_a_helper_when_a_newer_preview_replaces_it() {
    let started = Instant::now();
    let replaced = || started.elapsed() > Duration::from_millis(200);
    let out = mesh_in_helper(
        &script("cat >/dev/null; exec sleep 30"),
        b"step",
        TIMEOUT,
        &Limits::default(),
        &replaced,
    );
    assert_eq!(out, Err(ModelError::Cancelled));
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[cfg(unix)]
#[test]
fn stops_a_helper_whose_reply_is_too_long_and_one_that_never_reads() {
    let small = Limits {
        max_vertices: 3,
        max_triangles: 1,
        ..Limits::default()
    };
    let started = Instant::now();
    let flood = mesh_in_helper(
        &script("cat >/dev/null; exec yes"),
        b"step",
        TIMEOUT,
        &small,
        &never,
    );
    assert_eq!(flood, Err(ModelError::Damaged));
    assert!(started.elapsed() < Duration::from_secs(5));
    // A helper that ignores its input while a large file is fed must not stall the app past the limit.
    let big = vec![b'x'; 8 * 1024 * 1024];
    let started = Instant::now();
    let stuck = mesh_in_helper(
        &script("exec sleep 30"),
        &big,
        Duration::from_millis(300),
        &Limits::default(),
        &never,
    );
    assert_eq!(stuck, Err(ModelError::TimedOut));
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[test]
fn the_helper_meshes_step_and_names_what_went_wrong() {
    let (code, reply) = helper_reply(b"not a step file");
    assert_eq!((code, reply.len()), (EXIT_DAMAGED, 0));
    let empty = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('','',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
    assert_eq!(helper_reply(empty.as_bytes()).0, EXIT_EMPTY);
}

#[test]
fn exit_codes_round_trip() {
    for error in [
        ModelError::TooManyTriangles,
        ModelError::TooManyVertices,
        ModelError::Empty,
        ModelError::FileTooLarge,
        ModelError::TimedOut,
        ModelError::Damaged,
    ] {
        assert_eq!(error_for(Some(exit_code(&error))), error);
    }
    assert_eq!(error_for(None), ModelError::Damaged);
}
