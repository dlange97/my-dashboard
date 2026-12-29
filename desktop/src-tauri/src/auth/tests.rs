//! Session tests against a mock server (wiremock). No real credential store, no real backend
//! (except the `#[ignore]` live test at the end).

use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use wiremock::matchers::{body_json, header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;
use crate::config::ApiOrigin;
use crate::secret_store::MemoryStore;

const ACCESS: &str = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln";
const EXPIRES: &str = "2027-01-23T10:00:00Z";
const USER_ID: &str = "0b6f3a52-6f0e-4c1b-9a51-6d1c2a4e7f10";

/// The refresh token kept in the credential (I-5 format `mds1\n<user>\n<token>`, or a bare D1 token).
fn stored(auth: &AuthService<MemoryStore>) -> Option<String> {
    auth.store().peek().map(|value| decode_credential(&value).1.to_string())
}

fn origin(server: &MockServer) -> ApiOrigin {
    ApiOrigin::parse(&server.uri(), true).expect("mock origin")
}

fn service(server: &MockServer, store: MemoryStore) -> AuthService<MemoryStore> {
    let origin = origin(server);
    let http = crate::http::client(&origin).expect("client");
    AuthService::new(origin, http, store)
}

fn session_json(refresh: &str) -> serde_json::Value {
    json!({
        "user": { "id": USER_ID, "email": "a@example.com", "permissions": ["notes.view"] },
        "token": ACCESS,
        "refresh_token": refresh,
        "refreshExpiresAt": EXPIRES,
    })
}

fn login_args(email: &str, password: &str) -> LoginArgs {
    LoginArgs {
        email: email.to_string(),
        password: password.to_string(),
    }
}

fn rejected_code(outcome: &RefreshOutcome) -> Option<Option<RefreshCode>> {
    match outcome {
        RefreshOutcome::Rejected { code } => Some(*code),
        _ => None,
    }
}

// ── Input validation ────────────────────────────────────────────────────────

#[test]
fn login_args_limits() {
    let local = "a".repeat(MAX_EMAIL_CHARS - "@x.io".len());
    assert!(login_args(&format!("{local}@x.io"), "p").validate().is_ok());
    assert!(
        login_args(&format!("{local}a@x.io"), "p").validate().is_err(),
        "255 characters"
    );
    assert!(login_args("a@b.c", &"p".repeat(MAX_PASSWORD_CHARS)).validate().is_ok());
    assert!(login_args("a@b.c", &"p".repeat(MAX_PASSWORD_CHARS + 1))
        .validate()
        .is_err());
    // Characters, not bytes: 256 two-byte characters are fine.
    assert!(login_args("a@b.c", &"ż".repeat(MAX_PASSWORD_CHARS)).validate().is_ok());
    for bad_email in ["", "ab", "no-at-sign", "a b@c.d", "a@b.c\n", "a\u{0}@b.c"] {
        assert!(login_args(bad_email, "p").validate().is_err(), "{bad_email:?}");
    }
    assert!(login_args("a@b.c", "").validate().is_err());
    assert!(login_args("a@b.c", "p\0").validate().is_err());
}

#[test]
fn login_args_refuse_unknown_and_missing_fields() {
    assert!(serde_json::from_value::<LoginArgs>(json!({"email": "a@b.c", "password": "p"})).is_ok());
    assert!(serde_json::from_value::<LoginArgs>(
        json!({"email": "a@b.c", "password": "p", "apiOrigin": "https://evil"})
    )
    .is_err());
    assert!(serde_json::from_value::<LoginArgs>(json!({"email": "a@b.c"})).is_err());
    assert!(serde_json::from_value::<LoginArgs>(json!({"email": 1, "password": "p"})).is_err());
}

#[test]
fn server_codes_map_to_the_w10_list_only() {
    let table = [
        ("refresh_missing", RefreshCode::RefreshMissing),
        ("refresh_invalid", RefreshCode::RefreshInvalid),
        ("refresh_expired", RefreshCode::RefreshExpired),
        ("refresh_revoked", RefreshCode::RefreshRevoked),
        ("refresh_reused", RefreshCode::RefreshReused),
        ("account_inactive", RefreshCode::AccountInactive),
        ("client_type_mismatch", RefreshCode::ClientTypeMismatch),
    ];
    for (code, expected) in table {
        assert_eq!(RefreshCode::from_server(code), Some(expected));
        assert_eq!(
            serde_json::to_value(expected).unwrap(),
            json!(code),
            "round trip of {code}"
        );
    }
    for unknown in ["", "REFRESH_REUSED", "refresh_reused ", "<script>", "store_failed"] {
        assert_eq!(RefreshCode::from_server(unknown), None, "{unknown:?}");
    }
}

#[test]
fn ipc_shapes() {
    let ok = RefreshOutcome::Ok(SessionView {
        user: json!({"id": USER_ID}),
        access_token: "a".into(),
        refresh_expires_at: Some(EXPIRES.into()),
        instances: None,
        user_id: USER_ID.into(),
        instance_ids: None,
    });
    assert_eq!(
        serde_json::to_value(&ok).unwrap(),
        json!({"outcome": "ok", "user": {"id": USER_ID}, "accessToken": "a", "refreshExpiresAt": EXPIRES})
    );
    assert_eq!(
        serde_json::to_value(RefreshOutcome::Rejected {
            code: Some(RefreshCode::RefreshReused)
        })
        .unwrap(),
        json!({"outcome": "rejected", "code": "refresh_reused"})
    );
    assert_eq!(
        serde_json::to_value(RefreshOutcome::Rejected { code: None }).unwrap(),
        json!({"outcome": "rejected", "code": null})
    );
    assert_eq!(
        serde_json::to_value(transient(TransientReason::RateLimited, Some(30))).unwrap(),
        json!({"outcome": "transient", "reason": "rate_limited", "retryAfter": 30})
    );
    assert_eq!(
        serde_json::to_value(CommandError {
            code: ErrorCode::RateLimited,
            retry_after: Some(5)
        })
        .unwrap(),
        json!({"code": "rate_limited", "retryAfter": 5})
    );
    assert_eq!(
        serde_json::to_value(CommandError::new(ErrorCode::ServerContract)).unwrap(),
        json!({"code": "server_contract"})
    );
    // Debug never prints the token.
    assert!(!format!("{ok:?}").contains("accessToken\": \"a"));
    assert!(format!("{ok:?}").contains("<redacted>"));
}

#[test]
fn session_body_validation() {
    assert!(session_from(&serde_json::to_vec(&session_json("r1")).unwrap()).is_some());
    let mut no_tokens = session_json("r1");
    no_tokens.as_object_mut().unwrap().remove("token");
    no_tokens.as_object_mut().unwrap().remove("refresh_token");
    assert!(
        session_from(&serde_json::to_vec(&no_tokens).unwrap()).is_none(),
        "web-shaped body"
    );
    let mut bad_refresh = session_json("r1");
    bad_refresh["refresh_token"] = json!("has space");
    assert!(session_from(&serde_json::to_vec(&bad_refresh).unwrap()).is_none());
    bad_refresh["refresh_token"] = json!("x".repeat(MAX_REFRESH_TOKEN_BYTES + 1));
    assert!(session_from(&serde_json::to_vec(&bad_refresh).unwrap()).is_none());
    let mut not_object = session_json("r1");
    not_object["user"] = json!(USER_ID);
    assert!(session_from(&serde_json::to_vec(&not_object).unwrap()).is_none());
    let mut bad_time = session_json("r1");
    bad_time["refreshExpiresAt"] = json!("tomorrow");
    let (view, _) = session_from(&serde_json::to_vec(&bad_time).unwrap()).unwrap();
    assert_eq!(
        view.refresh_expires_at, None,
        "a malformed expiry is dropped, not passed on"
    );
    assert!(session_from(b"not json").is_none());
}

// ── Login ───────────────────────────────────────────────────────────────────

#[tokio::test]
async fn login_stores_refresh_token_and_returns_access_only() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/auth/login"))
        .and(header("X-Client-Type", "desktop"))
        .and(body_json(json!({"email": "a@example.com", "password": "secret"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r1")))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::default());

    let view = auth.login(login_args("a@example.com", "secret")).await.unwrap();

    assert_eq!(view.access_token, ACCESS);
    assert_eq!(view.refresh_expires_at.as_deref(), Some(EXPIRES));
    assert_eq!(stored(&auth).as_deref(), Some("r1"));
    let ipc = serde_json::to_string(&view).unwrap();
    assert!(!ipc.contains("r1"), "the refresh token never crosses IPC");
    assert!(!ipc.contains("refresh_token"));
}

#[tokio::test]
async fn login_errors_are_codes() {
    let cases = [
        (
            ResponseTemplate::new(401).set_body_json(json!({"detail": "Invalid credentials."})),
            ErrorCode::InvalidCredentials,
            None,
        ),
        (
            ResponseTemplate::new(429).insert_header("Retry-After", "30"),
            ErrorCode::RateLimited,
            Some(30),
        ),
        (
            ResponseTemplate::new(503).set_body_string("<html>stack trace</html>"),
            ErrorCode::Server,
            None,
        ),
        (
            ResponseTemplate::new(302).insert_header("Location", "https://evil.example/"),
            ErrorCode::ServerContract,
            None,
        ),
        // Backend without the desktop client type: answers like web (no tokens in the body).
        (
            ResponseTemplate::new(200).set_body_json(json!({"user": {"id": USER_ID}, "refreshExpiresAt": EXPIRES})),
            ErrorCode::ServerContract,
            None,
        ),
    ];
    for (template, code, retry_after) in cases {
        let server = MockServer::start().await;
        Mock::given(path("/auth/login"))
            .respond_with(template)
            .mount(&server)
            .await;
        let auth = service(&server, MemoryStore::default());
        let error = auth.login(login_args("a@example.com", "secret")).await.unwrap_err();
        assert_eq!(error, CommandError { code, retry_after });
        assert_eq!(stored(&auth), None, "nothing stored for {code:?}");
    }
}

#[tokio::test]
async fn login_rejects_invalid_input_without_a_request() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::default());
    let error = auth.login(login_args("not-an-email", "secret")).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
}

/// D1-05: with a stored session, login is refused (`session_active`) and nothing is sent or revoked: switching
/// accounts needs an explicit `auth_logout` first.
#[tokio::test]
async fn login_with_a_stored_session_is_session_active_and_sends_nothing() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/logout"))
        .respond_with(ResponseTemplate::new(204))
        .expect(0)
        .mount(&server)
        .await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("new")))
        .expect(0)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("old"));
    let error = auth.login(login_args("a@example.com", "secret")).await.unwrap_err();
    assert_eq!(error, CommandError::new(ErrorCode::SessionActive));
    assert_eq!(serde_json::to_value(error).unwrap(), json!({"code": "session_active"}));
    assert_eq!(stored(&auth).as_deref(), Some("old"), "the stored session is untouched");
    server.verify().await;
}

