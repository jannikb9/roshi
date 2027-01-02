//! Turns action items into tickets in Linear. Roshi gets in with a login in the browser, or with a
//! personal API key, and keeps either in the system's keychain. Each workspace has its own, or none, and
//! its own team that tickets go to.

use crate::board::{data_dir, now_ms, priority, with_store, ActionItem, Label, Result, Store, Ticket};
use crate::workspace::file_name;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const ENDPOINT: &str = "https://api.linear.app/graphql";
const WEB: &str = "https://linear.app/";

/// Roshi's application in Linear. It isn't a secret: with PKCE, each login makes up its own.
const CLIENT_ID: &str = "687e484fa660f98cba2d17d34f289e03";
/// Where Linear sends the browser back to, as the application in Linear lists it.
const PORT: u16 = 47615;
/// Enough to list teams and labels, and create tickets with them.
const SCOPES: &str = "read,issues:create";
const LOGIN_GONE: &str = "Linear no longer accepts Roshi's login. Connect Linear again.";
/// The credential is there, but macOS wants a password before Roshi may use it.
const LOCKED: &str = "macOS needs your OK before Roshi can use Linear";
const CANCELLED: &str = "Connecting Linear was cancelled";

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Team {
    pub id: String,
    pub name: String,
}

/// A label that tickets of a team can have: one of its own, or one of the whole workspace.
#[derive(Debug, PartialEq, Serialize)]
pub struct TeamLabel {
    #[serde(flatten)]
    label: Label,
    group: Option<LabelGroup>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct LabelGroup {
    id: String,
    name: String,
    /// Whether a ticket can have only one of its labels.
    single: bool,
}

/// The setting with the id of the team that tickets go to.
const TEAM: &str = "linear_team";
/// The setting with the status that new tickets get. Without one, Linear decides.
const STATUS: &str = "linear_status";
/// The setting with the priority that new tickets get. Without one, it's their action item's.
const PRIORITY: &str = "linear_priority";

/// A status that a team's tickets can have, such as Backlog.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Status {
    id: String,
    name: String,
}

/// The status that was picked. It's only for this team, as each has its own.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Picked {
    team: String,
    status: Status,
}

/// While developing, `ROSHI_LINEAR_URL` stands in for Linear, to try this without making tickets.
fn stand_in() -> Option<String> {
    if cfg!(debug_assertions) {
        std::env::var("ROSHI_LINEAR_URL").ok()
    } else {
        None
    }
}

fn endpoint() -> String {
    stand_in().unwrap_or_else(|| ENDPOINT.into())
}

/// Logins start on Linear's site, and their tokens come from its API.
fn oauth(path: &str) -> String {
    match stand_in() {
        Some(url) => format!("{}/oauth/{path}", url.trim_end_matches("/graphql")),
        None if path == "authorize" => format!("{WEB}oauth/authorize"),
        None => format!("https://api.linear.app/oauth/{path}"),
    }
}

/// The data the key goes with is part of its name, so that trying the app elsewhere doesn't touch the real one.
/// So is the workspace, by its file: the first one's has the name from when all of them shared it.
fn key_entry(workspace: i64) -> Result<keyring::Entry> {
    keyring::Entry::new("Roshi: Linear API key", &data_dir().join(file_name(workspace)).to_string_lossy()).map_err(keychain)
}

fn keychain(e: keyring::Error) -> String {
    format!("The keychain: {e}")
}

/// What's in Linear for Roshi, and how it gets in: `"login"` or `"key"`.
#[derive(Debug, Serialize)]
pub struct Connection {
    workspace: String,
    teams: Vec<Team>,
    /// The id of the one that tickets go to, unless that's still to be picked.
    team: Option<String>,
    /// What its tickets can have.
    labels: Vec<TeamLabel>,
    /// What they can start in, in Linear's order.
    statuses: Vec<Status>,
    /// What they do start in, as it was called when it was picked, unless Linear decides.
    status: Option<Status>,
    /// What they get instead of their action item's.
    priority: Option<i64>,
    via: &'static str,
}

/// What the app gets to know about Linear, unless it isn't connected.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Access {
    Open(Connection),
    /// It's connected, but macOS has to ask before Roshi may use the keychain.
    Locked { locked: bool },
}

/// A login in the browser: its access lasts a day, and the refresh token gets the next one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Login {
    access: String,
    refresh: String,
    /// When the access token runs out, in ms.
    expires: i64,
}

/// What a workspace gets into Linear with: one or the other, never both, in one keychain entry.
/// An API key is kept as it is, a login as JSON.
#[derive(Debug, Clone, PartialEq)]
enum Credential {
    Key(String),
    Login(Login),
}

impl Credential {
    /// Whether it's a login whose access is about to run out.
    fn expiring(&self) -> bool {
        matches!(self, Credential::Login(login) if login.expires - now_ms() < 60_000)
    }
}

/// Each workspace's credential once it's known, so that the keychain isn't read each time. Whoever uses the
/// keychain holds on to this, as whether macOS may ask goes for the whole app.
static KEPT: LazyLock<Mutex<HashMap<i64, Credential>>> = LazyLock::new(Mutex::default);

/// Until the result is dropped, the keychain fails where macOS would otherwise ask for a password.
#[cfg(target_os = "macos")]
fn without_asking() -> Result<impl Drop> {
    security_framework::os::macos::keychain::SecKeychain::disable_user_interaction().map_err(|e| format!("The keychain: {e}"))
}

