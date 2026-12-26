//! `open_external`: links leave the app only through this check (D0 3.5, SR-C43).
//!
//! Only `https`, at most 2048 characters, no credentials, default port, a DNS name (no IP literal, no
//! `localhost`), and the host (plus optional path prefix) must be on the allowlist. D1 allowlist: the app's
//! own domain (host of the compiled API origin, when https) and the project documentation. The URL is
//! re-serialised by the `url` crate and handed to the OS "open" verb (ShellExecuteW): no command line,
//! no shell, `$BROWSER` is not consulted.

use url::{Host, Url};

pub const MAX_URL_CHARS: usize = 2048;

/// Project documentation (public repository).
const DOCS: AllowedLink = AllowedLink {
    host: "github.com",
    path_prefix: Some("/dlange97/my-dashboard"),
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AllowedLink {
    pub host: &'static str,
    /// `None`: any path on the host. `Some(p)`: the path is `p` or starts with `p/`.
    pub path_prefix: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Allowlist {
    app_host: Option<String>,
    fixed: Vec<AllowedLink>,
}

impl Allowlist {
    /// D1: the app's domain (API host, https builds only) and the documentation.
    pub fn for_app(app_host: Option<&str>) -> Self {
        Self {
            app_host: app_host.map(str::to_ascii_lowercase),
            fixed: vec![DOCS],
        }
    }

    fn allows(&self, host: &str, path: &str) -> bool {
        if self.app_host.as_deref() == Some(host) {
            return true;
        }
        self.fixed.iter().any(|link| {
            link.host == host
                && link.path_prefix.is_none_or(|prefix| {
                    path == prefix || path.strip_prefix(prefix).is_some_and(|rest| rest.starts_with('/'))
                })
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkError {
    Invalid,
    NotAllowed,
}

pub fn validate(raw: &str, allowlist: &Allowlist) -> Result<Url, LinkError> {
    if raw.is_empty() || raw.chars().count() > MAX_URL_CHARS || raw.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(LinkError::Invalid);
    }
    let url = Url::parse(raw).map_err(|_| LinkError::Invalid)?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return Err(LinkError::NotAllowed);
    }
    let host = match url.host() {
        Some(Host::Domain(domain)) => domain.to_ascii_lowercase(),
        // IP literals (also `https://127.1`, normalised to IPv4 by the parser) are never opened.
        _ => return Err(LinkError::NotAllowed),
    };
    if host == "localhost" || host.ends_with(".localhost") || !host.contains('.') {
        return Err(LinkError::NotAllowed);
    }
    if !allowlist.allows(&host, url.path()) {
        return Err(LinkError::NotAllowed);
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list() -> Allowlist {
        Allowlist::for_app(Some("app.mydashboard.com"))
    }

    #[test]
    fn allowed_links() {
        for ok in [
            "https://app.mydashboard.com/",
            "https://APP.mydashboard.com/notes?x=1#y",
            "https://github.com/dlange97/my-dashboard",
            "https://github.com/dlange97/my-dashboard/blob/main/docs/deploy.md",
        ] {
            assert!(validate(ok, &list()).is_ok(), "{ok}");
        }
        assert_eq!(
            validate("https://github.com/dlange97/my-dashboard/./x/../y", &list())
                .unwrap()
                .as_str(),
            "https://github.com/dlange97/my-dashboard/y",
            "normalised before the check and before opening"
        );
    }

    #[test]
    fn refused_links() {
        let long = format!("https://app.mydashboard.com/{}", "a".repeat(MAX_URL_CHARS));
        for bad in [
            "",
            "javascript:alert(1)",
            "file:///C:/Windows/System32/calc.exe",
            "http://app.mydashboard.com/",
            "https://user:pw@app.mydashboard.com/",
            "https://user@app.mydashboard.com/",
            "https://app.mydashboard.com:8443/",
            "https://127.0.0.1/",
            "https://127.1/",
            "https://[::1]/",
            "https://10.0.0.5/",
            "https://192.168.1.1/",
            "https://localhost/",
            "https://tauri.localhost/",
            "https://x.localhost/",
            "https://intranet/",
            "https://evil.example/",
            "https://app.mydashboard.com.evil.example/",
            "https://github.com/dlange97/my-dashboard-evil",
            "https://github.com/someone-else/repo",
            "https://github.com/dlange97/my-dashboard/../../evil/repo",
            "https://gіthub.com/dlange97/my-dashboard",
            "mailto:a@b.c",
            "tauri://localhost/",
            "ms-settings:privacy",
            "https://app.mydashboard.com/ x",
            "https://app.mydashboard.com/\nx",
            long.as_str(),
        ] {
            assert!(validate(bad, &list()).is_err(), "{bad}");
        }
    }

    #[test]
    fn without_an_https_app_host_only_docs_are_allowed() {
        let docs_only = Allowlist::for_app(None);
        assert!(validate("https://app.mydashboard.com/", &docs_only).is_err());
        assert!(validate("https://github.com/dlange97/my-dashboard", &docs_only).is_ok());
    }
}
