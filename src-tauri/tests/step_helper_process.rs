//! Starts the real app executable as a STEP helper, the way a STEP preview does, and checks it meshes the file and
//! exits without starting the app.

use monstertruck_io::step::save::{CompleteStepDisplay, StepModel};
use monstertruck_modeling::*;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn box_step() -> String {
    let vertex = builder::vertex(Point3::new(0.0, 0.0, 0.0));
    let edge = builder::extrude(&vertex, Vector3::new(12.0, 0.0, 0.0));
    let face = builder::extrude(&edge, Vector3::new(0.0, 8.0, 0.0));
    let solid: Solid = builder::extrude(&face, Vector3::new(0.0, 0.0, 4.0));
    CompleteStepDisplay::new(StepModel::from(&solid.compress()), Default::default()).to_string()
}

fn run_helper(input: &[u8]) -> (Option<i32>, Vec<u8>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_tag-based-asset-manager"))
        .arg("--tam-step-mesh")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(input).unwrap();
    let started = Instant::now();
    let mut reply = Vec::new();
    child
        .stdout
        .take()
        .unwrap()
        .read_to_end(&mut reply)
        .unwrap();
    let status = child.wait().unwrap();
    assert!(
        started.elapsed() < Duration::from_secs(20),
        "helper took {:?}",
        started.elapsed()
    );
    (status.code(), reply)
}

#[test]
fn the_app_executable_meshes_step_as_a_helper() {
    let (code, reply) = run_helper(box_step().as_bytes());
    assert_eq!(code, Some(0));
    assert_eq!(&reply[..4], b"TAMM");
    let word = |at: usize| u32::from_le_bytes(reply[at..at + 4].try_into().unwrap());
    // A box: 12 triangles, in millimetres.
    assert_eq!(word(12), 12);
    assert_eq!(word(16), 1);
    assert_eq!(reply.len(), 20 + word(8) as usize * 12 + 12 * 12);
}

#[test]
fn the_helper_reports_a_damaged_file_by_exit_code() {
    let (code, reply) = run_helper(b"not a step file");
    assert_eq!(code, Some(10));
    assert!(reply.is_empty());
}
