//! D2 smoke without a window: the session in Rust (mock backend) and the offline store (real files, in-memory
//! key vault) wired as the commands wire them (commands::after_session / after_refresh, auth_logout).
//! Scenario: sign in, work, restart offline, tick an item offline, network back (refresh ok), sign out = wipe.

use serde_json::{json, Value};
use wiremock::matchers::path;
use wiremock::{Mock, MockServer, ResponseTemplate};

use crate::auth::{AuthService, LoginArgs, RefreshOutcome};
use crate::commands::{after_refresh, after_session, logout_and_wipe, start_store};
use crate::config::ApiOrigin;
use crate::secret_store::MemoryStore;
use crate::store::{MemoryVault, Scope, Store, StoreError};

const USER: &str = "0b6f3a52-6f0e-4c1b-9a51-6d1c2a4e7f10";
const INSTANCE: &str = "11111111-2222-4333-8444-555555555555";

struct TempDir(std::path::PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn temp_dir() -> TempDir {
    let mut suffix = [0u8; 8];
    getrandom::fill(&mut suffix).unwrap();
    TempDir(std::env::temp_dir().join(format!("mydashboard-d2-flow-{}", hex::encode(suffix))))
}

fn session(refresh: &str) -> Value {
    json!({
        "user": {"id": USER, "email": "a@example.com", "instances": [INSTANCE]},
        "token": "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln",
        "refresh_token": refresh,
        "refreshExpiresAt": "2027-01-23T10:00:00Z",
    })
}

fn op(id: &str) -> Value {
    json!({"opId": id, "userId": USER, "instanceId": INSTANCE, "seq": 1, "type": "run_item.set_state",
           "entityId": "e1", "payload": {"state": "done"}, "attempts": 0, "enqueuedAt": 1})
}

fn auth(server: &MockServer) -> AuthService<MemoryStore> {
    let origin = ApiOrigin::parse(&server.uri(), true).unwrap();
    let http = crate::http::client(&origin).unwrap();
    AuthService::new(origin, http, MemoryStore::default())
}

#[tokio::test]
async fn offline_start_tick_sync_and_logout_wipe() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session("r1")))
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .respond_with(ResponseTemplate::new(204))
        .mount(&server)
        .await;
    let auth = auth(&server);
    let dir = temp_dir();
    let store = Store::new(dir.0.join("store"), MemoryVault::default());
    let scope = Scope {
        user_id: USER.into(),
        instance_id: INSTANCE.into(),
    };

    // Sign in: the instance of the response opens.
    let view = auth
        .login(LoginArgs {
            email: "a@example.com".into(),
            password: "pw".into(),
        })
        .await
        .unwrap();
    after_session(&store, &view, store.epoch());
    store.put_operations(&scope, vec![op("op1")]).unwrap();

    // Restart without network: the same credential store says who the session belongs to.
    store.forget_memory();
    let state = auth.session_state().unwrap();
    assert_eq!(state.user_id.as_deref(), Some(USER));
    start_store(&auth, &store);
    // No usable server (503 = transient, like a network error): nothing may be deleted.
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(503))
        .mount(&server)
        .await;
    let outcome = auth.refresh().await;
    assert!(matches!(outcome, RefreshOutcome::Transient { .. }), "{outcome:?}");
    after_refresh(&store, &outcome, store.epoch());

    // Offline: the queue is there and an item can be ticked.
    assert_eq!(store.load_operations(&scope).unwrap().len(), 1);
    store.put_operations(&scope, vec![op("op2")]).unwrap();

    // Network back: refresh ok, nothing lost (the engine sends the queue next, see desktopSync.test.js).
    server.reset().await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session("r2")))
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .respond_with(ResponseTemplate::new(204))
        .mount(&server)
        .await;
    let outcome = auth.refresh().await;
    assert!(matches!(outcome, RefreshOutcome::Ok(_)), "{outcome:?}");
    after_refresh(&store, &outcome, store.epoch());
    assert_eq!(store.load_operations(&scope).unwrap().len(), 2);
    store.delete_operations(&scope, &["op1".into(), "op2".into()]).unwrap(); // acknowledged by the server

    // Sign out (auth_logout): token, keys and files go; nothing can be written afterwards.
    store
        .put_records(&scope, vec![json!({"id": "r1", "data": {"title": "x"}})])
        .unwrap();
    let (logout, wiped) = logout_and_wipe(&auth, &store).await;
    assert!(logout.unwrap().revoked);
    wiped.unwrap();
    assert!(!auth.session_state().unwrap().stored);
    assert_eq!(std::fs::read_dir(dir.0.join("store")).unwrap().count(), 0);
    assert_eq!(store.put_operations(&scope, vec![op("late")]), Err(StoreError::Closed));
}

