//! The macOS part of dragging out: one dragging session with a file address for each item.

use super::*;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{NSObject, NSObjectProtocol, ProtocolObject},
    AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource,
    NSEvent, NSEventModifierFlags, NSEventType, NSWindow, NSWorkspace,
};
use objc2_foundation::{NSArray, NSPoint, NSRect, NSSize, NSString, NSURL};
use std::sync::mpsc;

const ICON: f64 = 48.0;
/// The system draws only the first few pictures of a drag; reading an icon for each of a thousand files takes long.
const OWN_ICONS: usize = 10;

type Ended = mpsc::Sender<Result<bool, String>>;

struct Session {
    ended: Ended,
    window: Retained<NSWindow>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "TamDragSource"]
    #[ivars = Session]
    struct Source;

    unsafe impl NSObjectProtocol for Source {}

    unsafe impl NSDraggingSource for Source {
        /// Copy only: a move would take the file from the library and leave its tags behind.
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn operations(&self, _: &NSDraggingSession, _: NSDraggingContext) -> NSDragOperation {
            NSDragOperation::Copy
        }

        /// Command would otherwise ask for a move, which isn't allowed, and so refuse the drop.
        #[unsafe(method(ignoreModifierKeysForDraggingSession:))]
        fn ignore_modifier_keys(&self, _: &NSDraggingSession) -> bool {
            true
        }

        #[unsafe(method(draggingSession:endedAtPoint:operation:))]
        fn ended(&self, _: &NSDraggingSession, _: NSPoint, operation: NSDragOperation) {
            let Session { ended, window } = self.ivars();
            release_button(window);
            let _ = ended.send(Ok(operation != NSDragOperation::None));
        }
    }
);

impl Source {
    fn new(session: Session, main: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(main).set_ivars(session);
        unsafe { msg_send![super(this), init] }
    }
}

/// Waits for the end of the drag, so never call it on the main thread.
pub(super) fn drag(window: &tauri::WebviewWindow, paths: Vec<PathBuf>) -> Result<bool, String> {
    let (ended, wait) = mpsc::channel();
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            if let Err(error) = begin(&target, &paths, ended.clone()) {
                let _ = ended.send(Err(error));
            }
        })
        .map_err(|error| error.to_string())?;
    // Without a sender there is no session any more, so nothing was dropped.
    wait.recv().unwrap_or(Ok(false))
}

fn begin(window: &tauri::WebviewWindow, paths: &[PathBuf], ended: Ended) -> Result<(), String> {
    let main = MainThreadMarker::new().ok_or("Not on the main thread")?;
    // The button may be up by now, and a session begun then would hang on the pointer.
    if NSEvent::pressedMouseButtons() & 1 == 0 {
        let _ = ended.send(Ok(false));
        return Ok(());
    }
    let handle = window.ns_window().map_err(|error| error.to_string())?;
    // SAFETY: Tauri returns its live NSWindow, and this is the main thread.
    let window =
        unsafe { Retained::retain(handle.cast::<NSWindow>()) }.ok_or("The window is gone")?;
    let view = window.contentView().ok_or("The window is empty")?;
    let at = window.mouseLocationOutsideOfEventStream();
    let frame = NSRect::new(
        NSPoint::new(at.x - ICON / 2.0, at.y - ICON / 2.0),
        NSSize::new(ICON, ICON),
    );
    let workspace = NSWorkspace::sharedWorkspace();
    let mut icon = None;
    let items: Vec<Retained<NSDraggingItem>> = paths
        .iter()
        .enumerate()
        .map(|(index, path)| {
            let name = NSString::from_str(&path.to_string_lossy());
            if index < OWN_ICONS {
                icon = Some(workspace.iconForFile(&name));
            }
            let url = NSURL::fileURLWithPath_isDirectory(&name, path.is_dir());
            let item = NSDraggingItem::initWithPasteboardWriter(
                NSDraggingItem::alloc(),
                &ProtocolObject::from_retained(url),
            );
            // SAFETY: the contents are an NSImage, one of the kinds AppKit takes.
            unsafe {
                item.setDraggingFrame_contents(frame, icon.as_deref().map(|icon| icon.as_ref()))
            };
            item
        })
        .collect();
    let event = mouse_event(&window, NSEventType::LeftMouseDragged, at).ok_or("No drag event")?;
    let source = Source::new(Session { ended, window }, main);
    view.beginDraggingSessionWithItems_event_source(
        &NSArray::from_retained_slice(&items),
        &event,
        ProtocolObject::from_ref(&*source),
    );
    Ok(())
}

/// An event of our own: AppKit needs only the kind, the place and the window.
fn mouse_event(window: &NSWindow, kind: NSEventType, at: NSPoint) -> Option<Retained<NSEvent>> {
    NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
        kind,
        at,
        NSEventModifierFlags::empty(),
        0.0,
        window.windowNumber(),
        None,
        0,
        1,
        1.0,
    )
}

/// The system keeps the release of the button to itself. Without it the web view believes that the button is still
/// down: the next press would mark text, and start no drag.
fn release_button(window: &NSWindow) {
    let at = window.mouseLocationOutsideOfEventStream();
    if let (Some(event), Some(view)) = (
        mouse_event(window, NSEventType::LeftMouseUp, at),
        window.firstResponder(),
    ) {
        view.mouseUp(&event);
    }
}
