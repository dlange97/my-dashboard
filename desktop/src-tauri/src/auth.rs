//! Desktop session in Rust (D0 2.1, SR-C44, REV-D1, W10 / SR-C27f, P5/D8).
//!
//! - Login, refresh and logout are sent by Rust with `X-Client-Type: desktop`; tokens travel in the body.
//! - The refresh token lives ONLY in the OS credential store and never crosses IPC. The access token is
//!   returned to the web view (memory only there) and kept by Rust only as the result of the last refresh.
//! - Refresh is single-flight: the backend has no grace period for a reused token (K1), so two refreshes
//!   at once would revoke the family. A caller that waited while another refresh finished gets that result.
//! - Outcomes as in mobile (REV-D1): `ok` / `rejected` (definitive; the stored token is deleted) /
//!   `transient` (nothing is deleted).
//! - As on the web (L2W-02, L3-01): only a 401 is the auth server's decision that the session is over. Any
//!   other status (a proxy or WAF 403, a 404 of a wrong deployment, a redirect, 408, 429, 5xx), a network
//!   error or a busy credential store is `transient`. A 200 this client cannot use still ends it (D1-06).
//! - Errors are codes only. Server texts, tokens and passwords never reach the web view or a log.

use std::fmt;
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::config::ApiOrigin;
use crate::http::{read_limited, HttpResponse, TransportError, MAX_RESPONSE_BYTES};
use crate::secret_store::{SecretStore, StoreError};

pub const CLIENT_TYPE_HEADER: &str = "X-Client-Type";
/// Client type of this app (backend `SessionClientType::Desktop`, SR-C27a).
pub const CLIENT_TYPE_DESKTOP: &str = "desktop";

const LOGIN_PATH: &str = "/auth/login";
const REFRESH_PATH: &str = "/auth/token/refresh";
const LOGOUT_PATH: &str = "/auth/logout";

/// Input limits (SEC-18, D0 2.1).
pub const MAX_EMAIL_CHARS: usize = 254;
pub const MAX_PASSWORD_CHARS: usize = 256;
/// Bounds of what the server may hand us (a longer value is a broken contract, not stored).
const MAX_ACCESS_TOKEN_BYTES: usize = 8 * 1024;
const MAX_REFRESH_TOKEN_BYTES: usize = 1024;
const MAX_TIMESTAMP_BYTES: usize = 40;

// ── Results sent to the web view ────────────────────────────────────────────

/// Error of a command: a code, optionally `retryAfter` (seconds). Never a server text.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    pub code: ErrorCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after: Option<u64>,
}

impl CommandError {
    pub const fn new(code: ErrorCode) -> Self {
        Self {
            code,
            retry_after: None,
        }
    }
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// Arguments missing, unknown, too long or malformed.
    InvalidInput,
    InvalidCredentials,
    RateLimited,
    Network,
    Timeout,
    /// 5xx.
    Server,
    /// The server answered something this client cannot use (e.g. no tokens: backend without the
    /// desktop client type), a body over the limit, or an unexpected status.
    ServerContract,
    /// The OS credential store failed.
    Store,
    /// The caller is not the main window on the local origin.
    Forbidden,
    /// open_external: the URL is not allowed.
    NotAllowed,
    /// auth_login: a session is stored; `auth_logout` first (D1-05: no silent account switch).
    SessionActive,
    /// Offline store: no session for this user, or the instance is not confirmed for it (D2, SR-C46).
    ScopeClosed,
    /// Offline store: a limit was reached (queue 5000, scope size, number of scopes).
    StoreFull,
}

/// Stable 401 codes of the refresh endpoint (W10, SR-C27f). Anything else from the server is `None`.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RefreshCode {
    RefreshMissing,
    RefreshInvalid,
    RefreshExpired,
    RefreshRevoked,
    RefreshReused,
    AccountInactive,
    ClientTypeMismatch,
    /// Local: the rotated token could not be stored, so the session cannot continue.
    StoreFailed,
}

