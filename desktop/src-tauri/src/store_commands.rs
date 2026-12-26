//! IPC commands of the offline store (D2; SR-C43, SR-C46). One narrow command per StoragePort method of
//! `packages/sync-core`, no generic query. Each command:
//! - checks the caller (`guard`: the `main` web view on the app's own origin);
//! - reads typed arguments (`deny_unknown_fields`, UUID scopes, at most 4 MiB);
//! - answers with data of the named scope of the session user only, or with a code. Never a key, a path or a
//!   file name.

use serde::Deserialize;
use serde_json::Value;
use tauri::ipc::Request;
use tauri::{Runtime, State, Webview};

use crate::auth::{CommandError, ErrorCode};
use crate::commands::{guard, no_args, parse_args_limited, AppState};
use crate::store::{MetaValue, Scope, StoreError};

/// Upper bound of the arguments of one store command (a page of records from the change feed).
pub const MAX_STORE_ARGS_BYTES: usize = 4 * 1024 * 1024;

fn store_error(error: StoreError) -> CommandError {
    CommandError::new(match error {
        StoreError::Invalid => ErrorCode::InvalidInput,
        StoreError::Closed => ErrorCode::ScopeClosed,
        StoreError::Full => ErrorCode::StoreFull,
        StoreError::Unavailable => ErrorCode::Store,
    })
}