/// Whether macOS has to ask first, or did and got a no. It asks again after each update of an app
/// that isn't signed with a certificate.
#[cfg(target_os = "macos")]
fn needs_asking(e: &keyring::Error) -> bool {
    const AUTH_FAILED: i32 = -25293;
    const INTERACTION_NOT_ALLOWED: i32 = -25308;
    const USER_CANCELED: i32 = -128;
    let keyring::Error::PlatformFailure(e) = e else { return false };
    e.downcast_ref::<security_framework::base::Error>().is_some_and(|e| [AUTH_FAILED, INTERACTION_NOT_ALLOWED, USER_CANCELED].contains(&e.code()))
}

#[cfg(not(target_os = "macos"))]
fn without_asking() -> Result<()> {
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn needs_asking(_: &keyring::Error) -> bool {
    false
}

/// Reads the keychain. macOS may only ask for a password with `ask`, which is for when Roshi has
/// said that this will come. Without it, or when the answer is no, this fails with `LOCKED`.
fn read(workspace: i64, ask: bool) -> Result<Option<Credential>> {
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    let _quiet = if ask { None } else { Some(without_asking()?) };
    let credential = match key_entry(workspace)?.get_password() {
        Ok(text) => Some(match serde_json::from_str(&text) {
            Ok(login) => Credential::Login(login),
            Err(_) => Credential::Key(text),
        }),
        Err(keyring::Error::NoEntry) => None,
        Err(e) if needs_asking(&e) => return Err(LOCKED.into()),
        Err(e) => return Err(keychain(e)),
    };
    match &credential {
        Some(credential) => kept.insert(workspace, credential.clone()),
        None => kept.remove(&workspace),
    };
    Ok(credential)
}

/// One that's about to run out is read again, as the keychain has to be open to keep the next one.
fn saved(workspace: i64, ask: bool) -> Result<Option<Credential>> {
    let kept = KEPT.lock().unwrap_or_else(|e| e.into_inner()).get(&workspace).cloned();
    match kept {
        Some(credential) if !credential.expiring() => Ok(Some(credential)),
        _ => read(workspace, ask),
    }
}

fn keep(workspace: i64, credential: Credential) -> Result<()> {
    let text = match &credential {
        Credential::Key(key) => key.clone(),
        Credential::Login(login) => serde_json::to_string(login).map_err(|e| e.to_string())?,
    };
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    key_entry(workspace)?.set_password(&text).map_err(keychain)?;
    kept.insert(workspace, credential);
    Ok(())
}

/// One refresh at a time, so that the next one finds the token the last one got.
static REFRESHING: Mutex<()> = Mutex::new(());

/// What goes in the Authorization header, and whether it's a login, with a login's access renewed
/// when it's about to run out.
fn authorization(workspace: i64, ask: bool) -> Result<Option<(String, &'static str)>> {
    let _one_at_a_time = REFRESHING.lock().unwrap_or_else(|e| e.into_inner());
    let Some(credential) = saved(workspace, ask)? else { return Ok(None) };
    let expiring = credential.expiring();
    match credential {
        Credential::Key(key) => Ok(Some((key, "key"))),
        Credential::Login(mut login) => {
            if expiring {
                login = refresh(&oauth("token"), &login)?;
                keep(workspace, Credential::Login(login.clone()))?;
            }
            Ok(Some((format!("Bearer {}", login.access), "login")))
        }
    }
}

/// Ends a kept login in Linear too, as far as Linear can be reached, before something else takes its place.
fn end_login(workspace: i64) {
    if let Ok(Some(Credential::Login(login))) = saved(workspace, false) {
        for (token, hint) in [(&login.refresh, "refresh_token"), (&login.access, "access_token")] {
            let _ = agent().post(oauth("revoke")).send_form([("token", token.as_str()), ("token_type_hint", hint)]);
        }
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::new_with_config(
        // What's wrong is in the body, whatever the status.
        ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).http_status_as_error(false).build(),
    )
}

fn call<T: DeserializeOwned>(endpoint: &str, key: &str, query: &str, variables: Value) -> Result<T> {
    let mut response = agent()
        .post(endpoint)
        .header("Authorization", key)
        .send_json(json!({ "query": query, "variables": variables }))
        .map_err(|e| format!("Linear can't be reached: {e}"))?;
    let status = response.status();
    let mut body: Value = response.body_mut().read_json().map_err(|_| format!("Linear answered with {status}"))?;
    if let Some(error) = body["errors"].get(0) {
        let details = &error["extensions"];
        if details["code"] == "AUTHENTICATION_ERROR" {
            return Err(if key.starts_with("Bearer ") { LOGIN_GONE } else { "Linear doesn't accept this API key" }.into());
        }
        let message = details["userPresentableMessage"].as_str().or(error["message"].as_str()).unwrap_or("something went wrong");
        return Err(format!("Linear: {message}"));
    }
    serde_json::from_value(body["data"].take()).map_err(|_| format!("Linear answered with {status} and something Roshi doesn't understand"))
}

/// The workspace's name, and its teams.
fn teams(endpoint: &str, key: &str) -> Result<(String, Vec<Team>)> {
    #[derive(Deserialize)]
    struct Data {
        organization: Workspace,
        teams: Nodes,
    }
    #[derive(Deserialize)]
    struct Workspace {
        name: String,
    }
    #[derive(Deserialize)]
    struct Nodes {
        nodes: Vec<Team>,
    }
    let data: Data = call(endpoint, key, "{ organization { name } teams(first: 250) { nodes { id name } } }", json!({}))?;
    let mut teams = data.teams.nodes;
    teams.sort_by_key(|team| team.name.to_lowercase());
    Ok((data.organization.name, teams))
}

const LABELS: &str = "query($team: ID!, $after: String) {
    issueLabels(first: 250, after: $after, filter: { isGroup: { eq: false }, or: [{ team: { null: true } }, { team: { id: { eq: $team } } }] }) {
        nodes { id name color retiredBy { id } parent { id name groupType } }
        pageInfo { hasNextPage endCursor }
    }
}";