#[tokio::test]
async fn login_after_logout_works() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/logout"))
        .and(body_json(json!({"refresh_token": "old"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("new")))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("old"));
    auth.logout().await.unwrap();
    auth.login(login_args("a@example.com", "secret")).await.unwrap();
    assert_eq!(stored(&auth).as_deref(), Some("new"));
}

#[tokio::test]
async fn login_with_a_broken_credential_store_fails_closed() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r1")))
        .expect(0)
        .mount(&server)
        .await;
    let store = MemoryStore::default();
    store.set_failing(true);
    let auth = service(&server, store);
    let error = auth.login(login_args("a@example.com", "secret")).await.unwrap_err();
    assert_eq!(
        error.code,
        ErrorCode::Store,
        "no session without a place for the refresh token (and no way to know whether one is stored)"
    );
    server.verify().await;
}

/// D1-06: the server created a session but the token cannot be kept: it is revoked (best effort) before the
/// error, so no orphaned family stays valid on the server.
#[tokio::test]
async fn login_that_cannot_store_the_token_revokes_it() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r1")))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/auth/logout"))
        .and(header("X-Client-Type", "desktop"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let store = MemoryStore::default();
    store.set_failing_writes(true);
    let auth = service(&server, store);
    let error = auth.login(login_args("a@example.com", "secret")).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Store);
    assert_eq!(stored(&auth), None);
    server.verify().await;
}