impl RefreshCode {
    pub fn from_server(code: &str) -> Option<Self> {
        match code {
            "refresh_missing" => Some(Self::RefreshMissing),
            "refresh_invalid" => Some(Self::RefreshInvalid),
            "refresh_expired" => Some(Self::RefreshExpired),
            "refresh_revoked" => Some(Self::RefreshRevoked),
            "refresh_reused" => Some(Self::RefreshReused),
            "account_inactive" => Some(Self::AccountInactive),
            "client_type_mismatch" => Some(Self::ClientTypeMismatch),
            _ => None,
        }
    }
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TransientReason {
    Network,
    Timeout,
    RateLimited,
    Server,
    Store,
}

/// What the web view gets after a login or a successful refresh. `Debug` redacts the token.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub user: Value,
    pub access_token: String,
    pub refresh_expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instances: Option<Value>,
    /// `user.id` (a UUID), kept next to the token in the credential store (I-5). Already in `user`.
    #[serde(skip)]
    pub user_id: String,
    /// `user.instances` of the response (UUIDs only): the membership the offline store trusts (SR-C46).
    #[serde(skip)]
    pub instance_ids: Option<Vec<String>>,
}

impl fmt::Debug for SessionView {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SessionView")
            .field("access_token", &"<redacted>")
            .field("refresh_expires_at", &self.refresh_expires_at)
            .finish_non_exhaustive()
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum RefreshOutcome {
    #[serde(rename = "ok")]
    Ok(SessionView),
    /// Definitive: the session is over, the stored token was deleted. `code` = None: not known.
    #[serde(rename = "rejected")]
    Rejected { code: Option<RefreshCode> },
    /// Temporary: the session stays, the app keeps running offline on the stored profile.
    #[serde(rename = "transient", rename_all = "camelCase")]
    Transient {
        reason: TransientReason,
        #[serde(skip_serializing_if = "Option::is_none")]
        retry_after: Option<u64>,
    },
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LogoutView {
    /// The server confirmed the revocation (false: offline or error; the local token is gone anyway).
    pub revoked: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionState {
    /// A refresh token is stored for this API origin (says nothing about its validity).
    pub stored: bool,
    /// I-5: the user the stored token belongs to. `None`: no token, or an entry written before D2 (until the
    /// next successful refresh rewrites it).
    pub user_id: Option<String>,
}

// ── The credential: user id + refresh token in ONE entry (written atomically) ──

const CREDENTIAL_PREFIX: &str = "mds1\n";

/// `mds1\n<userId>\n<refresh>`. One entry, so the user and the token can never disagree after a crash.
fn encode_credential(user_id: &str, refresh: &str) -> Zeroizing<String> {
    Zeroizing::new(format!("{CREDENTIAL_PREFIX}{user_id}\n{refresh}"))
}

/// The stored credential: (user id, refresh token). A D1 entry (the bare token) has no user id.
fn decode_credential(value: &str) -> (Option<String>, Zeroizing<String>) {
    if let Some((user, token)) = value
        .strip_prefix(CREDENTIAL_PREFIX)
        .and_then(|rest| rest.split_once('\n'))
    {
        if crate::store::is_uuid(user) {
            return (Some(user.to_string()), Zeroizing::new(token.to_string()));
        }
    }
    // D1 entry (or anything else): the whole value is the token; the server decides whether it is valid.
    (None, Zeroizing::new(value.to_string()))
}

// ── Input ───────────────────────────────────────────────────────────────────

/// Arguments of `auth_login`. Unknown fields are refused; the password is wiped on drop.
#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(deny_unknown_fields)]
pub struct LoginArgs {
    pub email: String,
    pub password: String,
}

impl LoginArgs {
    /// SEC-18: e-mail 1..=254 characters with an `@`, password 1..=256 characters, no control characters
    /// in the e-mail. Only the lengths and the shape are checked here; the server decides the rest.
    pub fn validate(&self) -> Result<(), CommandError> {
        let email = self.email.as_str();
        let email_chars = email.chars().count();
        let email_ok = (3..=MAX_EMAIL_CHARS).contains(&email_chars)
            && email.contains('@')
            && !email.chars().any(|c| c.is_control() || c.is_whitespace());
        let password_chars = self.password.chars().count();
        let password_ok = (1..=MAX_PASSWORD_CHARS).contains(&password_chars) && !self.password.contains('\0');
        if email_ok && password_ok {
            Ok(())
        } else {
            Err(CommandError::new(ErrorCode::InvalidInput))
        }
    }
}

// ── Server bodies ───────────────────────────────────────────────────────────

/// Login / refresh response of a token client: `{ user, token, refresh_token, refreshExpiresAt }`.
#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct SessionBody {
    #[zeroize(skip)]
    user: Value,
    #[serde(default)]
    token: Option<String>,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default, rename = "refreshExpiresAt")]
    refresh_expires_at: Option<String>,
    #[zeroize(skip)]
    #[serde(default)]
    instances: Option<Value>,
}

