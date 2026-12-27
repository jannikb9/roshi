//! Links in what agents write.

use crate::board::Result;

/// Opens a link in the browser, or in the app that takes it.
#[tauri::command]
pub async fn open_link(url: String) -> Result<()> {
    if !is_web(&url) {
        return Err(format!("{url} isn't a link to a website or an email address"));
    }
    open::that_detached(url).map_err(|e| e.to_string())
}

/// An agent wrote the link, so it can't be one that opens a file or runs something here.
fn is_web(url: &str) -> bool {
    let scheme = url.split_once(':').map(|(scheme, _)| scheme.to_ascii_lowercase());
    matches!(scheme.as_deref(), Some("http" | "https" | "mailto"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_websites_and_email_addresses() {
        for url in ["https://example.com/a?b=c#d", "http://localhost:3000", "HTTPS://example.com", "mailto:a@example.com"] {
            assert!(is_web(url), "{url}");
        }
        for url in ["file:///Applications/Calculator.app", "/etc/hosts", "report.html", "-a Calculator", "javascript:alert(1)", "ssh://example.com", " https://example.com", ""] {
            assert!(!is_web(url), "{url}");
        }
    }
}