/// The labels that a team's tickets can have. Those in a group come after the others, group by group.
fn labels(endpoint: &str, key: &str, team_id: &str) -> Result<Vec<TeamLabel>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Data {
        issue_labels: Page,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Page {
        nodes: Vec<Node>,
        page_info: PageInfo,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PageInfo {
        has_next_page: bool,
        end_cursor: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Node {
        #[serde(flatten)]
        label: Label,
        /// Set on one that stays on its tickets, but that no other gets.
        retired_by: Option<Value>,
        parent: Option<Parent>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Parent {
        id: String,
        name: String,
        group_type: Option<String>,
    }
    let mut labels = vec![];
    let mut after = None;
    loop {
        let page = call::<Data>(endpoint, key, LABELS, json!({ "team": team_id, "after": after }))?.issue_labels;
        labels.extend(page.nodes.into_iter().filter(|node| node.retired_by.is_none()).map(|node| TeamLabel {
            label: node.label,
            group: node.parent.map(|p| LabelGroup { id: p.id, name: p.name, single: p.group_type.as_deref() != Some("multiSelect") }),
        }));
        after = page.page_info.end_cursor;
        if !page.page_info.has_next_page || after.is_none() {
            break;
        }
    }
    labels.sort_by_key(|l| (l.group.as_ref().map(|g| (g.name.to_lowercase(), g.id.clone())), l.label.name.to_lowercase()));
    Ok(labels)
}

const STATUSES: &str = "query($team: String!) { team(id: $team) { states(first: 250) { nodes { id name type position } } } }";

/// The statuses that a team's tickets can start in, which are those that don't close them.
fn statuses(endpoint: &str, key: &str, team_id: &str) -> Result<Vec<Status>> {
    #[derive(Deserialize)]
    struct Data {
        team: Team,
    }
    #[derive(Deserialize)]
    struct Team {
        states: Nodes,
    }
    #[derive(Deserialize)]
    struct Nodes {
        nodes: Vec<Node>,
    }
    #[derive(Deserialize)]
    struct Node {
        #[serde(flatten)]
        status: Status,
        r#type: String,
        /// Among those of its type.
        position: f64,
    }
    let data: Data = call(endpoint, key, STATUSES, json!({ "team": team_id }))?;
    let order = |node: &Node| ["triage", "backlog", "unstarted", "started"].iter().position(|t| *t == node.r#type);
    let mut nodes: Vec<_> = data.team.states.nodes.into_iter().filter_map(|node| Some((order(&node)?, node))).collect();
    nodes.sort_by(|(a, x), (b, y)| a.cmp(b).then(x.position.total_cmp(&y.position)));
    Ok(nodes.into_iter().map(|(_, node)| node.status).collect())
}

/// The status that a team's new tickets get, if one was picked.
fn picked_status(store: &Store, team_id: &str) -> Result<Option<Status>> {
    let picked: Option<Option<Picked>> = store.setting(STATUS)?;
    Ok(picked.flatten().filter(|p| p.team == team_id).map(|p| p.status))
}

fn fixed_priority(store: &Store) -> Result<Option<i64>> {
    Ok(store.setting::<Option<i64>>(PRIORITY)?.flatten())
}

/// Everything Roshi needs to know from Linear. The only team there is needn't be picked.
fn look(store: &Store, endpoint: &str, key: &str, via: &'static str) -> Result<Connection> {
    let (workspace, teams) = teams(endpoint, key)?;
    let picked: Option<String> = store.setting(TEAM)?;
    let team = match &teams[..] {
        [only] => Some(only.id.clone()),
        // One that's gone, or that's another workspace's, doesn't count.
        teams => picked.filter(|id| teams.iter().any(|t| t.id == *id)),
    };
    let labels = team.as_ref().map_or(Ok(vec![]), |id| labels(endpoint, key, id))?;
    let statuses = team.as_ref().map_or(Ok(vec![]), |id| statuses(endpoint, key, id))?;
    let status = team.as_ref().map_or(Ok(None), |id| picked_status(store, id))?;
    Ok(Connection { workspace, teams, team, labels, statuses, status, priority: fixed_priority(store)?, via })
}

fn create_issue(endpoint: &str, key: &str, team_id: &str, item: &ActionItem, status: Option<&Status>, priority: i64) -> Result<Ticket> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Data {
        issue_create: Created,
    }
    #[derive(Deserialize)]
    struct Created {
        issue: Option<Issue>,
    }
    #[derive(Deserialize)]
    struct Issue {
        identifier: String,
        url: String,
    }
    let mut input = json!({
        "teamId": team_id,
        "title": item.title,
        "description": item.description,
        "priority": priority,
        "labelIds": item.labels.iter().map(|l| &l.id).collect::<Vec<_>>(),
    });
    if let Some(status) = status {
        input["stateId"] = json!(status.id);
    }
    let created: Data = call(endpoint, key, "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { identifier url } } }", json!({ "input": input }))?;
    let issue = created.issue_create.issue.ok_or("Linear didn't create the ticket")?;
    Ok(Ticket { name: issue.identifier, url: issue.url })
}

// ---------------------------------------------------------------------------------------------
// Logging in through the browser, with PKCE, as an app that can't keep a secret does

#[derive(Deserialize)]
struct Token {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: i64,
}

fn token(url: &str, form: &[(&str, &str)]) -> Result<Login> {
    let mut response = agent().post(url).send_form(form.iter().copied()).map_err(|e| format!("Linear can't be reached: {e}"))?;
    let status = response.status();
    let body: Value = response.body_mut().read_json().map_err(|_| format!("Linear answered with {status}"))?;
    if let Some(error) = body["error"].as_str() {
        return Err(if error == "invalid_grant" { LOGIN_GONE.into() } else { format!("Linear: {}", body["error_description"].as_str().unwrap_or(error)) });
    }
    let token: Token = serde_json::from_value(body).map_err(|_| format!("Linear answered with {status} and something Roshi doesn't understand"))?;
    Ok(Login { access: token.access_token, refresh: token.refresh_token.unwrap_or_default(), expires: now_ms() + token.expires_in * 1000 })
}

/// A refresh also gets the next refresh token, and with it 30 more days.
fn refresh(url: &str, login: &Login) -> Result<Login> {
    let fresh = token(url, &[("grant_type", "refresh_token"), ("refresh_token", &login.refresh), ("client_id", CLIENT_ID)])?;
    Ok(Login { refresh: if fresh.refresh.is_empty() { login.refresh.clone() } else { fresh.refresh }, ..fresh })
}

fn random() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn redirect() -> String {
    format!("http://127.0.0.1:{PORT}/callback")
}

/// Counts logins, so that starting one or cancelling ends the one that waits.
static ATTEMPT: AtomicU64 = AtomicU64::new(0);

/// An earlier login may still be letting go of the port.
fn listen() -> Result<TcpListener> {
    let until = Instant::now() + Duration::from_secs(1);
    loop {
        match TcpListener::bind(("127.0.0.1", PORT)) {
            Ok(listener) => return Ok(listener),
            Err(_) if Instant::now() < until => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => return Err(format!("Another program uses port {PORT}, where Linear sends the browser back to Roshi. Quit it, or use an API key.")),
        }
    }
}

/// Lets the browser in Linear's place, then waits for it to come back with a code for this login.
fn login(authorize: &str, token_url: &str, open: impl FnOnce(&str) -> Result<()>) -> Result<Login> {
    let attempt = ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;
    let listener = listen()?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let (verifier, state) = (random()?, random()?);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let encode = |text: &str| utf8_percent_encode(text, NON_ALPHANUMERIC).to_string();
    // Asking every time lets you pick the workspace, when you're in more than one.
    open(&format!(
        "{authorize}?client_id={CLIENT_ID}&redirect_uri={}&response_type=code&scope={}&state={state}&code_challenge={challenge}&code_challenge_method=S256&prompt=consent",
        encode(&redirect()),
        encode(SCOPES)
    ))?;

    let until = Instant::now() + Duration::from_secs(10 * 60);
    loop {
        if ATTEMPT.load(Ordering::SeqCst) != attempt {
            return Err(CANCELLED.into());
        }
        if Instant::now() > until {
            return Err("Linear didn't send the browser back within 10 minutes. Connect Linear again.".into());
        }
        let stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        let Some((mut stream, query)) = callback(stream) else { continue };
        if query("state").as_deref() != Some(state.as_str()) {
            // Someone else's, or an old tab's: this login keeps waiting.
            page(&mut stream, "400 Bad Request", "This isn't the login Roshi waits for", "Connect Linear in Roshi again.");
            continue;
        }
        let result = match (query("code"), query("error")) {
            (Some(code), _) => token(
                token_url,
                &[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &redirect()), ("client_id", CLIENT_ID), ("code_verifier", &verifier)],
            ),
            (None, Some(error)) if error == "access_denied" => Err("You didn't let Roshi into Linear".into()),
            (None, error) => Err(format!("Linear: {}", query("error_description").or(error).unwrap_or_else(|| "something went wrong".into()))),
        };
        match &result {
            Ok(_) => page(&mut stream, "200 OK", "Roshi is connected to Linear", "You can close this tab."),
            Err(e) => page(&mut stream, "200 OK", "Roshi isn't connected to Linear", e),
        }
        return result;
    }
}

/// The browser coming back, with what its address says, or nothing for anything else it asks for.
fn callback(mut stream: TcpStream) -> Option<(TcpStream, impl Fn(&str) -> Option<String>)> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut line = String::new();
    BufReader::new(&stream).read_line(&mut line).ok()?;
    let target = line.split(' ').nth(1)?;
    let Some(query) = target.strip_prefix("/callback?").map(str::to_owned) else {
        let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return None;
    };
    let get = move |name: &str| {
        query.split('&').find_map(|pair| {
            let (key, value) = pair.split_once('=')?;
            (key == name).then(|| percent_decode_str(&value.replace('+', " ")).decode_utf8_lossy().into_owned())
        })
    };
    Some((stream, get))
}

/// What the browser tab shows when it's back.
fn page(stream: &mut TcpStream, status: &str, title: &str, text: &str) {
    let escape = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;");
    let html = format!(
        "<!doctype html><meta charset=utf-8><title>Roshi</title><body style=\"font:15px -apple-system,sans-serif;background:#111;color:#ddd;display:grid;place-content:center;height:90vh;text-align:center\"><h1 style=\"font-size:20px\">{}</h1><p style=\"color:#999\">{}</p>",
        escape(title),
        escape(text)
    );
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len());
}