fn args<T: serde::de::DeserializeOwned>(request: &Request<'_>) -> Result<T, CommandError> {
    parse_args_limited(request.body(), MAX_STORE_ARGS_BYTES)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScopeArgs {
    pub scope: Scope,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationsArgs {
    pub scope: Scope,
    pub ops: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct OperationIdsArgs {
    pub scope: Scope,
    pub op_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MetaKeyArgs {
    pub scope: Scope,
    pub key: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetMetaArgs {
    pub scope: Scope,
    pub key: String,
    pub value: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecordsArgs {
    pub scope: Scope,
    pub records: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecordIdsArgs {
    pub scope: Scope,
    pub ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WipeScopeArgs {
    pub scope: Scope,
    /// 403 of the instance: keep it closed until the server lists it again.
    #[serde(default)]
    pub forbidden: bool,
}

#[tauri::command(async)]
pub fn store_load_operations<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Vec<Value>, CommandError> {
    guard(&webview)?;
    let a: ScopeArgs = args(&request)?;
    state.store.load_operations(&a.scope).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_put_operations<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: OperationsArgs = args(&request)?;
    state.store.put_operations(&a.scope, a.ops).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_delete_operations<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: OperationIdsArgs = args(&request)?;
    state.store.delete_operations(&a.scope, &a.op_ids).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_get_meta<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<MetaValue, CommandError> {
    guard(&webview)?;
    let a: MetaKeyArgs = args(&request)?;
    state.store.get_meta(&a.scope, &a.key).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_set_meta<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: SetMetaArgs = args(&request)?;
    state.store.set_meta(&a.scope, &a.key, a.value).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_delete_meta<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: MetaKeyArgs = args(&request)?;
    state.store.delete_meta(&a.scope, &a.key).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_put_records<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: RecordsArgs = args(&request)?;
    state.store.put_records(&a.scope, a.records).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_delete_records<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: RecordIdsArgs = args(&request)?;
    state.store.delete_records(&a.scope, &a.ids).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_list_records<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Vec<Value>, CommandError> {
    guard(&webview)?;
    let a: ScopeArgs = args(&request)?;
    state.store.list_records(&a.scope).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_clear_records<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: ScopeArgs = args(&request)?;
    state.store.clear_records(&a.scope).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_wipe_scope<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    let a: WipeScopeArgs = args(&request)?;
    state.store.wipe_scope(&a.scope, a.forbidden).map_err(store_error)
}

#[tauri::command(async)]
pub fn store_list_scopes<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Vec<Scope>, CommandError> {
    guard(&webview)?;
    no_args(request.body())?;
    state.store.list_scopes().map_err(store_error)
}

/// Explicit sign-out or forced logout seen by the page (Rust also wipes on its own: logout, rejected refresh).
#[tauri::command(async)]
pub fn store_wipe_all<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    guard(&webview)?;
    no_args(request.body())?;
    state.store.wipe_all().map_err(store_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::parse_args;
    use serde_json::json;
    use tauri::ipc::InvokeBody;

    const SCOPE: &str =
        r#"{"userId":"0b6f3a52-6f0e-4c1b-9a51-6d1c2a4e7f10","instanceId":"11111111-2222-4333-8444-555555555555"}"#;

    fn scope() -> Value {
        serde_json::from_str(SCOPE).unwrap()
    }

    fn body(value: Value) -> InvokeBody {
        InvokeBody::Json(value)
    }

    #[test]
    fn scope_arguments_are_typed_and_strict() {
        assert!(parse_args_limited::<ScopeArgs>(&body(json!({"scope": scope()})), MAX_STORE_ARGS_BYTES).is_ok());
        // Unknown fields, at the top and inside the scope (no path, no key, no other user's flag).
        let extra = json!({"scope": scope(), "path": "C:/x"});
        assert!(parse_args_limited::<ScopeArgs>(&body(extra), MAX_STORE_ARGS_BYTES).is_err());
        let mut inner = scope();
        inner["key"] = json!("00");
        assert!(parse_args_limited::<ScopeArgs>(&body(json!({"scope": inner})), MAX_STORE_ARGS_BYTES).is_err());
        assert!(parse_args_limited::<ScopeArgs>(&body(json!({})), MAX_STORE_ARGS_BYTES).is_err());
        assert!(
            parse_args_limited::<ScopeArgs>(&InvokeBody::Raw(SCOPE.as_bytes().to_vec()), MAX_STORE_ARGS_BYTES).is_err()
        );
        // The store validates the UUIDs (store::tests); camelCase only.
        let snake = json!({"scope": {"user_id": "a", "instance_id": "b"}});
        assert!(parse_args_limited::<ScopeArgs>(&body(snake), MAX_STORE_ARGS_BYTES).is_err());
    }

    #[test]
    fn store_arguments_are_bounded() {
        let big = json!({"scope": scope(), "records": [{"id": "r", "data": "x".repeat(MAX_STORE_ARGS_BYTES)}]});
        assert!(parse_args_limited::<RecordsArgs>(&body(big), MAX_STORE_ARGS_BYTES).is_err());
        let ok = json!({"scope": scope(), "records": [{"id": "r", "data": "x".repeat(32 * 1024)}]});
        assert!(parse_args_limited::<RecordsArgs>(&body(ok.clone()), MAX_STORE_ARGS_BYTES).is_ok());
        // The 16 KiB bound of the other commands is unchanged.
        assert!(parse_args::<RecordsArgs>(&body(ok)).is_err());
    }

    #[test]
    fn wipe_scope_flag_is_optional_and_typed() {
        let a: WipeScopeArgs = parse_args_limited(&body(json!({"scope": scope()})), MAX_STORE_ARGS_BYTES).unwrap();
        assert!(!a.forbidden);
        let b: WipeScopeArgs = parse_args_limited(
            &body(json!({"scope": scope(), "forbidden": true})),
            MAX_STORE_ARGS_BYTES,
        )
        .unwrap();
        assert!(b.forbidden);
        assert!(parse_args_limited::<WipeScopeArgs>(
            &body(json!({"scope": scope(), "forbidden": "yes"})),
            MAX_STORE_ARGS_BYTES
        )
        .is_err());
    }

    #[test]
    fn errors_are_codes() {
        let closed = serde_json::to_value(store_error(StoreError::Closed)).unwrap();
        assert_eq!(closed, json!({"code": "scope_closed"}));
        assert_eq!(
            serde_json::to_value(store_error(StoreError::Full)).unwrap(),
            json!({"code": "store_full"})
        );
        assert_eq!(
            serde_json::to_value(store_error(StoreError::Invalid)).unwrap(),
            json!({"code": "invalid_input"})
        );
        assert_eq!(
            serde_json::to_value(store_error(StoreError::Unavailable)).unwrap(),
            json!({"code": "store"})
        );
    }
}