#[derive(Deserialize)]
struct ProblemBody {
    #[serde(default)]
    code: Option<String>,
}

#[derive(Serialize)]
struct LoginRequest<'a> {
    email: &'a str,
    password: &'a str,
}

#[derive(Serialize)]
struct RefreshRequest<'a> {
    refresh_token: &'a str,
}

/// Tokens are opaque printable ASCII (JWT / random hex); anything else is not stored.
fn token_ok(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && value.bytes().all(|b| b.is_ascii_graphic())
}

/// `refreshExpiresAt`: ISO 8601 UTC from the server (`2027-01-23T10:00:00Z`). Shape check only.
fn timestamp_ok(value: &str) -> bool {
    value.len() <= MAX_TIMESTAMP_BYTES
        && value.len() >= 20
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'-' | b':' | b'T' | b'Z' | b'.' | b'+'))
}

/// Validated pieces of a session body. `None`: the body is not a token-client session.
fn session_from(body: &[u8]) -> Option<(SessionView, Zeroizing<String>)> {
    let parsed: SessionBody = serde_json::from_slice(body).ok()?;
    if !parsed.user.is_object() {
        return None;
    }
    let access = parsed
        .token
        .as_deref()
        .filter(|t| token_ok(t, MAX_ACCESS_TOKEN_BYTES))?;
    let refresh = parsed
        .refresh_token
        .as_deref()
        .filter(|t| token_ok(t, MAX_REFRESH_TOKEN_BYTES))?;
    let refresh_expires_at = parsed
        .refresh_expires_at
        .as_deref()
        .filter(|t| timestamp_ok(t))
        .map(str::to_string);
    let instances = parsed.instances.clone().filter(Value::is_array);
    // I-5 / SR-C46: a session without a user id cannot own offline data: not a usable session.
    let user_id = parsed
        .user
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| crate::store::is_uuid(id))?
        .to_string();
    let instance_ids = parsed.user.get("instances").and_then(Value::as_array).map(|list| {
        list.iter()
            .filter_map(Value::as_str)
            .filter(|id| crate::store::is_uuid(id))
            .take(crate::store::MAX_MEMBERSHIPS)
            .map(str::to_string)
            .collect()
    });
    Some((
        SessionView {
            user: parsed.user.clone(),
            access_token: access.to_string(),
            refresh_expires_at,
            instances,
            user_id,
            instance_ids,
        },
        Zeroizing::new(refresh.to_string()),
    ))
}

fn problem_code(body: &[u8]) -> Option<String> {
    serde_json::from_slice::<ProblemBody>(body).ok().and_then(|p| p.code)
}

fn json_body<T: Serialize>(value: &T) -> Result<Zeroizing<Vec<u8>>, CommandError> {
    serde_json::to_vec(value)
        .map(Zeroizing::new)
        .map_err(|_| CommandError::new(ErrorCode::InvalidInput))
}

// ── Service ─────────────────────────────────────────────────────────────────

#[derive(Default)]
struct Flight {
    /// When the last refresh finished and what it returned (handed to callers that waited for it).
    completed_at: Option<Instant>,
    last: Option<RefreshOutcome>,
}

pub struct AuthService<S: SecretStore> {
    http: reqwest::Client,
    origin: ApiOrigin,
    client_type: &'static str,
    store: S,
    /// Serialises login, refresh and logout (single flight).
    flight: Mutex<Flight>,
}

impl<S: SecretStore> AuthService<S> {
    pub fn new(origin: ApiOrigin, http: reqwest::Client, store: S) -> Self {
        Self::with_client_type(origin, http, store, CLIENT_TYPE_DESKTOP)
    }