/// While developing with a stand-in, there's no browser to send: the address goes to stderr instead.
fn open_browser(url: &str) -> Result<()> {
    if stand_in().is_some() {
        eprintln!("roshi: log in at {url}");
        return Ok(());
    }
    open::that_detached(url).map_err(|e| format!("The browser didn't open: {e}"))
}

/// Creates an action item's ticket and keeps which one it is. There's one at most.
fn create(store: &Store, endpoint: &str, key: &str, id: i64, team_id: &str) -> Result<ActionItem> {
    let item = store.action_item(id)?;
    if let Some(ticket) = item.ticket {
        return Err(format!("It's already {} in Linear", ticket.name));
    }
    // What Roshi knows of the labels may be from a while ago.
    if !item.labels.is_empty() {
        let known = labels(endpoint, key, team_id)?;
        let gone: Vec<_> = item.labels.iter().filter(|l| !known.iter().any(|k| k.label.id == l.id)).map(|l| format!("“{}”", l.name)).collect();
        if !gone.is_empty() {
            let (are, them) = if gone.len() == 1 { ("isn't a label", "it") } else { ("aren't labels", "them") };
            return Err(format!("{} {are} that this team's tickets can have anymore. Take {them} off to create the ticket.", gone.join(" and ")));
        }
    }
    let status = picked_status(store, team_id)?;
    if let Some(status) = &status {
        if !statuses(endpoint, key, team_id)?.iter().any(|s| s.id == status.id) {
            return Err(format!("This team's tickets can't start in “{}” anymore. Pick another status in Settings to create the ticket.", status.name));
        }
    }
    let ticket = create_issue(endpoint, key, team_id, &item, status.as_ref(), fixed_priority(store)?.unwrap_or(item.priority))?;
    store.set_ticket(id, &ticket).map_err(|e| format!("{} was created in Linear, but Roshi couldn't keep that: {e}", ticket.name))
}

