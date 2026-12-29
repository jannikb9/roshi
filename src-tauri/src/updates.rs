//! Updates from GitHub releases. scripts/release.sh attaches a signed `Roshi.app.tar.gz` and a
//! `latest.json` to each release. The app reads the latest release's `latest.json`, offers the update
//! with the changelog it carries, then downloads, installs and restarts.
//!
//! Downloading and installing are two commands, so that the interface has to ask for the restart: a
//! download whose window was reloaded meanwhile ends without one.

use crate::board::Result;
use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// How long GitHub may send nothing. A slow download may take as long as it needs.
const STALLED: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct Updates {
    /// What the last check found.
    found: Mutex<Option<Update>>,
    /// What was downloaded, until it's installed. Taking it out is what keeps it from being installed twice.
    downloaded: Mutex<Option<(Update, Vec<u8>)>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    version: String,
    current_version: String,
    /// CHANGELOG.md as of the new version: `## <version> — <date>` sections, the newest first.
    changelog: String,
}

#[derive(Serialize, Clone)]
pub struct DownloadProgress {
    downloaded: usize,
    /// `None` if the server doesn't say.
    total: Option<u64>,
}

/// The newer version on GitHub, if there is one.
#[tauri::command]
pub async fn check_update(app: AppHandle, updates: State<'_, Updates>) -> Result<Option<AvailableUpdate>> {
    let updater = app
        .updater_builder()
        // For the download too, which takes this over from the check.
        .configure_client(|client| client.connect_timeout(STALLED).read_timeout(STALLED))
        .build()
        .map_err(describe)?;
    let update = updater.check().await.map_err(describe)?;
    let available = update.as_ref().map(|u| AvailableUpdate {
        version: u.version.clone(),
        current_version: u.current_version.clone(),
        changelog: u.body.clone().unwrap_or_default(),
    });
    *updates.found.lock().unwrap() = update;
    Ok(available)
}

/// Downloads the update the last check found, and checks its signature.
#[tauri::command]
pub async fn download_update(updates: State<'_, Updates>, on_progress: Channel<DownloadProgress>) -> Result<()> {
    // A copy, so that it can be tried again.
    let update = updates.found.lock().unwrap().clone().ok_or("There's no update to download. Check for updates again.")?;
    let mut downloaded = 0;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk;
                let _ = on_progress.send(DownloadProgress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(describe)?;
    *updates.downloaded.lock().unwrap() = Some((update, bytes));
    Ok(())
}

/// Puts what was downloaded in place of this app, and restarts into it.
#[tauri::command]
pub async fn install_update(app: AppHandle, updates: State<'_, Updates>) -> Result<()> {
    let (update, bytes) = updates.downloaded.lock().unwrap().take().ok_or("The update is being installed already, or wasn't downloaded.")?;
    update.install(bytes).map_err(describe)?;
    app.restart()
}

fn describe(e: Error) -> String {
    match e {
        Error::Reqwest(e) if e.is_timeout() => "GitHub stopped answering.".into(),
        Error::Reqwest(e) if e.is_connect() => "GitHub can't be reached.".into(),
        e => e.to_string(),
    }
}
