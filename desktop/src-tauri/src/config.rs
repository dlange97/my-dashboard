//! Compile-time configuration (D0 2.1, 8.6; SR-C44).
//!
//! The API origin is fixed when the binary is built (build.rs). Nothing at run time (environment,
//! command line, IPC) can change it, so the refresh token is never sent to another server.

use url::Url;

/// Origin baked in by build.rs (already checked there).
pub const API_ORIGIN: &str = env!("MYDASHBOARD_API_ORIGIN");
/// `true` only in debug builds or internal builds against the dev stack (loopback `http`).
pub const LOOPBACK_HTTP_ALLOWED: bool = matches!(env!("MYDASHBOARD_LOOPBACK_HTTP").as_bytes(), b"1");
/// Credential namespace (`mydashboard`; test builds compile their own so they never touch the user's entry).
pub const KEYRING_NAMESPACE: &str = env!("MYDASHBOARD_KEYRING_NAMESPACE");
/// D1-02: a build that may talk plain http to a loopback dev stack is marked in the window title.
pub const DEV_BUILD: bool = cfg!(debug_assertions) || LOOPBACK_HTTP_ALLOWED;

/// Validated `scheme://host[:port]` of the API.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApiOrigin {
    url: Url,
}

impl ApiOrigin {
    /// The origin of this build.
    pub fn compiled() -> Result<Self, OriginError> {
        Self::parse(API_ORIGIN, LOOPBACK_HTTP_ALLOWED)
    }

    pub fn parse(value: &str, allow_loopback_http: bool) -> Result<Self, OriginError> {
        if value.len() > 255 {
            return Err(OriginError);
        }
        let url = Url::parse(value).map_err(|_| OriginError)?;
        let host = url.host_str().ok_or(OriginError)?;
        let only_origin = url.username().is_empty()
            && url.password().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none()
            // `Url` normalises; the input must already be the bare origin (no trailing slash, no path).
            && value.trim_end_matches('/') == url.origin().ascii_serialization();
        if !only_origin {
            return Err(OriginError);
        }
        match url.scheme() {
            "https" => Ok(Self { url }),
            "http" if allow_loopback_http && is_loopback_host(host) => Ok(Self { url }),
            _ => Err(OriginError),
        }
    }

    pub fn is_https(&self) -> bool {
        self.url.scheme() == "https"
    }

    pub fn host(&self) -> &str {
        self.url.host_str().unwrap_or_default()
    }

    /// `scheme://host[:port]`, no trailing slash (CSP source, value shown to the web view).
    pub fn as_origin(&self) -> String {
        self.url.origin().ascii_serialization()
    }

    /// Absolute URL of an API path (fixed paths only, never input from the web view).
    pub fn endpoint(&self, path: &'static str) -> Url {
        let mut url = self.url.clone();
        url.set_path(path);
        url
    }
}

fn is_loopback_host(host: &str) -> bool {
    host == "localhost" || host == "127.0.0.1"
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OriginError;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compiled_origin_is_valid() {
        assert!(ApiOrigin::compiled().is_ok());
    }

    #[test]
    fn accepts_https_origins() {
        let origin = ApiOrigin::parse("https://api.mydashboard.com", false).unwrap_or_else(|_| panic!("valid"));
        assert!(origin.is_https());
        assert_eq!(origin.as_origin(), "https://api.mydashboard.com");
        assert_eq!(
            origin.endpoint("/auth/login").as_str(),
            "https://api.mydashboard.com/auth/login"
        );
        assert!(ApiOrigin::parse("https://api.mydashboard.com:8443", false).is_ok());
    }

    #[test]
    fn plain_http_only_for_loopback_when_allowed() {
        assert!(ApiOrigin::parse("http://localhost", true).is_ok());
        assert!(ApiOrigin::parse("http://127.0.0.1:8080", true).is_ok());
        assert!(ApiOrigin::parse("http://localhost", false).is_err());
        assert!(ApiOrigin::parse("http://api.mydashboard.com", true).is_err());
        assert!(ApiOrigin::parse("http://localhost.evil.com", true).is_err());
    }

    #[test]
    fn rejects_anything_that_is_not_a_bare_origin() {
        for value in [
            "",
            "api.mydashboard.com",
            "https://api.mydashboard.com/path",
            "https://api.mydashboard.com/?q=1",
            "https://api.mydashboard.com/#x",
            "https://user:pw@api.mydashboard.com",
            "ftp://api.mydashboard.com",
            "file:///C:/x",
            "javascript:alert(1)",
            "tauri://localhost",
        ] {
            assert!(ApiOrigin::parse(value, true).is_err(), "{value}");
        }
    }
}