// ── Refresh ─────────────────────────────────────────────────────────────────

#[tokio::test]
async fn refresh_without_a_stored_token_is_refresh_missing_and_sends_nothing() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::default());
    assert_eq!(
        rejected_code(&auth.refresh().await),
        Some(Some(RefreshCode::RefreshMissing))
    );
}

#[tokio::test]
async fn refresh_rotates_the_stored_token() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/auth/token/refresh"))
        .and(header("X-Client-Type", "desktop"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r2")))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    let outcome = auth.refresh().await;
    assert!(matches!(&outcome, RefreshOutcome::Ok(view) if view.access_token == ACCESS));
    assert_eq!(stored(&auth).as_deref(), Some("r2"));
}

#[tokio::test]
async fn every_w10_401_code_rejects_and_deletes_the_token() {
    for code in [
        "refresh_missing",
        "refresh_invalid",
        "refresh_expired",
        "refresh_revoked",
        "refresh_reused",
        "account_inactive",
        "client_type_mismatch",
    ] {
        let server = MockServer::start().await;
        Mock::given(path("/auth/token/refresh"))
            .respond_with(
                ResponseTemplate::new(401)
                    .insert_header("Content-Type", "application/problem+json")
                    .set_body_json(json!({"status": 401, "detail": "server text", "code": code})),
            )
            .mount(&server)
            .await;
        let auth = service(&server, MemoryStore::with_value("r1"));
        let outcome = auth.refresh().await;
        assert_eq!(rejected_code(&outcome), Some(RefreshCode::from_server(code)), "{code}");
        assert_eq!(stored(&auth), None, "{code}: token deleted");
        assert!(!serde_json::to_string(&outcome).unwrap().contains("server text"));
    }
}

#[tokio::test]
async fn unknown_or_missing_401_code_is_rejected_without_a_code() {
    for template in [
        ResponseTemplate::new(401).set_body_json(json!({"code": "something_new"})),
        ResponseTemplate::new(401).set_body_string("Unauthorized"),
        ResponseTemplate::new(401),
    ] {
        let server = MockServer::start().await;
        Mock::given(path("/auth/token/refresh"))
            .respond_with(template)
            .mount(&server)
            .await;
        let auth = service(&server, MemoryStore::with_value("r1"));
        assert_eq!(rejected_code(&auth.refresh().await), Some(None));
        assert_eq!(stored(&auth), None);
    }
}

/// L3-01: only a 401 ends the session. Every other status keeps the token, also with a W10-looking body.
#[tokio::test]
async fn only_401_rejects_every_other_status_keeps_the_token() {
    for (status, reason) in [
        (204, TransientReason::Server),
        (400, TransientReason::Server),
        (403, TransientReason::Server),
        (404, TransientReason::Server),
        (405, TransientReason::Server),
        (408, TransientReason::Timeout),
        (410, TransientReason::Server),
        (413, TransientReason::Server),
        (426, TransientReason::Server),
        (429, TransientReason::RateLimited),
        (500, TransientReason::Server),
        (502, TransientReason::Server),
        (503, TransientReason::Server),
    ] {
        let server = MockServer::start().await;
        Mock::given(path("/auth/token/refresh"))
            .respond_with(
                ResponseTemplate::new(status)
                    .insert_header("Retry-After", "7")
                    .set_body_json(json!({"code": "refresh_revoked"})),
            )
            .mount(&server)
            .await;
        Mock::given(path("/auth/logout"))
            .respond_with(ResponseTemplate::new(204))
            .expect(0)
            .mount(&server)
            .await;
        let auth = service(&server, MemoryStore::with_value("r1"));
        let outcome = auth.refresh().await;
        assert!(
            matches!(outcome, RefreshOutcome::Transient { reason: r, .. } if r == reason),
            "{status}: {outcome:?}"
        );
        assert_eq!(stored(&auth).as_deref(), Some("r1"), "{status}: token kept");
        server.verify().await;
    }
}

/// L3-01: an oversized body (a proxy block page) is judged by its status.
#[tokio::test]
async fn oversized_error_pages_are_judged_by_status() {
    for (status, ends) in [(403, false), (404, false), (503, false), (401, true)] {
        let server = MockServer::start().await;
        Mock::given(path("/auth/token/refresh"))
            .respond_with(
                ResponseTemplate::new(status).set_body_string("x".repeat(crate::http::MAX_RESPONSE_BYTES + 1)),
            )
            .mount(&server)
            .await;
        Mock::given(path("/auth/logout"))
            .respond_with(ResponseTemplate::new(204))
            .expect(0)
            .mount(&server)
            .await;
        let auth = service(&server, MemoryStore::with_value("r1"));
        let outcome = auth.refresh().await;
        assert_eq!(rejected_code(&outcome).is_some(), ends, "{status}: {outcome:?}");
        assert_eq!(stored(&auth).is_none(), ends, "{status}");
        server.verify().await;
    }
}

#[tokio::test]
async fn redirects_are_not_followed() {
    let server = MockServer::start().await;
    let elsewhere = MockServer::start().await;
    Mock::given(path("/steal"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&elsewhere)
        .await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(307).insert_header("Location", format!("{}/steal", elsewhere.uri())))
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    let outcome = auth.refresh().await;
    assert!(matches!(outcome, RefreshOutcome::Transient { .. }), "{outcome:?}");
    assert_eq!(stored(&auth).as_deref(), Some("r1"));
    elsewhere.verify().await;
}

#[tokio::test]
async fn network_error_is_transient_and_keeps_the_token() {
    let auth = unreachable_service(MemoryStore::with_value("r1"));
    let outcome = auth.refresh().await;
    assert!(
        matches!(
            outcome,
            RefreshOutcome::Transient {
                reason: TransientReason::Network,
                ..
            }
        ),
        "{outcome:?}"
    );
    assert_eq!(stored(&auth).as_deref(), Some("r1"));
}

#[tokio::test]
async fn timeout_is_transient() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(session_json("r2"))
                .set_delay(Duration::from_secs(2)),
        )
        .mount(&server)
        .await;
    let origin = origin(&server);
    let http = reqwest::Client::builder()
        .timeout(Duration::from_millis(200))
        .build()
        .unwrap();
    let auth = AuthService::new(origin, http, MemoryStore::with_value("r1"));
    let outcome = auth.refresh().await;
    assert!(
        matches!(
            outcome,
            RefreshOutcome::Transient {
                reason: TransientReason::Timeout,
                ..
            }
        ),
        "{outcome:?}"
    );
    assert_eq!(stored(&auth).as_deref(), Some("r1"));
}

