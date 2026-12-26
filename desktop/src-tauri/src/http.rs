//! HTTP client for the auth endpoints (D0 2.1): rustls, 15 s timeout, no redirects, no cookie store,
//! bounded response bodies. Only fixed API paths are ever requested (no URL comes from the web view).

use std::time::Duration;

use reqwest::header::{HeaderMap, RETRY_AFTER};
use zeroize::Zeroizing;

use crate::config::ApiOrigin;

pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Upper bound of an auth response (user profile with permissions + tokens; measured well below this).
pub const MAX_RESPONSE_BYTES: usize = 64 * 1024;
/// `Retry-After` is clamped to this many seconds.
const MAX_RETRY_AFTER_SECS: u64 = 3600;

pub fn client(origin: &ApiOrigin) -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .use_rustls_tls()
        .https_only(origin.is_https())
        .timeout(REQUEST_TIMEOUT)
        .connect_timeout(CONNECT_TIMEOUT)
        // A redirect would move the refresh token to another URL: never follow one.
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("MyDashboard-Desktop/", env!("CARGO_PKG_VERSION")))
        .build()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportError {
    /// No connection, DNS, TLS, reset.
    Network,
    Timeout,
    /// The body exceeded MAX_RESPONSE_BYTES. The status is kept: only the status says whether a session ended.
    TooLarge(u16),
}

impl From<reqwest::Error> for TransportError {
    fn from(error: reqwest::Error) -> Self {
        if error.is_timeout() {
            Self::Timeout
        } else {
            Self::Network
        }
    }
}

/// Status, `Retry-After` and the body (zeroized when dropped: it may contain tokens).
pub struct HttpResponse {
    pub status: u16,
    pub retry_after: Option<u64>,
    pub body: Zeroizing<Vec<u8>>,
}

/// Reads at most `limit` bytes; a longer body is an error (never truncated and parsed).
pub async fn read_limited(mut response: reqwest::Response, limit: usize) -> Result<HttpResponse, TransportError> {
    let status = response.status().as_u16();
    let retry_after = retry_after(response.headers());
    if response.content_length().is_some_and(|len| len > limit as u64) {
        return Err(TransportError::TooLarge(status));
    }
    let mut body = Zeroizing::new(Vec::new());
    while let Some(chunk) = response.chunk().await? {
        if body.len() + chunk.len() > limit {
            return Err(TransportError::TooLarge(status));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(HttpResponse {
        status,
        retry_after,
        body,
    })
}

/// `Retry-After` in seconds (the HTTP-date form is not used by the API and is ignored).
pub fn retry_after(headers: &HeaderMap) -> Option<u64> {
    headers
        .get(RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok())
        .filter(|secs| *secs > 0)
        .map(|secs| secs.min(MAX_RETRY_AFTER_SECS))
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::header::HeaderValue;

    #[test]
    fn retry_after_is_parsed_and_clamped() {
        let mut headers = HeaderMap::new();
        assert_eq!(retry_after(&headers), None);
        headers.insert(RETRY_AFTER, HeaderValue::from_static("30"));
        assert_eq!(retry_after(&headers), Some(30));
        headers.insert(RETRY_AFTER, HeaderValue::from_static("999999"));
        assert_eq!(retry_after(&headers), Some(3600));
        headers.insert(RETRY_AFTER, HeaderValue::from_static("0"));
        assert_eq!(retry_after(&headers), None);
        headers.insert(RETRY_AFTER, HeaderValue::from_static("Wed, 21 Oct 2026 07:28:00 GMT"));
        assert_eq!(retry_after(&headers), None);
    }
}
