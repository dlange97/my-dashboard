//! IPC commands (D0 3.2, 3.3; SR-C43). Each command:
//! - checks the caller: the `main` web view on the app's own origin (defence in depth next to the
//!   capability and the navigation block);
//! - reads its arguments from the raw IPC body: at most 16 KiB, typed, `deny_unknown_fields`;
//! - answers with data or a code, never with a server text, a path or a token other than the access token.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::{Runtime, State, Webview};
use zeroize::Zeroizing;

use crate::auth::{
    AuthService, CommandError, ErrorCode, LoginArgs, LogoutView, RefreshOutcome, SessionState, SessionView,
};
use crate::external::{self, Allowlist, LinkError};
use crate::secret_store::KeyringStore;
use crate::secret_store::SecretStore;
use crate::store::{KeyVault, KeyringVault, Store, StoreError};
use crate::webview::{is_app_url, MAIN_WINDOW};

/// Upper bound of the arguments of one command (D0 2.1).
pub const MAX_ARGS_BYTES: usize = 16 * 1024;

pub struct AppState {
    pub auth: AuthService<KeyringStore>,
    pub links: Allowlist,
    pub store: Store<KeyringVault>,
}

pub(crate) fn guard<R: Runtime>(webview: &Webview<R>) -> Result<(), CommandError> {
    if webview.label() != MAIN_WINDOW {
        return Err(CommandError::new(ErrorCode::Forbidden));
    }
    match webview.url() {
        Ok(url) if is_app_url(&url, tauri::is_dev()) => Ok(()),
        _ => Err(CommandError::new(ErrorCode::Forbidden)),
    }
}

/// Typed arguments from the IPC body (JSON only, bounded, unknown fields refused by the type).
pub fn parse_args<T: DeserializeOwned>(body: &InvokeBody) -> Result<T, CommandError> {
    parse_args_limited(body, MAX_ARGS_BYTES)
}

/// `parse_args` with another bound (the offline store takes batches of records, D2).
pub fn parse_args_limited<T: DeserializeOwned>(body: &InvokeBody, max: usize) -> Result<T, CommandError> {
    let InvokeBody::Json(value) = body else {
        return Err(CommandError::new(ErrorCode::InvalidInput));
    };
    // The serialised copy may hold a password: wiped on drop.
    let size = serde_json::to_vec(value)
        .map(|bytes| Zeroizing::new(bytes).len())
        .unwrap_or(usize::MAX);
    if size > max {
        return Err(CommandError::new(ErrorCode::InvalidInput));
    }
    T::deserialize(value).map_err(|_| CommandError::new(ErrorCode::InvalidInput))
}

/// Commands without arguments accept only `{}` (what `invoke(cmd)` sends) or nothing.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoArgs {}

pub(crate) fn no_args(body: &InvokeBody) -> Result<(), CommandError> {
    if let InvokeBody::Json(serde_json::Value::Null) = body {
        return Ok(());
    }
    parse_args::<NoArgs>(body).map(|_| ())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OpenExternalArgs {
    pub url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: &'static str,
    pub platform: &'static str,
    /// The compiled API origin; the web view uses it as the base of its API calls.
    pub api_origin: String,
}

#[tauri::command]
pub fn app_info<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<AppInfo, CommandError> {
    guard(&webview)?;
    no_args(request.body())?;
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        api_origin: state.auth.origin().as_origin(),
    })
}

#[tauri::command]
pub fn auth_session<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<SessionState, CommandError> {
    guard(&webview)?;
    no_args(request.body())?;
    state.auth.session_state()
}

#[tauri::command]
pub async fn auth_login<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<SessionView, CommandError> {
    guard(&webview)?;
    let args: LoginArgs = parse_args(request.body())?;
    let epoch = state.store.epoch();
    let view = state.auth.login(args).await?;
    after_session(&state.store, &view, epoch);
    Ok(view)
}

#[tauri::command]
pub async fn auth_refresh<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<RefreshOutcome, CommandError> {
    guard(&webview)?;
    no_args(request.body())?;
    let epoch = state.store.epoch();
    let outcome = state.auth.refresh().await;
    after_refresh(&state.store, &outcome, epoch);
    Ok(outcome)
}