#[tokio::test]
async fn oversized_response_is_not_parsed() {
    let server = MockServer::start().await;
    let mut body = session_json("r2");
    body["padding"] = json!("x".repeat(crate::http::MAX_RESPONSE_BYTES));
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .mount(&server)
        .await;
    // D1-06: the server may have rotated the token; logout with the token we sent revokes the family.
    Mock::given(path("/auth/logout"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    assert_eq!(rejected_code(&auth.refresh().await), Some(None));
    assert_eq!(stored(&auth), None);
    server.verify().await;
}

/// D1-06: a 200 the client cannot use (no tokens) also revokes the family of the token we sent.
#[tokio::test]
async fn unusable_refresh_answer_revokes_the_sent_token() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"user": {"id": USER_ID}})))
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    assert_eq!(rejected_code(&auth.refresh().await), Some(None));
    server.verify().await;
}

/// D1-06: the rotated token cannot be stored: the new token is revoked (best effort), then `store_failed`.
#[tokio::test]
async fn refresh_that_cannot_store_the_rotated_token_revokes_it() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r2")))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .and(header("X-Client-Type", "desktop"))
        .and(body_json(json!({"refresh_token": "r2"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let store = MemoryStore::with_value("r1");
    store.set_failing_writes(true);
    let auth = service(&server, store);
    assert_eq!(
        rejected_code(&auth.refresh().await),
        Some(Some(RefreshCode::StoreFailed))
    );
    assert_eq!(stored(&auth), None);
    server.verify().await;
}

#[tokio::test]
async fn credential_store_failures() {
    // Reading fails: the session may still be fine (store locked): transient, nothing sent.
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;
    let store = MemoryStore::with_value("r1");
    store.set_failing(true);
    let auth = service(&server, store);
    assert!(matches!(
        auth.refresh().await,
        RefreshOutcome::Transient {
            reason: TransientReason::Store,
            ..
        }
    ));
}

#[tokio::test]
async fn single_flight_two_parallel_refreshes_send_one_post() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(session_json("r2"))
                .set_delay(Duration::from_millis(300)),
        )
        .expect(1)
        .mount(&server)
        .await;
    let auth = Arc::new(service(&server, MemoryStore::with_value("r1")));

    let (a, b, c) = tokio::join!(auth.refresh(), auth.refresh(), auth.refresh());

    for outcome in [&a, &b, &c] {
        assert!(
            matches!(outcome, RefreshOutcome::Ok(view) if view.access_token == ACCESS),
            "{outcome:?}"
        );
    }
    assert_eq!(stored(&auth).as_deref(), Some("r2"));
    assert_eq!(auth.store().writes(), 1, "rotated once");
    server.verify().await;
}

#[tokio::test]
async fn single_flight_shares_a_rejection_too() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(
            ResponseTemplate::new(401)
                .set_body_json(json!({"code": "refresh_reused"}))
                .set_delay(Duration::from_millis(200)),
        )
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    let (a, b) = tokio::join!(auth.refresh(), auth.refresh());
    assert_eq!(rejected_code(&a), Some(Some(RefreshCode::RefreshReused)));
    assert_eq!(rejected_code(&b), Some(Some(RefreshCode::RefreshReused)));
}