#[tokio::test]
async fn a_revoked_session_wipes_the_store_in_rust() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session("r1")))
        .mount(&server)
        .await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(401).set_body_json(json!({"code": "refresh_revoked"})))
        .mount(&server)
        .await;
    let auth = auth(&server);
    let dir = temp_dir();
    let store = Store::new(dir.0.join("store"), MemoryVault::default());
    let scope = Scope {
        user_id: USER.into(),
        instance_id: INSTANCE.into(),
    };
    let view = auth
        .login(LoginArgs {
            email: "a@example.com".into(),
            password: "pw".into(),
        })
        .await
        .unwrap();
    after_session(&store, &view, store.epoch());
    store.put_operations(&scope, vec![op("op1")]).unwrap();
    let outcome = auth.refresh().await;
    after_refresh(&store, &outcome, store.epoch());
    assert!(matches!(outcome, RefreshOutcome::Rejected { .. }));
    assert_eq!(std::fs::read_dir(dir.0.join("store")).unwrap().count(), 0);
    assert_eq!(store.load_operations(&scope), Err(StoreError::Closed));
}

fn login_args() -> LoginArgs {
    LoginArgs {
        email: "a@example.com".into(),
        password: "pw".into(),
    }
}

/// L3-01: a refresh refused by something that is not the auth server (403, 404) keeps the unsent queue and the
/// token, also after a restart.
#[tokio::test]
async fn a_non_401_refresh_error_keeps_the_offline_queue() {
    for status in [403, 404] {
        let server = MockServer::start().await;
        Mock::given(path("/auth/login"))
            .respond_with(ResponseTemplate::new(200).set_body_json(session("r1")))
            .mount(&server)
            .await;
        Mock::given(path("/auth/token/refresh"))
            .respond_with(ResponseTemplate::new(status))
            .mount(&server)
            .await;
        let auth = auth(&server);
        let dir = temp_dir();
        let store = Store::new(dir.0.join("store"), MemoryVault::default());
        let scope = Scope {
            user_id: USER.into(),
            instance_id: INSTANCE.into(),
        };
        let view = auth.login(login_args()).await.unwrap();
        after_session(&store, &view, store.epoch());
        store.put_operations(&scope, vec![op("op1")]).unwrap();

        // Cold start, then the refresh.
        store.forget_memory();
        start_store(&auth, &store);
        let outcome = auth.refresh().await;
        after_refresh(&store, &outcome, store.epoch());

        assert!(
            matches!(outcome, RefreshOutcome::Transient { .. }),
            "{status}: {outcome:?}"
        );
        assert!(auth.session_state().unwrap().stored, "{status}");
        assert_eq!(store.load_operations(&scope).unwrap().len(), 1, "{status}");
    }
}

/// D2-03: the start wiring (`start_store`, used by `lib.rs` setup) wipes when no token is stored, opens the
/// stored user's scopes when one is, and deletes nothing when the credential store is busy.
#[tokio::test]
async fn app_start_follows_the_credential_store() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session("r1")))
        .mount(&server)
        .await;
    let auth = auth(&server);
    let dir = temp_dir();
    let store = Store::new(dir.0.join("store"), MemoryVault::default());
    let scope = Scope {
        user_id: USER.into(),
        instance_id: INSTANCE.into(),
    };
    let view = auth.login(login_args()).await.unwrap();
    after_session(&store, &view, store.epoch());
    store.put_operations(&scope, vec![op("op1")]).unwrap();

    // Token stored: the scope of that user opens at start (offline, no membership yet).
    store.forget_memory();
    start_store(&auth, &store);
    assert_eq!(store.load_operations(&scope).unwrap().len(), 1);

    // Credential store busy: closed, nothing deleted.
    auth.store().set_failing(true);
    start_store(&auth, &store);
    assert_eq!(store.load_operations(&scope), Err(StoreError::Closed));
    assert_eq!(std::fs::read_dir(dir.0.join("store")).unwrap().count(), 1);
    auth.store().set_failing(false);

    // No token (deleted outside the app, or a crash after logout): start wipes everything.
    crate::secret_store::SecretStore::delete(auth.store()).unwrap();
    start_store(&auth, &store);
    assert_eq!(std::fs::read_dir(dir.0.join("store")).unwrap().count(), 0);
    assert!(store.vault().names().is_empty());
}

