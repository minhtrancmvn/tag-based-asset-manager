/**
 * Whether files can be dragged between the app and other programs. Off on Windows, where it was never tried with a real
 * drag. Native refuses there too: `SYSTEM_DRAGS` in `src-tauri/src/drag_out.rs`. Turn on both together.
 */
export const systemDrags = () => !/\bWindows\b/.test(navigator.userAgent);
