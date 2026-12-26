//! Build script: Tauri codegen + the API origin baked into the binary (D0 2.1, SR-C44).
//!
//! `MYDASHBOARD_API_ORIGIN` is read at COMPILE time only. The running app has no way to change it
//! (no env var, argument or IPC argument): the refresh token can only ever go to this origin.
//! - release: required, `https://host[:port]`;
//! - plain `http` only for a loopback host (`localhost`, `127.0.0.1`) and only in a debug build or when
//!   `MYDASHBOARD_ALLOW_LOOPBACK_HTTP=1` is set explicitly (internal builds against the dev stack, D1);
//! - debug default: `http://localhost` (nginx of the dev stack).
//!
//! Refused builds (build_policy.rs, D1-02, D1-04):
//! - a release build without `tauri/custom-protocol` (plain `cargo build --release`): Tauri would run in
//!   dev mode and give the dev server URL full IPC;
//! - the loopback flag in a distribution build: a tag build (`GITHUB_REF_TYPE=tag`, `refs/tags/...`) or
//!   `MYDASHBOARD_RELEASE_FOR_DISTRIBUTION=1`; a distribution build also keeps the default keyring namespace.

include!("build_policy.rs");

const COMMANDS: &[&str] = &[
    "app_info",
    "auth_session",
    "auth_login",
    "auth_refresh",
    "auth_logout",
    "open_external",
    "store_load_operations",
    "store_put_operations",
    "store_delete_operations",
    "store_get_meta",
    "store_set_meta",
    "store_delete_meta",
    "store_put_records",
    "store_delete_records",
    "store_list_records",
    "store_clear_records",
    "store_wipe_scope",
    "store_list_scopes",
    "store_wipe_all",
];

const DEFAULT_KEYRING_NAMESPACE: &str = "mydashboard";

fn env(name: &str) -> Option<String> {
    println!("cargo:rerun-if-env-changed={name}");
    std::env::var(name).ok()
}

fn main() {
    let debug = std::env::var("PROFILE").map(|p| p == "debug").unwrap_or(false);
    let loopback_flag = env("MYDASHBOARD_ALLOW_LOOPBACK_HTTP").as_deref() == Some("1");
    let distribution = is_distribution_build(
        env("GITHUB_REF_TYPE").as_deref(),
        env("GITHUB_REF").as_deref(),
        env("MYDASHBOARD_RELEASE_FOR_DISTRIBUTION").as_deref(),
    );
    if let Err(reason) = check_build(debug, tauri_build::is_dev(), loopback_flag, distribution) {
        panic!("{reason}");
    }
    let allow_loopback_http = debug || loopback_flag;

    let origin = match env("MYDASHBOARD_API_ORIGIN") {
        Some(value) => value,
        None if debug => "http://localhost".to_string(),
        None => panic!("MYDASHBOARD_API_ORIGIN must be set for a release build (https://host)"),
    };
    if let Err(reason) = check_origin(&origin, allow_loopback_http) {
        panic!("MYDASHBOARD_API_ORIGIN is not acceptable: {reason}");
    }

    // Test builds use their own credential namespace so they never touch the user's session entry.
    let namespace = env("MYDASHBOARD_KEYRING_NAMESPACE").unwrap_or_else(|| DEFAULT_KEYRING_NAMESPACE.to_string());
    if let Err(reason) = check_keyring_namespace(&namespace) {
        panic!("{reason}");
    }
    if distribution && namespace != DEFAULT_KEYRING_NAMESPACE {
        panic!("a distribution build uses the default keyring namespace");
    }

    println!("cargo:rustc-env=MYDASHBOARD_API_ORIGIN={origin}");
    println!(
        "cargo:rustc-env=MYDASHBOARD_LOOPBACK_HTTP={}",
        if allow_loopback_http { "1" } else { "0" }
    );
    println!("cargo:rustc-env=MYDASHBOARD_KEYRING_NAMESPACE={namespace}");

    // Own commands are ACL-protected too: a command missing from capabilities/main.json is not callable.
    if let Err(error) = tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    ) {
        panic!("tauri-build failed: {error:#}");
    }
}