/// Ends a workspace's login and forgets what it got into Linear with, or gives back `false` if macOS
/// has to ask first or got a no.
fn disconnect(workspace: i64, ask: bool) -> Result<bool> {
    match read(workspace, ask) {
        Err(e) if e == LOCKED => return Ok(false),
        read => read?,
    };
    end_login(workspace);
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    let _quiet = if ask { None } else { Some(without_asking()?) };
    match key_entry(workspace)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(e) if needs_asking(&e) => return Ok(false),
        Err(e) => return Err(keychain(e)),
    }
    kept.remove(&workspace);
    Ok(true)
}

/// As far as that goes without macOS asking, for a workspace that's deleted.
pub fn forget(workspace: i64) {
    let _ = disconnect(workspace, false);
}

// ---------------------------------------------------------------------------------------------
// Tauri commands

/// The teams a ticket can go to and the labels it can have, or nothing while Linear isn't connected. macOS may only ask for the
/// keychain's password with `ask`.
#[tauri::command]
pub async fn linear_teams(workspace: i64, ask: bool) -> Result<Option<Access>> {
    with_store(workspace, move |s| match authorization(workspace, ask) {
        Err(e) if e == LOCKED => Ok(Some(Access::Locked { locked: true })),
        Err(e) => Err(e),
        Ok(None) => Ok(None),
        Ok(Some((key, via))) => Ok(Some(Access::Open(look(&s, &endpoint(), &key, via)?))),
    })
    .await
}

/// Picks the team that tickets go to from now on, and gives back what they can have there.
#[tauri::command]
pub async fn set_linear_team(workspace: i64, id: String) -> Result<Connection> {
    with_store(workspace, move |s| {
        let (key, via) = authorization(workspace, false)?.ok_or("Linear isn't connected")?;
        s.set_setting(TEAM, &id)?;
        look(&s, &endpoint(), &key, via)
    })
    .await
}

/// Picks the status that a team's new tickets get, or with none leaves it to Linear.
#[tauri::command]
pub async fn set_linear_status(workspace: i64, team_id: String, status: Option<Status>) -> Result<()> {
    with_store(workspace, move |s| s.set_setting(STATUS, &status.map(|status| Picked { team: team_id, status }))).await
}

/// Gives all new tickets the same priority, or with none their action item's.
#[tauri::command]
pub async fn set_linear_priority(workspace: i64, of: Option<i64>) -> Result<()> {
    with_store(workspace, move |s| s.set_setting(PRIORITY, &of.map(priority).transpose()?)).await
}

