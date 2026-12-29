//! Web view policy: which URLs are "the app" (navigation, IPC caller check) and the CSP (D0 3.1, 3.4, 3.5;
//! SR-C42, SR-C43, SR-C45).

use tauri::utils::config::{Csp, CspDirectiveSources};
use url::Url;

/// Label of the only window.
pub const MAIN_WINDOW: &str = "main";

/// `true` for the app's own pages: `https://tauri.localhost` (Windows, `useHttpsScheme: true`) and
/// `tauri://localhost` (macOS, Linux). In a dev run (`tauri dev`, `dev = true`) also the Vite dev server.
pub fn is_app_url(url: &Url, dev: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host_str(), url.port()) {
        ("https", Some("tauri.localhost"), None) => true,
        ("tauri", Some("localhost"), None) => true,
        ("http", Some("localhost" | "127.0.0.1"), Some(3000)) => dev,
        _ => false,
    }
}

/// For logs: scheme, host and path only (no query, no fragment: they may carry personal data).
pub fn redacted(url: &Url) -> String {
    format!("{}://{}{}", url.scheme(), url.host_str().unwrap_or(""), url.path())
}

/// The CSP from tauri.conf.json plus the compiled API origin in `connect-src` (the only run-time
/// addition). Fails when the configured policy is not a directive map, so a hand-written string can never
/// silently drop the API origin or widen anything.
pub fn with_api_origin(csp: Option<Csp>, api_origin: &str) -> Result<Csp, CspError> {
    let Some(Csp::DirectiveMap(mut map)) = csp else {
        return Err(CspError);
    };
    let connect = map
        .entry("connect-src".to_string())
        .or_insert_with(|| CspDirectiveSources::List(Vec::new()));
    connect.push(api_origin);
    Ok(Csp::DirectiveMap(map))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CspError;

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    #[test]
    fn app_urls() {
        assert!(is_app_url(&url("https://tauri.localhost/"), false));
        assert!(is_app_url(&url("https://tauri.localhost/notes/123?x=1"), false));
        assert!(is_app_url(&url("tauri://localhost/settings"), false));
        assert!(is_app_url(&url("http://localhost:3000/"), true));
        for foreign in [
            "http://tauri.localhost/",
            "https://tauri.localhost:8443/",
            "https://tauri.localhost.evil.com/",
            "https://evil.tauri.localhost/",
            "https://user@tauri.localhost/",
            "http://localhost:3000/",
            "http://localhost/",
            "https://example.com/",
            "file:///C:/x.html",
            "about:blank",
            "data:text/html,hi",
            "javascript:alert(1)",
        ] {
            assert!(!is_app_url(&url(foreign), false), "{foreign}");
        }
        assert!(!is_app_url(&url("http://localhost:5173/"), true));
        assert!(!is_app_url(&url("http://evil.com:3000/"), true));
    }

    #[test]
    fn redaction_drops_query_and_fragment() {
        assert_eq!(
            redacted(&url("https://evil.example/path?token=abc#frag")),
            "https://evil.example/path"
        );
    }

    /// SR-C45: the release CSP is exactly the D0 3.4 policy plus the API origin (CI check of the config).
    #[test]
    fn release_csp_matches_the_pattern() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp: Csp = serde_json::from_value(config["app"]["security"]["csp"].clone()).unwrap();
        let policy = with_api_origin(Some(csp), "https://api.mydashboard.com")
            .unwrap()
            .to_string();
        let mut directives: Vec<&str> = policy.split(';').map(str::trim).filter(|d| !d.is_empty()).collect();
        directives.sort_unstable();
        let mut expected = vec![
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.tile.opentopomap.org https://server.arcgisonline.com",
            "connect-src 'self' ipc: http://ipc.localhost https://api.mydashboard.com",
            "font-src 'self'",
            "object-src 'none'",
            "frame-src 'none'",
            "worker-src 'self'",
            "manifest-src 'self'",
            "base-uri 'self'",
            "form-action 'none'",
            "frame-ancestors 'none'",
        ];
        expected.sort_unstable();
        assert_eq!(directives, expected);
        assert!(!policy.contains("unsafe-eval"));
        assert!(
            !policy.contains("http://localhost"),
            "no dev sources in the release policy"
        );
    }

    /// G23-01 / GEO-12: no direct traffic to OSM services from the web view (geocoding goes through the API).
    #[test]
    fn no_geocoder_or_osm_origin_in_connect_src() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for key in ["csp", "devCsp"] {
            let csp: Csp = serde_json::from_value(config["app"]["security"][key].clone()).unwrap();
            let policy = with_api_origin(Some(csp), "https://api.mydashboard.com")
                .unwrap()
                .to_string();
            assert!(!policy.to_ascii_lowercase().contains("nominatim"), "{key}: {policy}");
            let connect = policy
                .split(';')
                .map(str::trim)
                .find(|d| d.starts_with("connect-src"))
                .unwrap();
            assert!(!connect.contains("openstreetmap.org"), "{key}: {connect}");
        }
    }

    /// GEO-39 preparation: the tile host without the `{s}` subdomain is allowed next to the old wildcard.
    #[test]
    fn img_src_allows_both_osm_tile_hosts() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for key in ["csp", "devCsp"] {
            let csp: Csp = serde_json::from_value(config["app"]["security"][key].clone()).unwrap();
            let policy = with_api_origin(Some(csp), "https://api.mydashboard.com")
                .unwrap()
                .to_string();
            let img: Vec<&str> = policy
                .split(';')
                .map(str::trim)
                .find(|d| d.starts_with("img-src"))
                .unwrap()
                .split_whitespace()
                .collect();
            assert!(img.contains(&"https://tile.openstreetmap.org"), "{key}: {img:?}");
            assert!(img.contains(&"https://*.tile.openstreetmap.org"), "{key}: {img:?}");
        }
    }

    #[test]
    fn dev_csp_only_adds_the_dev_server() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let dev: Csp = serde_json::from_value(config["app"]["security"]["devCsp"].clone()).unwrap();
        let policy = with_api_origin(Some(dev), "http://localhost").unwrap().to_string();
        assert!(policy.contains("http://localhost:3000"));
        assert!(policy.contains("ws://localhost:3000"));
        assert!(!policy.contains("unsafe-eval"));
    }

    #[test]
    fn a_string_policy_is_refused() {
        assert_eq!(
            with_api_origin(Some(Csp::Policy("default-src *".into())), "https://a.b"),
            Err(CspError)
        );
        assert_eq!(with_api_origin(None, "https://a.b"), Err(CspError));
    }
}
