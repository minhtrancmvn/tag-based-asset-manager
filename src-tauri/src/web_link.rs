//! Opens a web address the user confirmed in the preview window. The address comes from a previewed file, so only
//! plain `http` and `https` addresses pass: no other scheme reaches the operating system, and nothing here takes a path.

use tauri::Url;
use tauri_plugin_opener::OpenerExt;

const MAX_LENGTH: usize = 2048;
const REFUSED: &str = "Only plain http and https links can be opened.";

fn checked(address: &str) -> Result<Url, String> {
    if address.len() > MAX_LENGTH || address.chars().any(char::is_control) {
        return Err(REFUSED.into());
    }
    let url = Url::parse(address).map_err(|_| REFUSED.to_string())?;
    let plain = matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
        && url.password().is_none();
    plain.then_some(url).ok_or_else(|| REFUSED.into())
}

#[tauri::command]
pub async fn open_web_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = checked(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|error| format!("The link could not be opened: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_web_addresses_pass_normalized() {
        assert_eq!(
            checked("HTTPS://Example.com/a b?q=1#x").unwrap().as_str(),
            "https://example.com/a%20b?q=1#x"
        );
        assert!(checked("http://localhost:8080/").is_ok());
    }

    #[test]
    fn everything_else_is_refused() {
        let long = format!("https://example.com/{}", "a".repeat(MAX_LENGTH));
        for address in [
            "",
            "example.com",
            "/etc/passwd",
            "C:\\Windows\\notepad.exe",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "mailto:a@example.com",
            "ms-settings:privacy",
            "smb://server/share",
            "https://user@example.com/",
            "https://user:secret@example.com/",
            "https://example.com/\n--flag",
            long.as_str(),
        ] {
            assert!(checked(address).is_err(), "{address}");
        }
    }
}
