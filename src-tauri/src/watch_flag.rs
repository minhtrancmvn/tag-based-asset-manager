// Shared by build.rs (which rejects invalid values) and the app, so both read
// `TAG_ASSET_MANAGER_MAC_WATCHER` the same way: trimmed and ignoring ASCII
// case, unset, empty or `on` mean on, `off` means off, anything else is
// invalid (`None`).
fn mac_watcher_setting(value: Option<&str>) -> Option<bool> {
    match value.map(str::trim) {
        None | Some("") => Some(true),
        Some(text) if text.eq_ignore_ascii_case("on") => Some(true),
        Some(text) if text.eq_ignore_ascii_case("off") => Some(false),
        Some(_) => None,
    }
}