    /// Tests only pick another client type (to talk to a backend that does not know `desktop` yet).
    pub(crate) fn with_client_type(
        origin: ApiOrigin,
        http: reqwest::Client,
        store: S,
        client_type: &'static str,
    ) -> Self {
        Self {
            http,
            origin,
            client_type,
            store,
            flight: Mutex::new(Flight::default()),
        }
    }

    pub fn origin(&self) -> &ApiOrigin {
        &self.origin
    }

    #[cfg(test)]
    pub(crate) fn store(&self) -> &S {
        &self.store
    }

    pub fn session_state(&self) -> Result<SessionState, CommandError> {
        match self.store.get() {
            Ok(value) => Ok(SessionState {
                stored: value.is_some(),
                user_id: value.and_then(|value| decode_credential(&value).0),
            }),
            Err(StoreError::Unavailable) => Err(CommandError::new(ErrorCode::Store)),
        }
    }

    /// Keeps the user id with the token (one write, I-5).
    fn keep(&self, user_id: &str, refresh: &str) -> Result<(), StoreError> {
        self.store.set(&encode_credential(user_id, refresh))
    }

    async fn post(&self, path: &'static str, body: Zeroizing<Vec<u8>>) -> Result<HttpResponse, TransportError> {
        let response = self
            .http
            .post(self.origin.endpoint(path))
            .header(CLIENT_TYPE_HEADER, self.client_type)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .header(reqwest::header::ACCEPT, "application/json")
            // reqwest takes its own copy of the body (not zeroized; freed after sending). Ours is wiped.
            .body(body.to_vec())
            .send()
            .await?;
        read_limited(response, MAX_RESPONSE_BYTES).await
    }

    /// POST /auth/login. Refused with `session_active` while a session is stored (D1-05): nothing is sent and
    /// nothing is revoked, so a script in the page cannot switch the account without a visible `auth_logout`.
    /// A credential store that cannot be read fails closed (`store`).
    pub async fn login(&self, args: LoginArgs) -> Result<SessionView, CommandError> {
        args.validate()?;
        let body = json_body(&LoginRequest {
            email: &args.email,
            password: &args.password,
        })?;
        drop(args);

        let mut flight = self.flight.lock().await;
        match self.store.get() {
            Ok(None) => {}
            Ok(Some(_)) => return Err(CommandError::new(ErrorCode::SessionActive)),
            Err(StoreError::Unavailable) => return Err(CommandError::new(ErrorCode::Store)),
        }
        *flight = Flight::default();

        let response = self.post(LOGIN_PATH, body).await.map_err(transport_error)?;
        match response.status {
            200 => {
                let (view, refresh) =
                    session_from(&response.body).ok_or(CommandError::new(ErrorCode::ServerContract))?;
                if self.keep(&view.user_id, &refresh).is_err() {
                    // D1-06: the server holds a session nobody can use: end it before failing.
                    let _ = self.revoke(&refresh).await;
                    return Err(CommandError::new(ErrorCode::Store));
                }
                Ok(view)
            }
            400 | 401 | 403 | 422 => Err(CommandError::new(ErrorCode::InvalidCredentials)),
            408 => Err(CommandError::new(ErrorCode::Timeout)),
            429 => Err(CommandError {
                code: ErrorCode::RateLimited,
                retry_after: response.retry_after,
            }),
            500..=599 => Err(CommandError::new(ErrorCode::Server)),
            _ => Err(CommandError::new(ErrorCode::ServerContract)),
        }
    }

    /// Single-flight refresh. Concurrent callers share one POST.
    pub async fn refresh(&self) -> RefreshOutcome {
        let requested_at = Instant::now();
        let mut flight = self.flight.lock().await;
        if let (Some(completed_at), Some(last)) = (flight.completed_at, flight.last.as_ref()) {
            if completed_at >= requested_at {
                return last.clone();
            }
        }
        let outcome = self.refresh_now().await;
        flight.completed_at = Some(Instant::now());
        flight.last = Some(outcome.clone());
        outcome
    }