/// Logs in through the browser and keeps the login in place of an API key, then comes back to the front.
#[tauri::command]
pub async fn linear_login(workspace: i64, app: AppHandle) -> Result<Connection> {
    tauri::async_runtime::spawn_blocking(move || {
        let login = login(&oauth("authorize"), &oauth("token"), open_browser)?;
        let connection = look(&Store::open(workspace)?, &endpoint(), &format!("Bearer {}", login.access), "login")?;
        end_login(workspace);
        keep(workspace, Credential::Login(login))?;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_focus();
        }
        Ok(connection)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Ends the login that waits for the browser, if there is one.
#[tauri::command]
pub fn linear_login_cancel() {
    ATTEMPT.fetch_add(1, Ordering::SeqCst);
}

/// Keeps an API key in place of a login, if Linear accepts it.
#[tauri::command]
pub async fn linear_connect(workspace: i64, key: String) -> Result<Connection> {
    with_store(workspace, move |s| {
        let key = key.trim();
        let connection = look(&s, &endpoint(), key, "key")?;
        end_login(workspace);
        keep(workspace, Credential::Key(key.into()))?;
        Ok(connection)
    })
    .await
}

/// A login is also ended in Linear, as far as it can be reached. An API key stays until it's deleted there.
/// Gives back `false`, and leaves it connected, if macOS has to ask first or got a no.
#[tauri::command]
pub async fn linear_disconnect(workspace: i64, ask: bool) -> Result<bool> {
    with_store(workspace, move |_| disconnect(workspace, ask)).await
}

#[tauri::command]
pub async fn create_ticket(workspace: i64, id: i64, team_id: String) -> Result<ActionItem> {
    with_store(workspace, move |s| create(&s, &endpoint(), &authorization(workspace, false)?.ok_or("Linear isn't connected")?.0, id, &team_id)).await
}

/// Opens an action item's ticket in the browser, or in Linear's app if that takes its links.
#[tauri::command]
pub async fn open_ticket(workspace: i64, id: i64) -> Result<()> {
    with_store(workspace, move |s| {
        let ticket = s.action_item(id)?.ticket.ok_or("It has no ticket in Linear")?;
        if !ticket.url.starts_with(WEB) {
            return Err(format!("{} isn't in Linear", ticket.url));
        }
        open::that_detached(ticket.url).map_err(|e| e.to_string())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};

    /// Answers one request as Linear would, and gives back its key and its body.
    fn linear(status: &'static str, answer: Value) -> (String, std::thread::JoinHandle<(String, String)>) {
        let (url, asked) = linears(status, vec![answer]);
        (url, std::thread::spawn(move || asked.join().unwrap().remove(0)))
    }

    /// Answers requests one after the other.
    fn linears(status: &'static str, answers: Vec<Value>) -> (String, std::thread::JoinHandle<Vec<(String, String)>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/graphql", listener.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let answer_one = |answer: Value| {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let (mut key, mut length) = (String::new(), 0);
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    let Some((name, value)) = line.trim().split_once(": ") else {
                        if line.trim().is_empty() {
                            break;
                        }
                        continue;
                    };
                    match name.to_lowercase().as_str() {
                        "authorization" => key = value.into(),
                        "content-length" => length = value.parse().unwrap(),
                        _ => {}
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let answer = answer.to_string();
                write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}", answer.len()).unwrap();
                (key, String::from_utf8(body).unwrap())
            };
            answers.into_iter().map(answer_one).collect()
        });
        (url, asked)
    }

    #[test]
    fn an_action_item_becomes_one_ticket() {
        let dir = std::env::temp_dir().join(format!("roshi-linear-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open_at(&dir.join("roshi.db")).unwrap();
        let id = store.save_action_item(None, "Fix “Pay”", "It *hangs*\n\nOften", 2).unwrap().id;

        // Nothing is kept of a ticket that wasn't created.
        let (url, asked) = linear("200 OK", json!({ "errors": [{ "message": "x", "extensions": { "userPresentableMessage": "No such team" } }] }));
        assert_eq!(create(&store, &url, "key", id, "t1").unwrap_err(), "Linear: No such team");
        asked.join().unwrap();
        assert_eq!(store.action_item(id).unwrap().ticket, None);

        let (url, asked) = linear("200 OK", json!({ "data": { "issueCreate": { "issue": { "identifier": "ENG-7", "url": "https://linear.app/x/issue/ENG-7" } } } }));
        let ticket = create(&store, &url, "key", id, "t1").unwrap().ticket.unwrap();
        assert_eq!((ticket.name.as_str(), ticket.url.as_str()), ("ENG-7", "https://linear.app/x/issue/ENG-7"));
        let (key, body) = asked.join().unwrap();
        assert_eq!(key, "key");
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["variables"]["input"], json!({ "teamId": "t1", "title": "Fix “Pay”", "description": "It *hangs*\n\nOften", "priority": 2, "labelIds": [] }));

        // Doesn't even ask.
        assert_eq!(create(&store, "http://127.0.0.1:1", "key", id, "t1").unwrap_err(), "It's already ENG-7 in Linear");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn lists_teams_and_says_when_a_key_is_wrong() {
        let (url, asked) = linear("200 OK", json!({ "data": { "organization": { "name": "Acme" }, "teams": { "nodes": [{ "id": "2", "name": "Web" }, { "id": "1", "name": "apps" }] } } }));
        let (workspace, found) = teams(&url, "key").unwrap();
        assert_eq!((workspace.as_str(), found.iter().map(|t| t.name.as_str()).collect::<Vec<_>>()), ("Acme", vec!["apps", "Web"]));
        asked.join().unwrap();
        let (url, asked) = linear("401 Unauthorized", json!({ "errors": [{ "message": "x", "extensions": { "code": "AUTHENTICATION_ERROR" } }] }));
        assert_eq!(teams(&url, "wrong").unwrap_err(), "Linear doesn't accept this API key");
        asked.join().unwrap();
        assert!(teams("http://127.0.0.1:1", "key").unwrap_err().starts_with("Linear can't be reached"));
        let (url, asked) = linear("401 Unauthorized", json!({ "errors": [{ "message": "x", "extensions": { "code": "AUTHENTICATION_ERROR" } }] }));
        assert_eq!(teams(&url, "Bearer gone").unwrap_err(), LOGIN_GONE);
        asked.join().unwrap();
    }

    fn page_of(nodes: Value, next: Option<&str>) -> Value {
        json!({ "data": { "issueLabels": { "nodes": nodes, "pageInfo": { "hasNextPage": next.is_some(), "endCursor": next } } } })
    }

    fn node(id: &str, name: &str, parent: Value) -> Value {
        json!({ "id": id, "name": name, "color": "#EB5757", "retiredBy": null, "parent": parent })
    }

    #[test]
    fn a_ticket_gets_its_labels_unless_one_is_gone() {
        let dir = std::env::temp_dir().join(format!("roshi-labels-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open_at(&dir.join("roshi.db")).unwrap();
        let id = store.save_action_item(None, "Fix it", "", 0).unwrap().id;
        let label = |id: &str, name: &str| Label { id: id.into(), name: name.into(), color: "#EB5757".into() };
        store.set_action_item_labels(id, &[label("l1", "Bug"), label("l2", "Web")]).unwrap();

        // No ticket is asked for.
        let (url, asked) = linear("200 OK", page_of(json!([node("l1", "Bug", Value::Null)]), None));
        assert_eq!(create(&store, &url, "key", id, "t1").unwrap_err(), "“Web” isn't a label that this team's tickets can have anymore. Take it off to create the ticket.");
        asked.join().unwrap();

        // Renamed, it's still the same one.
        let issue = json!({ "data": { "issueCreate": { "issue": { "identifier": "ENG-7", "url": "https://linear.app/x" } } } });
        let (url, asked) = linears("200 OK", vec![page_of(json!([node("l1", "Defect", Value::Null), node("l2", "Web", Value::Null)]), None), issue]);
        create(&store, &url, "key", id, "t1").unwrap();
        let body: Value = serde_json::from_str(&asked.join().unwrap()[1].1).unwrap();
        assert_eq!(body["variables"]["input"]["labelIds"], json!(["l1", "l2"]));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn states_of(nodes: Value) -> Value {
        json!({ "data": { "team": { "states": { "nodes": nodes } } } })
    }

    #[test]
    fn a_ticket_gets_the_status_and_priority_that_were_picked() {
        let dir = std::env::temp_dir().join(format!("roshi-status-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open_at(&dir.join("roshi.db")).unwrap();
        let new = || store.save_action_item(None, "Fix it", "", 1).unwrap().id;
        let issue = json!({ "data": { "issueCreate": { "issue": { "identifier": "ENG-7", "url": "https://linear.app/x" } } } });
        let backlog = json!([{ "id": "s1", "name": "Later", "type": "backlog", "position": 0 }]);
        let pick = |team: &str| Some(Picked { team: team.into(), status: Status { id: "s1".into(), name: "Backlog".into() } });
        let input = |asked: Vec<(String, String)>| serde_json::from_str::<Value>(&asked.last().unwrap().1).unwrap()["variables"]["input"].clone();

        // Renamed, it's still the same one. No priority is one that can be picked too.
        store.set_setting(STATUS, &pick("t1")).unwrap();
        store.set_setting(PRIORITY, &Some(0)).unwrap();
        let (url, asked) = linears("200 OK", vec![states_of(backlog), issue.clone()]);
        create(&store, &url, "key", new(), "t1").unwrap();
        let sent = input(asked.join().unwrap());
        assert_eq!((&sent["stateId"], &sent["priority"]), (&json!("s1"), &json!(0)));

        // Once it's gone, no ticket is asked for.
        let (url, asked) = linear("200 OK", states_of(json!([])));
        let id = new();
        assert!(create(&store, &url, "key", id, "t1").unwrap_err().contains("can't start in “Backlog” anymore"));
        asked.join().unwrap();
        assert_eq!(store.action_item(id).unwrap().ticket, None);

        // Another team's isn't this one's, and neither is picked once it's given up.
        store.set_setting(PRIORITY, &None::<i64>).unwrap();
        for picked in [pick("t2"), None] {
            store.set_setting(STATUS, &picked).unwrap();
            let (url, asked) = linear("200 OK", issue.clone());
            create(&store, &url, "key", new(), "t1").unwrap();
            let sent = input(vec![asked.join().unwrap()]);
            assert_eq!((sent.get("stateId"), &sent["priority"]), (None, &json!(1)));
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn looks_for_the_labels_of_the_team_that_was_picked() {
        let dir = std::env::temp_dir().join(format!("roshi-team-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open_at(&dir.join("roshi.db")).unwrap();
        let two = json!({ "data": { "organization": { "name": "Acme" }, "teams": { "nodes": [{ "id": "t1", "name": "Web" }, { "id": "t2", "name": "Apps" }] } } });
        let one = json!({ "data": { "organization": { "name": "Acme" }, "teams": { "nodes": [{ "id": "t1", "name": "Web" }] } } });

        // With more than one, none is picked for you, nor one that isn't there.
        for picked in [None, Some("elsewhere")] {
            if let Some(id) = picked {
                store.set_setting(TEAM, &id).unwrap();
            }
            let (url, asked) = linear("200 OK", two.clone());
            assert_eq!(look(&store, &url, "key", "key").unwrap().team, None);
            asked.join().unwrap();
        }
        let (url, asked) = linears("200 OK", vec![one, page_of(json!([]), None), states_of(json!([]))]);
        assert_eq!(look(&store, &url, "key", "key").unwrap().team.as_deref(), Some("t1"));
        asked.join().unwrap();

        store.set_setting(TEAM, &"t2").unwrap();
        let area = json!({ "id": "g1", "name": "Area", "groupType": null });
        let many = json!({ "id": "g2", "name": "Tags", "groupType": "multiSelect" });
        let mut retired = node("l5", "Old", Value::Null);
        retired["retiredBy"] = json!({ "id": "u1" });
        let (url, asked) = linears(
            "200 OK",
            vec![two, page_of(json!([node("l4", "x", many), node("l3", "Cart", area.clone()), node("l2", "bug", Value::Null)]), Some("c1")), page_of(json!([retired, node("l1", "Ads", area)]), None), states_of(json!([
                { "id": "s5", "name": "Shipped", "type": "completed", "position": 0 },
                { "id": "s3", "name": "Ready", "type": "unstarted", "position": 2.5 },
                { "id": "s1", "name": "Triage", "type": "triage", "position": 9 },
                { "id": "s2", "name": "Planned", "type": "unstarted", "position": 1 },
                { "id": "s4", "name": "Backlog", "type": "backlog", "position": 3 },
            ]))],
        );
        let found = look(&store, &url, "key", "key").unwrap();
        assert_eq!(found.team.as_deref(), Some("t2"));
        assert_eq!(found.statuses.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Triage", "Backlog", "Planned", "Ready"]);
        assert_eq!((found.status, found.priority), (None, None));
        let listed: Vec<_> = found.labels.iter().map(|l| (l.label.id.as_str(), l.group.as_ref().map(|g| (g.name.as_str(), g.single)))).collect();
        assert_eq!(listed, [("l2", None), ("l1", Some(("Area", true))), ("l3", Some(("Area", true))), ("l4", Some(("Tags", false)))]);
        let asked = asked.join().unwrap();
        let body = |i: usize| serde_json::from_str::<Value>(&asked[i].1).unwrap()["variables"].clone();
        assert_eq!((body(1), body(2)), (json!({ "team": "t2", "after": null }), json!({ "team": "t2", "after": "c1" })));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn param(query: &str, name: &str) -> String {
        query.split('&').find_map(|pair| pair.strip_prefix(&format!("{name}="))).map(|value| percent_decode_str(value).decode_utf8_lossy().into_owned()).unwrap()
    }

    /// What a browser gets back from Roshi for an address.
    fn visit(path: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", PORT)).unwrap();
        write!(stream, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut page = String::new();
        stream.read_to_string(&mut page).unwrap();
        page
    }

    // In one test, as they share the port.
    #[test]
    fn logs_in_through_the_browser_or_stops_waiting() {
        let (url, asked) = linear("200 OK", json!({ "access_token": "a1", "refresh_token": "r1", "expires_in": 86400, "token_type": "Bearer" }));
        let pages = std::sync::Arc::new(Mutex::new(vec![]));
        let seen = pages.clone();
        let mut challenge = String::new();
        let kept = login("https://linear.test/oauth/authorize", &url, |address| {
            let (base, query) = address.split_once('?').unwrap();
            assert_eq!(base, "https://linear.test/oauth/authorize");
            assert_eq!(param(query, "client_id"), CLIENT_ID);
            assert_eq!(param(query, "redirect_uri"), "http://127.0.0.1:47615/callback");
            assert_eq!(param(query, "scope"), "read,issues:create");
            assert_eq!(param(query, "code_challenge_method"), "S256");
            challenge = param(query, "code_challenge");
            let state = param(query, "state");
            std::thread::spawn(move || {
                let mut pages = seen.lock().unwrap();
                pages.push(visit("/favicon.ico"));
                pages.push(visit("/callback?code=stolen&state=old"));
                pages.push(visit(&format!("/callback?code=c%2B1&state={state}")));
            });
            Ok(())
        })
        .unwrap();
        assert_eq!((kept.access.as_str(), kept.refresh.as_str()), ("a1", "r1"));
        assert!((kept.expires - now_ms() - 86_400_000).abs() < 5_000);
        let (_, form) = asked.join().unwrap();
        assert_eq!(param(&form, "grant_type"), "authorization_code");
        assert_eq!(param(&form, "code"), "c+1");
        assert_eq!(param(&form, "client_id"), CLIENT_ID);
        assert_eq!(param(&form, "redirect_uri"), "http://127.0.0.1:47615/callback");
        assert_eq!(URL_SAFE_NO_PAD.encode(Sha256::digest(param(&form, "code_verifier").as_bytes())), challenge);
        while pages.lock().unwrap().len() < 3 {
            std::thread::sleep(Duration::from_millis(10));
        }
        let pages = pages.lock().unwrap();
        assert!(pages[0].starts_with("HTTP/1.1 404"));
        assert!(pages[1].starts_with("HTTP/1.1 400") && pages[1].contains("isn't the login Roshi waits for"));
        assert!(pages[2].starts_with("HTTP/1.1 200") && pages[2].contains("Roshi is connected to Linear"));

        // Saying no in Linear.
        let error = login("https://linear.test", "http://127.0.0.1:1", |address| {
            let state = param(address.split_once('?').unwrap().1, "state");
            std::thread::spawn(move || visit(&format!("/callback?error=access_denied&state={state}")));
            Ok(())
        });
        assert_eq!(error.unwrap_err(), "You didn't let Roshi into Linear");

        // Cancelling, and the port is free again for the next one.
        let error = login("https://linear.test", "http://127.0.0.1:1", |_| {
            std::thread::spawn(|| {
                std::thread::sleep(Duration::from_millis(200));
                linear_login_cancel();
            });
            Ok(())
        });
        assert_eq!(error.unwrap_err(), CANCELLED);
        drop(listen().unwrap());
    }

    #[test]
    fn each_workspace_gets_in_with_its_own_or_not_at_all() {
        // It keeps nothing beyond an entry, so what's found is what Roshi remembers of each workspace.
        keyring::set_default_credential_builder(keyring::mock::default_credential_builder());
        let key = |workspace| authorization(workspace, false).unwrap().map(|(key, _)| key);
        keep(1, Credential::Key("work".into())).unwrap();
        assert_eq!((key(1).as_deref(), key(2)), (Some("work"), None));
        keep(2, Credential::Key("home".into())).unwrap();
        assert_eq!((key(1).as_deref(), key(2).as_deref()), (Some("work"), Some("home")));
        assert!(disconnect(1, false).unwrap());
        assert_eq!((key(1), key(2).as_deref()), (None, Some("home")));
        // The first one's stays where it was when all workspaces shared it.
        assert_eq!((file_name(1), file_name(2)), ("roshi.db".into(), "workspace-2.db".into()));
    }

    #[test]
    fn a_refresh_keeps_the_login_going_until_linear_ends_it() {
        let old = Login { access: "a1".into(), refresh: "r1".into(), expires: 0 };
        let (url, asked) = linear("200 OK", json!({ "access_token": "a2", "expires_in": 86400 }));
        assert_eq!(refresh(&url, &old).unwrap().refresh, "r1");
        let (_, form) = asked.join().unwrap();
        assert_eq!((param(&form, "grant_type"), param(&form, "refresh_token")), ("refresh_token".into(), "r1".into()));
        let (url, asked) = linear("200 OK", json!({ "access_token": "a3", "refresh_token": "r3", "expires_in": 86400 }));
        assert_eq!(refresh(&url, &old).unwrap().refresh, "r3");
        asked.join().unwrap();
        let (url, asked) = linear("400 Bad Request", json!({ "error": "invalid_grant", "error_description": "expired" }));
        assert_eq!(refresh(&url, &old).unwrap_err(), LOGIN_GONE);
        asked.join().unwrap();
    }
}
