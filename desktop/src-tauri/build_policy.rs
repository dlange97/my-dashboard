// Build policy shared by build.rs and the unit tests (`src/build_policy_tests.rs` includes this file).
// Pure functions without dependencies: build.rs cannot use the crate's dependencies.

/// Coarse check of the API origin; the app validates again with the `url` crate (config.rs).
pub fn check_origin(origin: &str, allow_loopback_http: bool) -> Result<(), &'static str> {
    if origin.len() > 255 || origin.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("too long or contains whitespace");
    }
    let (scheme, rest) = origin.split_once("://").ok_or("missing scheme")?;
    if rest.is_empty() || rest.contains(['/', '?', '#', '@', '\\']) {
        return Err("must be scheme://host[:port] without path, query or credentials");
    }
    let host = rest.rsplit_once(':').map(|(h, _)| h).unwrap_or(rest);
    match scheme {
        "https" => Ok(()),
        "http" if allow_loopback_http && (host == "localhost" || host == "127.0.0.1") => Ok(()),
        "http" => Err("plain http is allowed only for a loopback host in a dev build"),
        _ => Err("scheme must be https"),
    }
}

/// D1-02: a build from a tag (GitHub Actions `GITHUB_REF_TYPE=tag` or `GITHUB_REF=refs/tags/...`) or one
/// marked `MYDASHBOARD_RELEASE_FOR_DISTRIBUTION=1` is a build meant for users.
pub fn is_distribution_build(ref_type: Option<&str>, git_ref: Option<&str>, release_flag: Option<&str>) -> bool {
    ref_type == Some("tag") || git_ref.is_some_and(|r| r.starts_with("refs/tags/")) || release_flag == Some("1")
}

/// D1-02, D1-04: which combinations of profile, Tauri dev mode and loopback flag may be built at all.
/// - a release build must embed the frontend (`tauri/custom-protocol`, i.e. `cargo tauri build`): without
///   it Tauri runs in dev mode and loads `devUrl` (http://localhost:3000) with full IPC;
/// - a distribution build is a release build and never carries the loopback-http flag.
pub fn check_build(
    debug: bool,
    tauri_dev: bool,
    loopback_flag: bool,
    distribution: bool,
) -> Result<(), &'static str> {
    if !debug && tauri_dev {
        return Err("release build without tauri/custom-protocol: use `cargo tauri build`");
    }
    if distribution && debug {
        return Err("a distribution build (tag or MYDASHBOARD_RELEASE_FOR_DISTRIBUTION=1) must be a release build");
    }
    if distribution && loopback_flag {
        return Err(
            "MYDASHBOARD_ALLOW_LOOPBACK_HTTP=1 is refused in a distribution build (tag or MYDASHBOARD_RELEASE_FOR_DISTRIBUTION=1)",
        );
    }
    Ok(())
}

/// Keyring service namespace: `mydashboard` unless a test build sets its own (never the user's entries).
pub fn check_keyring_namespace(value: &str) -> Result<(), &'static str> {
    let ok = (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.');
    if ok {
        Ok(())
    } else {
        Err("MYDASHBOARD_KEYRING_NAMESPACE: 1..=64 characters of [a-z0-9.-]")
    }
}