    async fn refresh_now(&self) -> RefreshOutcome {
        let (stored_user, token) = match self.store.get() {
            Ok(Some(value)) => decode_credential(&value),
            // P5/D8: a token client without a token has no session: always a wipe.
            Ok(None) => {
                return RefreshOutcome::Rejected {
                    code: Some(RefreshCode::RefreshMissing),
                }
            }
            Err(StoreError::Unavailable) => {
                return RefreshOutcome::Transient {
                    reason: TransientReason::Store,
                    retry_after: None,
                }
            }
        };
        let body = match json_body(&RefreshRequest { refresh_token: &token }) {
            Ok(body) => body,
            Err(_) => return self.reject(None),
        };

        let response = match self.post(REFRESH_PATH, body).await {
            Ok(response) => response,
            Err(TransportError::Timeout) => return transient(TransientReason::Timeout, None),
            Err(TransportError::Network) => return transient(TransientReason::Network, None),
            // An oversized 200 is not a usable session; the token may have been rotated: start over.
            // D1-06: logout with the token we sent revokes its family, rotated or not (backend: revoke by
            // family), so no session the client cannot use stays valid.
            Err(TransportError::TooLarge(200)) => return self.reject_and_revoke(&token, None).await,
            Err(TransportError::TooLarge(401)) => return self.reject(None),
            // E.g. a big block page of a proxy: not the auth server's decision about the session.
            Err(TransportError::TooLarge(_)) => return transient(TransientReason::Server, None),
        };

        match response.status {
            200 => match session_from(&response.body) {
                // I-5: the token belongs to one user; another user id in the answer is a broken contract.
                Some((view, refresh)) if stored_user.as_deref().is_some_and(|user| user != view.user_id) => {
                    self.reject_and_revoke(&refresh, None).await
                }
                Some((view, refresh)) => match self.keep(&view.user_id, &refresh) {
                    Ok(()) => RefreshOutcome::Ok(view),
                    // The old token is spent (rotated) and the new one could not be kept: D1-06, end it.
                    Err(_) => self.reject_and_revoke(&refresh, Some(RefreshCode::StoreFailed)).await,
                },
                None => self.reject_and_revoke(&token, None).await,
            },
            401 => {
                let code = problem_code(&response.body)
                    .as_deref()
                    .and_then(RefreshCode::from_server);
                self.reject(code)
            }
            408 => transient(TransientReason::Timeout, response.retry_after),
            429 => transient(TransientReason::RateLimited, response.retry_after),
            // L3-01: everything else (other 4xx whatever its body says, 5xx, a redirect, which is never
            // followed) keeps the session and the unsent offline work.
            _ => transient(TransientReason::Server, response.retry_after),
        }
    }

    /// Definitive end of the session: the stored token goes (also for `refresh_expired`: it is useless).
    fn reject(&self, code: Option<RefreshCode>) -> RefreshOutcome {
        let _ = self.store.delete();
        RefreshOutcome::Rejected { code }
    }

    /// `reject` plus a best-effort server revoke of `token` (D1-06). The local token goes first.
    async fn reject_and_revoke(&self, token: &str, code: Option<RefreshCode>) -> RefreshOutcome {
        let outcome = self.reject(code);
        let _ = self.revoke(token).await;
        outcome
    }

    async fn revoke(&self, token: &str) -> bool {
        let Ok(body) = json_body(&RefreshRequest { refresh_token: token }) else {
            return false;
        };
        matches!(self.post(LOGOUT_PATH, body).await, Ok(r) if (200..300).contains(&r.status))
    }

    /// Deletes the local token first (always), then asks the server to revoke the family (best effort).
    pub async fn logout(&self) -> Result<LogoutView, CommandError> {
        let mut flight = self.flight.lock().await;
        *flight = Flight::default();
        let token = self.store.get().ok().flatten().map(|value| decode_credential(&value).1);
        let deleted = self.store.delete();
        let revoked = match token {
            Some(token) => self.revoke(&token).await,
            None => false,
        };
        deleted.map_err(|_| CommandError::new(ErrorCode::Store))?;
        Ok(LogoutView { revoked })
    }
}

fn transient(reason: TransientReason, retry_after: Option<u64>) -> RefreshOutcome {
    RefreshOutcome::Transient { reason, retry_after }
}

fn transport_error(error: TransportError) -> CommandError {
    CommandError::new(match error {
        TransportError::Network => ErrorCode::Network,
        TransportError::Timeout => ErrorCode::Timeout,
        TransportError::TooLarge(_) => ErrorCode::ServerContract,
    })
}

#[cfg(test)]
mod tests;