#[tokio::test]
async fn sequential_refreshes_are_not_merged() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r2")))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(path("/auth/token/refresh"))
        .and(body_json(json!({"refresh_token": "r2"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r3")))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    assert!(matches!(auth.refresh().await, RefreshOutcome::Ok(_)));
    assert!(matches!(auth.refresh().await, RefreshOutcome::Ok(_)));
    assert_eq!(stored(&auth).as_deref(), Some("r3"));
}

// ── Logout ──────────────────────────────────────────────────────────────────

#[tokio::test]
async fn logout_revokes_on_the_server_and_deletes_locally() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/auth/logout"))
        .and(header("X-Client-Type", "desktop"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    assert_eq!(auth.logout().await.unwrap(), LogoutView { revoked: true });
    assert_eq!(stored(&auth), None);
    assert_eq!(
        auth.session_state().unwrap(),
        SessionState {
            stored: false,
            user_id: None
        }
    );
}

#[tokio::test]
async fn logout_offline_still_deletes_the_local_token() {
    let auth = unreachable_service(MemoryStore::with_value("r1"));
    assert_eq!(auth.logout().await.unwrap(), LogoutView { revoked: false });
    assert_eq!(stored(&auth), None);
}

#[tokio::test]
async fn logout_drops_a_cached_refresh_result() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r2")))
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .respond_with(ResponseTemplate::new(204))
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    assert!(matches!(auth.refresh().await, RefreshOutcome::Ok(_)));
    auth.logout().await.unwrap();
    assert_eq!(
        rejected_code(&auth.refresh().await),
        Some(Some(RefreshCode::RefreshMissing))
    );
}

/// L3-02: a logout during an in-flight refresh waits for it, then deletes and revokes the ROTATED token; the
/// late answer cannot bring a credential back.
#[tokio::test]
async fn logout_during_a_refresh_in_flight_leaves_no_token() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(session_json("r2"))
                .set_delay(Duration::from_millis(200)),
        )
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .and(body_json(json!({"refresh_token": "r2"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let auth = Arc::new(service(&server, MemoryStore::with_value("r1")));
    let refresh = {
        let auth = Arc::clone(&auth);
        tokio::spawn(async move { auth.refresh().await })
    };
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(auth.logout().await.unwrap(), LogoutView { revoked: true });
    assert!(matches!(refresh.await.unwrap(), RefreshOutcome::Ok(_)));
    assert_eq!(stored(&auth), None);
    server.verify().await;
}

// ── Live contract test against the dev stack (manual) ───────────────────────

fn dev_credentials() -> LoginArgs {
    let (Ok(email), Ok(password)) = (std::env::var("DEV_ADMIN_EMAIL"), std::env::var("DEV_ADMIN_PASSWORD")) else {
        panic!("DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD not set");
    };
    LoginArgs { email, password }
}

/// `cargo test -- --ignored live_` with `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD` in the environment and the
/// dev stack on http://localhost (backend with `SessionClientType::Desktop`). In-memory store: nothing is kept
/// in the OS credential store; every session started here is revoked at the end. Prints sizes only.
#[tokio::test]
#[ignore = "needs the dev stack and credentials in the environment"]
async fn live_dev_stack_login_refresh_reuse_logout() {
    let origin = ApiOrigin::parse("http://localhost", true).unwrap();
    let http = crate::http::client(&origin).unwrap();
    let auth = AuthService::new(origin.clone(), http.clone(), MemoryStore::default());

    let view = auth.login(dev_credentials()).await.unwrap();
    println!(
        "login ok: user object = {}, access {} bytes, refreshExpiresAt = {}, instances = {}, ipc payload {} bytes",
        view.user.is_object(),
        view.access_token.len(),
        view.refresh_expires_at.is_some(),
        view.instances.is_some(),
        serde_json::to_vec(&view).unwrap().len()
    );
    assert!(
        view.refresh_expires_at.is_some(),
        "W10/C-backend: refreshExpiresAt in the login body"
    );
    let first_refresh = stored(&auth).unwrap();
    println!("refresh token: {} bytes", first_refresh.len());

    // Two parallel refreshes: one POST, no reuse, both get the same session.
    let (a, b) = tokio::join!(auth.refresh(), auth.refresh());
    assert!(
        matches!(&a, RefreshOutcome::Ok(v) if v.refresh_expires_at.is_some()),
        "{a:?}"
    );
    assert!(matches!(&b, RefreshOutcome::Ok(_)), "{b:?}");
    let rotated = stored(&auth).unwrap();
    assert_ne!(first_refresh, rotated, "rotated");

    // A desktop family refreshed as another client type: 401 client_type_mismatch (no rotation).
    let mobile = AuthService::with_client_type(
        origin.clone(),
        http.clone(),
        MemoryStore::with_value(&rotated),
        "mobile",
    );
    let mismatch = mobile.refresh().await;
    println!("desktop family refreshed as mobile: {mismatch:?}");
    assert_eq!(rejected_code(&mismatch), Some(Some(RefreshCode::ClientTypeMismatch)));

    // Reuse of the spent token: refresh_reused, the family is revoked (our rotated token too).
    let thief = AuthService::new(origin.clone(), http.clone(), MemoryStore::with_value(&first_refresh));
    let reuse = thief.refresh().await;
    println!("reuse of a rotated token: {reuse:?}");
    assert_eq!(rejected_code(&reuse), Some(Some(RefreshCode::RefreshReused)));
    let after = auth.refresh().await;
    println!("refresh of the family after reuse: {after:?}");
    assert!(rejected_code(&after).is_some());
    assert_eq!(stored(&auth), None, "rejected: token deleted");

    // A fresh session ends with logout; afterwards its token is refused by the server.
    auth.login(dev_credentials()).await.unwrap();
    let spent = stored(&auth).unwrap();
    assert_eq!(auth.logout().await.unwrap(), LogoutView { revoked: true });
    let late = AuthService::new(origin.clone(), http.clone(), MemoryStore::with_value(&spent));
    let revoked = late.refresh().await;
    println!("refresh after logout: {revoked:?}");
    assert!(rejected_code(&revoked).is_some());

    // Wrong password: a code, nothing stored.
    let wrong = auth
        .login(LoginArgs {
            email: dev_credentials().email.clone(),
            password: "definitely-wrong-password".into(),
        })
        .await
        .unwrap_err();
    println!("wrong password: {wrong:?}");
    assert!(matches!(
        wrong.code,
        ErrorCode::InvalidCredentials | ErrorCode::RateLimited
    ));
    assert_eq!(stored(&auth), None);
}

/// A service pointing at a loopback port nobody listens on (wiremock keeps dropped servers in a pool).
fn unreachable_service(store: MemoryStore) -> AuthService<MemoryStore> {
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = ApiOrigin::parse(&format!("http://127.0.0.1:{port}"), true).unwrap();
    let http = crate::http::client(&origin).unwrap();
    AuthService::new(origin, http, store)
}

// ── I-5: the user id is kept with the token ─────────────────────────────────

#[test]
fn credential_format() {
    let encoded = encode_credential(USER_ID, "tok");
    assert_eq!(encoded.as_str(), format!("mds1\n{USER_ID}\ntok"));
    let (user, token) = decode_credential(&encoded);
    assert_eq!(user.as_deref(), Some(USER_ID));
    assert_eq!(token.as_str(), "tok");
    // D1 entry: the bare token, no user.
    let (user, token) = decode_credential("abc123");
    assert_eq!((user, token.as_str()), (None, "abc123"));
    // A prefix with a user id that is not a UUID is not trusted as a user.
    let (user, _) = decode_credential("mds1\nu1\ntok");
    assert_eq!(user, None);
}

#[tokio::test]
async fn login_keeps_the_user_id_and_auth_session_returns_it() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session_json("r1")))
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::default());
    let view = auth.login(login_args("a@example.com", "pw")).await.unwrap();
    assert_eq!(view.user_id, USER_ID);
    assert_eq!(auth.store().peek().unwrap(), format!("mds1\n{USER_ID}\nr1"));
    let state = auth.session_state().unwrap();
    assert_eq!(
        state,
        SessionState {
            stored: true,
            user_id: Some(USER_ID.into())
        }
    );
    assert_eq!(
        serde_json::to_value(&state).unwrap(),
        json!({"stored": true, "userId": USER_ID})
    );
    // The user id is not serialised twice next to `user`.
    let ipc = serde_json::to_value(&view).unwrap();
    assert!(ipc.get("userId").is_none() && ipc.get("instanceIds").is_none());
}

#[tokio::test]
async fn a_session_without_a_uuid_user_is_not_usable() {
    for user in [json!({"email": "a@example.com"}), json!({"id": "u1"}), json!({"id": 5})] {
        let server = MockServer::start().await;
        let mut body = session_json("r1");
        body["user"] = user.clone();
        Mock::given(path("/auth/login"))
            .respond_with(ResponseTemplate::new(200).set_body_json(body))
            .mount(&server)
            .await;
        let auth = service(&server, MemoryStore::default());
        let error = auth.login(login_args("a@example.com", "pw")).await.err();
        assert_eq!(error, Some(CommandError::new(ErrorCode::ServerContract)), "{user}");
        assert_eq!(stored(&auth), None);
    }
}

#[tokio::test]
async fn refresh_upgrades_a_d1_entry_and_reports_the_instances() {
    let server = MockServer::start().await;
    let mut body = session_json("r2");
    body["user"]["instances"] = json!(["11111111-2222-4333-8444-555555555555", "not-a-uuid", 7]);
    Mock::given(path("/auth/token/refresh"))
        .and(body_json(json!({"refresh_token": "r1"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value("r1"));
    assert_eq!(auth.session_state().unwrap().user_id, None);
    let RefreshOutcome::Ok(view) = auth.refresh().await else {
        panic!("expected ok");
    };
    assert_eq!(
        view.instance_ids,
        Some(vec!["11111111-2222-4333-8444-555555555555".to_string()])
    );
    assert_eq!(auth.session_state().unwrap().user_id.as_deref(), Some(USER_ID));
    assert_eq!(stored(&auth).as_deref(), Some("r2"));
}

/// The server answers a refresh of user A with user B: broken contract, the session ends and is revoked.
#[tokio::test]
async fn refresh_for_another_user_ends_the_session() {
    let server = MockServer::start().await;
    let mut body = session_json("r2");
    body["user"]["id"] = json!("7d2c9e41-1a3b-4f5c-8d6e-0f1a2b3c4d5e");
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .and(body_json(json!({"refresh_token": "r2"})))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let auth = service(&server, MemoryStore::with_value(&format!("mds1\n{USER_ID}\nr1")));
    assert_eq!(rejected_code(&auth.refresh().await), Some(None));
    assert_eq!(stored(&auth), None);
}
