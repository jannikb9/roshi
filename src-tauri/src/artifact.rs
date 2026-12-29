//! Serves the files that runs made to the frame that shows them, at
//! `artifact://localhost/<workspace>/<run>/<name>`.
//! The files of one run are next to each other, so the pages of a small website can link to each other.
//!
//! An agent wrote them, so they're not trusted: they can run their own scripts, but as a page of no
//! origin, which reaches neither the app around it nor its commands.

use crate::board::{Result, Store};
use percent_encoding::percent_decode_str;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Runtime, UriSchemeContext, UriSchemeResponder};

/// Must be allowed as `frame-src` in tauri.conf.json.
pub const SCHEME: &str = "artifact";

pub fn serve<R: Runtime>(_: UriSchemeContext<'_, R>, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
    tauri::async_runtime::spawn_blocking(move || responder.respond(respond(request.uri().path(), Store::open)));
}

fn respond(path: &str, open: impl FnOnce(i64) -> Result<Store>) -> Response<Vec<u8>> {
    let (status, body) = match find(path, open) {
        Ok(Some(html)) => (StatusCode::OK, html),
        Ok(None) => (StatusCode::NOT_FOUND, "This run has no such file.".into()),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, "This file couldn't be read.".into()),
    };
    let mut response = Response::new(body.into_bytes());
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, header::HeaderValue::from_static("text/html; charset=utf-8"));
    // An agent can update it under the same name.
    headers.insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    // As the frame's `sandbox` says too, for wherever else it might be opened.
    headers.insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static("sandbox allow-scripts"));
    response
}

fn find(path: &str, open: impl FnOnce(i64) -> Result<Store>) -> Result<Option<String>> {
    let mut parts = path.trim_start_matches('/').splitn(3, '/');
    let (Some(workspace), Some(run), Some(name)) = (parts.next(), parts.next(), parts.next()) else { return Ok(None) };
    let (Ok(workspace), Ok(run), Ok(name)) = (workspace.parse(), run.parse(), percent_decode_str(name).decode_utf8()) else { return Ok(None) };
    open(workspace)?.artifact(run, &name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::Artifact;

    #[test]
    fn serves_a_runs_files_without_an_origin() {
        let dir = std::env::temp_dir().join(format!("roshi-artifact-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let db = dir.join("roshi.db");
        let store = Store::open_at(&db).unwrap();
        let space = store.save_space(None, "A", "", "gray").unwrap().id;
        let task = store.save_task(None, space, None, "Count", "", "").unwrap().id;
        let run = store.start_run(task, "claude-opus-5-5").unwrap().id;
        store.complete_run(run, "Done", &[Artifact { name: "Für dich.html".into(), content: "<h1>Hi</h1>".into() }], &[], None).unwrap();

        let get = |path: &str| respond(path, |workspace| if workspace == 2 { Store::open_at(&db) } else { Err("Another one".into()) });
        let found = get(&format!("/2/{run}/F%C3%BCr%20dich.html"));
        assert_eq!((found.status(), found.body().as_slice()), (StatusCode::OK, "<h1>Hi</h1>".as_bytes()));
        assert_eq!(found.headers()[header::CONTENT_SECURITY_POLICY], "sandbox allow-scripts");
        for path in ["/", "/2/x/y.html", "/2/999/index.html", &format!("/2/{run}/index.html"), &format!("/2/{run}"), &format!("/{run}")] {
            assert_eq!(get(path).status(), StatusCode::NOT_FOUND, "{path}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