/// Login or refresh `ok`: the offline data of any other user goes (SR-C35b), the server-confirmed instances open and
/// instances the server no longer lists are wiped (SR-C46, SR-C35c). `epoch` = `store.epoch()` read BEFORE the request
/// (D2-01): a logout or rejected refresh that wiped the store meanwhile makes this a no-op.
pub(crate) fn after_session<V: KeyVault>(store: &Store<V>, view: &SessionView, epoch: u64) {
    let _ = store.begin_session_at(epoch, &view.user_id, view.instance_ids.as_deref());
}

/// P5/D8: a token client wipes on every definitive end of the session, whatever the page does.
pub(crate) fn after_refresh<V: KeyVault>(store: &Store<V>, outcome: &RefreshOutcome, epoch: u64) {
    match outcome {
        RefreshOutcome::Ok(view) => after_session(store, view, epoch),
        RefreshOutcome::Rejected { .. } => {
            let _ = store.wipe_all();
        }
        RefreshOutcome::Transient { .. } => {}
    }
}

/// SR-C44 (D2-03): revoke + delete the token, then keys and files of every scope (also when the revoke failed).
pub(crate) async fn logout_and_wipe<S: SecretStore, V: KeyVault>(
    auth: &AuthService<S>,
    store: &Store<V>,
) -> (Result<LogoutView, CommandError>, Result<(), StoreError>) {
    let result = auth.logout().await;
    (result, store.wipe_all())
}

/// App start (D2-03): the store follows the credential store. No token at all: wipe (P5/D8). Credential store
/// busy: everything stays closed (nothing deleted) until a refresh confirms the user.
pub(crate) fn start_store<S: SecretStore, V: KeyVault>(auth: &AuthService<S>, store: &Store<V>) {
    let _ = match auth.session_state() {
        Ok(state) => store.start(state.user_id.as_deref(), !state.stored),
        Err(_) => store.start(None, false),
    };
}

/// Revokes and deletes the session, then clears the web view's browsing data (cache, cookies,
/// localStorage, IndexedDB; SR-C44). The page wipes its own state as well.
#[tauri::command]
pub async fn auth_logout<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<LogoutView, CommandError> {
    guard(&webview)?;
    no_args(request.body())?;
    let (result, wiped) = logout_and_wipe(&state.auth, &state.store).await;
    let cleared = webview.clear_all_browsing_data();
    let view = result?;
    cleared.map_err(|_| CommandError::new(ErrorCode::Store))?;
    wiped.map_err(|_| CommandError::new(ErrorCode::Store))?;
    Ok(view)
}

