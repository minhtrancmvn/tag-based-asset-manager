//! STEP preview in a separate process the app can stop.
//!
//! The STEP tessellator has no way to stop from outside, and some files make it loop for good. So each STEP preview
//! starts the app's own executable with `HELPER_FLAG`: the file's bytes go in on stdin and the encoded mesh comes back
//! on stdout. The helper opens no files and touches no settings. The app stops it when the time limit passes or a
//! newer preview replaces it, and the helper also stops itself a little after that limit if the app went away.

use crate::model_mesh::{self, Limits, ModelError, ModelFormat};
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// First argument that makes the executable run as a STEP helper instead of the app.
pub const HELPER_FLAG: &str = "--tam-step-mesh";
/// Longest one STEP preview may take.
pub const TIMEOUT: Duration = Duration::from_secs(30);
/// Longest one STEP card picture may take: nobody asked for that file by itself.
pub const THUMBNAIL_TIMEOUT: Duration = Duration::from_secs(15);
/// The helper ends itself this long after `TIMEOUT`, so a helper whose app is gone never keeps running.
const SELF_LIMIT: Duration = Duration::from_secs(45);
const POLL: Duration = Duration::from_millis(25);

const EXIT_DAMAGED: i32 = 10;
const EXIT_TOO_MANY_TRIANGLES: i32 = 11;
const EXIT_TOO_MANY_VERTICES: i32 = 12;
const EXIT_EMPTY: i32 = 13;
const EXIT_FILE_TOO_LARGE: i32 = 14;
const EXIT_UNSUPPORTED: i32 = 15;
const EXIT_TIMED_OUT: i32 = 16;

/// Most bytes a valid helper reply can have under the default limits.
fn max_reply_bytes(limits: &Limits) -> u64 {
    20 + (limits.max_vertices as u64 + limits.max_triangles as u64) * 12
}

fn exit_code(error: &ModelError) -> i32 {
    match error {
        ModelError::TooManyTriangles => EXIT_TOO_MANY_TRIANGLES,
        ModelError::TooManyVertices => EXIT_TOO_MANY_VERTICES,
        ModelError::Empty => EXIT_EMPTY,
        ModelError::FileTooLarge | ModelError::UnpackedTooLarge => EXIT_FILE_TOO_LARGE,
        ModelError::Unsupported(_) => EXIT_UNSUPPORTED,
        ModelError::TimedOut => EXIT_TIMED_OUT,
        ModelError::Damaged | ModelError::Cancelled => EXIT_DAMAGED,
    }
}

fn error_for(code: Option<i32>) -> ModelError {
    match code {
        Some(EXIT_TOO_MANY_TRIANGLES) => ModelError::TooManyTriangles,
        Some(EXIT_TOO_MANY_VERTICES) => ModelError::TooManyVertices,
        Some(EXIT_EMPTY) => ModelError::Empty,
        Some(EXIT_FILE_TOO_LARGE) => ModelError::FileTooLarge,
        Some(EXIT_UNSUPPORTED) => ModelError::Unsupported("STEP features"),
        Some(EXIT_TIMED_OUT) => ModelError::TimedOut,
        // A panic, a crash or a signal: the file couldn't be read.
        _ => ModelError::Damaged,
    }
}

/// What the helper does with one input: the reply bytes and the exit code. Separate from `helper_main` for tests.
pub fn helper_reply(source: &[u8]) -> (i32, Vec<u8>) {
    match model_mesh::parse(
        ModelFormat::Step,
        std::io::Cursor::new(source),
        &Limits::default(),
        &|| false,
    ) {
        Ok(mesh) => (0, model_mesh::encode(&mesh)),
        Err(error) => (exit_code(&error), Vec::new()),
    }
}

/// Entry point of the helper process: STEP bytes on stdin, the encoded mesh on stdout, a reason in the exit code.
pub fn helper_main() -> i32 {
    std::thread::spawn(|| {
        std::thread::sleep(SELF_LIMIT);
        std::process::exit(EXIT_TIMED_OUT);
    });
    let mut source = Vec::new();
    if std::io::stdin()
        .lock()
        .take(model_mesh::MAX_FILE_BYTES + 1)
        .read_to_end(&mut source)
        .is_err()
    {
        return EXIT_DAMAGED;
    }
    if source.len() as u64 > model_mesh::MAX_FILE_BYTES {
        return EXIT_FILE_TOO_LARGE;
    }
    let (code, reply) = helper_reply(&source);
    let mut stdout = std::io::stdout().lock();
    if stdout
        .write_all(&reply)
        .and_then(|_| stdout.flush())
        .is_err()
    {
        return EXIT_DAMAGED;
    }
    code
}

/// How to start the helper: normally this executable with `HELPER_FLAG`; tests use a script.
pub struct HelperCommand {
    pub program: PathBuf,
    pub args: Vec<OsString>,
}

impl HelperCommand {
    pub fn this_executable() -> Result<Self, ModelError> {
        Ok(Self {
            program: std::env::current_exe().map_err(|_| ModelError::Damaged)?,
            args: vec![HELPER_FLAG.into()],
        })
    }
}

/// Meshes `source` in a helper process and returns its checked reply. Stops the helper when `cancelled` turns true
/// (as `Cancelled`) or after `timeout` (as `TimedOut`).
pub fn mesh_in_helper(
    command: &HelperCommand,
    source: &[u8],
    timeout: Duration,
    limits: &Limits,
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<u8>, ModelError> {
    let mut process = Command::new(&command.program);
    process
        .args(&command.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        process.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = process.spawn().map_err(|_| ModelError::Damaged)?;
    let mut stdin = child.stdin.take().ok_or(ModelError::Damaged)?;
    let mut stdout = child.stdout.take().ok_or(ModelError::Damaged)?;
    let reply_cap = max_reply_bytes(limits);
    let overflow = AtomicBool::new(false);
    std::thread::scope(|scope| {
        // Feeding and reading run beside the wait, so neither pipe can fill up and stall the helper.
        scope.spawn(move || {
            // The helper may stop reading early (a refused file); the broken pipe is expected then.
            let _ = stdin.write_all(source);
        });
        let reader = scope.spawn(|| {
            let mut reply = Vec::new();
            let read = (&mut stdout).take(reply_cap + 1).read_to_end(&mut reply);
            if read.is_err() || reply.len() as u64 > reply_cap {
                overflow.store(true, Ordering::SeqCst);
            }
            reply
        });
        let started = Instant::now();
        let outcome = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Ok(None) => {}
                Err(_) => break Err(ModelError::Damaged),
            }
            if cancelled() {
                break Err(ModelError::Cancelled);
            }
            if started.elapsed() > timeout {
                break Err(ModelError::TimedOut);
            }
            if overflow.load(Ordering::SeqCst) {
                break Err(ModelError::Damaged);
            }
            std::thread::sleep(POLL);
        };
        if outcome.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        // Killing the helper closes its end of both pipes, so the reader thread finishes.
        let reply = reader.join().map_err(|_| ModelError::Damaged)?;
        let status = outcome?;
        if !status.success() {
            return Err(error_for(status.code()));
        }
        if overflow.load(Ordering::SeqCst) || !model_mesh::check_encoded(&reply, limits) {
            return Err(ModelError::Damaged);
        }
        Ok(reply)
    })
}

#[cfg(test)]
#[path = "step_helper_tests.rs"]
mod tests;
