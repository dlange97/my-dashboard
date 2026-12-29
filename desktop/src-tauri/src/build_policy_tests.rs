//! Tests of the build policy (build.rs cannot have tests of its own; it includes the same file).

#![allow(dead_code)]

include!("../build_policy.rs");

#[test]
fn origin_check_matches_the_d0_rules() {
    assert!(check_origin("https://api.mydashboard.com", false).is_ok());
    assert!(check_origin("http://localhost", true).is_ok());
    assert!(check_origin("http://127.0.0.1:8080", true).is_ok());
    for bad in [
        "http://localhost",
        "https://a.b/path",
        "https://user@a.b",
        "ftp://a.b",
        "a.b",
        "https://a b",
    ] {
        assert!(check_origin(bad, false).is_err(), "{bad}");
    }
    assert!(check_origin("http://localhost.evil.com", true).is_err());
}

/// D1-02: tag builds and builds marked for distribution are recognised.
#[test]
fn distribution_builds_are_recognised() {
    assert!(is_distribution_build(Some("tag"), None, None));
    assert!(is_distribution_build(None, Some("refs/tags/desktop-v0.1.0"), None));
    assert!(is_distribution_build(None, None, Some("1")));
    assert!(is_distribution_build(Some("branch"), Some("refs/tags/x"), None));
    assert!(!is_distribution_build(Some("branch"), Some("refs/heads/main"), None));
    assert!(!is_distribution_build(None, Some("refs/pull/1/merge"), Some("0")));
    assert!(!is_distribution_build(None, None, None));
}

/// D1-02: the loopback-http flag never reaches a distribution build.
#[test]
fn loopback_flag_is_refused_in_a_distribution_build() {
    assert!(check_build(false, false, true, true).is_err());
    assert!(check_build(false, false, false, true).is_ok());
    assert!(
        check_build(false, false, true, false).is_ok(),
        "internal dev-stack build"
    );
    assert!(
        check_build(true, false, false, true).is_err(),
        "distribution = release profile"
    );
}

/// D1-04: `cargo build --release` without `tauri/custom-protocol` is refused; dev runs stay possible.
#[test]
fn release_without_custom_protocol_is_refused() {
    assert!(check_build(false, true, false, false).is_err());
    assert!(
        check_build(true, true, false, false).is_ok(),
        "cargo tauri dev / cargo test"
    );
    assert!(
        check_build(true, false, false, false).is_ok(),
        "cargo tauri build --debug"
    );
    assert!(check_build(false, false, false, false).is_ok(), "cargo tauri build");
}

#[test]
fn keyring_namespace_is_a_plain_name() {
    assert!(check_keyring_namespace("mydashboard").is_ok());
    assert!(check_keyring_namespace("mydashboard-d1fix-test").is_ok());
    for bad in ["", "My", "a/b", "a b", "x\\y", &"a".repeat(65)] {
        assert!(check_keyring_namespace(bad).is_err(), "{bad:?}");
    }
}