#[tauri::command(async)]
pub fn open_external<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let args: OpenExternalArgs = parse_args(request.body())?;
    let url = external::validate(&args.url, &state.links).map_err(|error| {
        CommandError::new(match error {
            LinkError::Invalid => ErrorCode::InvalidInput,
            LinkError::NotAllowed => ErrorCode::NotAllowed,
        })
    })?;
    opener::open(url.as_str()).map_err(|_| CommandError::new(ErrorCode::NotAllowed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn args_are_bounded_typed_and_strict() {
        let ok = InvokeBody::Json(json!({"email": "a@b.c", "password": "p"}));
        assert!(parse_args::<LoginArgs>(&ok).is_ok());

        let extra = InvokeBody::Json(json!({"email": "a@b.c", "password": "p", "origin": "https://evil"}));
        assert_eq!(
            parse_args::<LoginArgs>(&extra).err(),
            Some(CommandError::new(ErrorCode::InvalidInput))
        );

        let big = InvokeBody::Json(json!({"email": "a@b.c", "password": "p".repeat(MAX_ARGS_BYTES)}));
        assert_eq!(
            parse_args::<LoginArgs>(&big).err(),
            Some(CommandError::new(ErrorCode::InvalidInput))
        );

        let raw = InvokeBody::Raw(b"{\"url\":\"https://github.com\"}".to_vec());
        assert!(
            parse_args::<OpenExternalArgs>(&raw).is_err(),
            "raw bodies are not accepted"
        );

        assert!(parse_args::<OpenExternalArgs>(&InvokeBody::Json(json!({"url": 5}))).is_err());
        assert!(parse_args::<OpenExternalArgs>(&InvokeBody::Json(json!([]))).is_err());
    }

    #[test]
    fn commands_without_arguments_refuse_arguments() {
        assert!(no_args(&InvokeBody::Json(json!({}))).is_ok());
        assert!(no_args(&InvokeBody::Json(serde_json::Value::Null)).is_ok());
        assert!(no_args(&InvokeBody::Json(json!({"refresh_token": "x"}))).is_err());
        assert!(no_args(&InvokeBody::Raw(vec![1, 2, 3])).is_err());
    }

    /// SR-C42: the capability file grants exactly the own D1 commands to the main window, locally.
    #[test]
    fn capabilities_are_the_d1_allowlist() {
        let caps: serde_json::Value = serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        assert_eq!(caps["identifier"], "main");
        assert_eq!(caps["local"], true);
        assert_eq!(caps["windows"], json!(["main"]));
        assert_eq!(caps["webviews"], json!(["main"]));
        assert!(caps.get("remote").is_none(), "no remote URL gets IPC");
        let mut permissions: Vec<&str> = caps["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap())
            .collect();
        permissions.sort_unstable();
        assert_eq!(
            permissions,
            vec![
                "allow-app-info",
                "allow-auth-login",
                "allow-auth-logout",
                "allow-auth-refresh",
                "allow-auth-session",
                "allow-open-external",
                "allow-store-clear-records",
                "allow-store-delete-meta",
                "allow-store-delete-operations",
                "allow-store-delete-records",
                "allow-store-get-meta",
                "allow-store-list-records",
                "allow-store-list-scopes",
                "allow-store-load-operations",
                "allow-store-put-operations",
                "allow-store-put-records",
                "allow-store-set-meta",
                "allow-store-wipe-all",
                "allow-store-wipe-scope",
            ]
        );
        // Every command of build.rs has its permission and nothing else is granted.
        let build = include_str!("../build.rs");
        let start = build.find("const COMMANDS").unwrap();
        let end = start + build[start..].find("];").unwrap();
        let mut commands: Vec<String> = build[start..end]
            .lines()
            .filter_map(|line| line.trim().strip_prefix('"')?.strip_suffix("\",").map(str::to_string))
            .map(|name| format!("allow-{}", name.replace('_', "-")))
            .collect();
        commands.sort_unstable();
        assert_eq!(commands, permissions);
        let dir: Vec<_> = std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(dir, vec!["main.json"], "one capability file only");
    }

    /// SR-C42: base configuration flags.
    #[test]
    fn tauri_config_hardening() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let app = &config["app"];
        assert_eq!(app["withGlobalTauri"], false);
        assert_eq!(app["security"]["freezePrototype"], true);
        assert_eq!(app["security"]["capabilities"], json!(["main"]));
        assert_eq!(app["security"]["assetProtocol"]["enable"], false);
        assert!(app["security"].get("dangerousDisableAssetCspModification").is_none());
        assert!(app["security"].get("pattern").is_none());
        let windows = app["windows"].as_array().unwrap();
        assert_eq!(windows.len(), 1);
        let main = &windows[0];
        assert_eq!(main["label"], "main");
        assert_eq!(
            main["useHttpsScheme"], true,
            "D1 decision, permanent (origin https://tauri.localhost)"
        );
        assert_eq!(main["create"], false, "created in Rust with the navigation handlers");
        assert_eq!(main["browserExtensionsEnabled"], false);
        assert!(main.get("devtools").is_none() || main["devtools"] == false);
        assert!(main.get("url").is_none(), "the window loads the bundled app only");
        let manifest = include_str!("../Cargo.toml");
        assert!(!manifest.contains("\"devtools\""), "no devtools feature in release");
        let plugins: Vec<&str> = manifest
            .lines()
            .filter(|line| line.trim_start().starts_with("tauri-plugin-"))
            .collect();
        assert_eq!(plugins.len(), 1, "D1: single-instance is the only plugin");
        assert!(
            plugins[0].starts_with("tauri-plugin-single-instance = { version = \"="),
            "pinned exactly"
        );
        assert_eq!(config["bundle"]["windows"]["nsis"]["installMode"], "currentUser");
    }
}