/// D2-03: the logout wiring (`logout_and_wipe`, used by `auth_logout`) wipes keys and files even when the
/// server cannot be reached.
#[tokio::test]
async fn logout_wiring_wipes_even_offline() {
    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session("r1")))
        .mount(&server)
        .await;
    let auth = auth(&server);
    let dir = temp_dir();
    let store = Store::new(dir.0.join("store"), MemoryVault::default());
    let scope = Scope {
        user_id: USER.into(),
        instance_id: INSTANCE.into(),
    };
    let view = auth.login(login_args()).await.unwrap();
    after_session(&store, &view, store.epoch());
    store.put_operations(&scope, vec![op("op1")]).unwrap();
    drop(server); // offline: the revoke fails
    let (logout, wiped) = logout_and_wipe(&auth, &store).await;
    assert!(!logout.unwrap().revoked);
    wiped.unwrap();
    assert_eq!(std::fs::read_dir(dir.0.join("store")).unwrap().count(), 0);
    assert!(store.vault().names().is_empty());
    assert_eq!(store.put_operations(&scope, vec![op("late")]), Err(StoreError::Closed));
}

/// D2-01: a refresh `ok` whose store transition arrives AFTER a logout (the refresh released the single-flight
/// lock, the logout wiped, then the late transition runs) must not reopen the store.
#[tokio::test]
async fn a_late_refresh_transition_after_logout_is_a_no_op() {
    use std::sync::Arc;
    use std::time::Duration;

    let server = MockServer::start().await;
    Mock::given(path("/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(session("r1")))
        .mount(&server)
        .await;
    Mock::given(path("/auth/token/refresh"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(session("r2"))
                .set_delay(Duration::from_millis(150)),
        )
        .mount(&server)
        .await;
    Mock::given(path("/auth/logout"))
        .respond_with(ResponseTemplate::new(204))
        .mount(&server)
        .await;
    let auth = Arc::new(auth(&server));
    let dir = temp_dir();
    let store = Arc::new(Store::new(dir.0.join("store"), MemoryVault::default()));
    let scope = Scope {
        user_id: USER.into(),
        instance_id: INSTANCE.into(),
    };
    let view = auth.login(login_args()).await.unwrap();
    after_session(&store, &view, store.epoch());

    // auth_refresh: epoch read, refresh (holds `flight` ~150 ms), then the transition, delayed.
    let refresh = {
        let (auth, store) = (Arc::clone(&auth), Arc::clone(&store));
        tokio::spawn(async move {
            let epoch = store.epoch();
            let outcome = auth.refresh().await;
            tokio::time::sleep(Duration::from_millis(300)).await;
            after_refresh(&store, &outcome, epoch);
            outcome
        })
    };
    // auth_logout starts while the refresh is in flight; it waits for `flight`, then wipes.
    tokio::time::sleep(Duration::from_millis(50)).await;
    let (logout, wiped) = logout_and_wipe(&auth, &store).await;
    logout.unwrap();
    wiped.unwrap();
    let outcome = refresh.await.unwrap();
    assert!(matches!(outcome, RefreshOutcome::Ok(_)), "the refresh itself succeeded");

    // The late `begin_session(A)` was dropped: no session, nothing written.
    assert!(!auth.session_state().unwrap().stored);
    assert_eq!(store.put_operations(&scope, vec![op("late")]), Err(StoreError::Closed));
    assert_eq!(std::fs::read_dir(dir.0.join("store")).unwrap().count(), 0);
}
