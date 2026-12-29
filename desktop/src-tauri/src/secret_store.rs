//! Storage of the refresh token in the OS credential store (D0 2.1, SR-C44).
//!
//! Windows: Credential Manager (DPAPI, per user), entry `mydashboard/<api-origin>/refresh`.
//! macOS: Keychain, Linux: Secret Service (D4). Never a file, never localStorage, never returned over IPC.
//! The trait lets the tests use an in-memory store instead of the real credential store.

#[cfg(test)]
use std::sync::Mutex;

use zeroize::Zeroizing;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreError {
    /// The credential store could not be used (locked, unavailable, platform failure).
    Unavailable,
}

pub trait SecretStore: Send + Sync {
    fn get(&self) -> Result<Option<Zeroizing<String>>, StoreError>;
    fn set(&self, secret: &str) -> Result<(), StoreError>;
    /// Idempotent: deleting a missing entry is not an error.
    fn delete(&self) -> Result<(), StoreError>;
}

/// Name of the credential (the D0 key layout): `<namespace>/<api-origin>/refresh`. The namespace is
/// `mydashboard` (config::KEYRING_NAMESPACE); only test builds compile another one in.
pub fn refresh_target(namespace: &str, api_origin: &str) -> String {
    format!("{namespace}/{api_origin}/refresh")
}

/// The OS credential store (crate `keyring`).
pub struct KeyringStore {
    entry: keyring::Entry,
}

impl KeyringStore {
    pub fn new(api_origin: &str) -> Result<Self, StoreError> {
        Self::in_namespace(crate::config::KEYRING_NAMESPACE, api_origin)
    }

    pub fn in_namespace(namespace: &str, api_origin: &str) -> Result<Self, StoreError> {
        let target = refresh_target(namespace, api_origin);
        let user = format!("{api_origin}/refresh");
        keyring::Entry::new_with_target(&target, namespace, &user)
            .map(|entry| Self { entry })
            .map_err(|_| StoreError::Unavailable)
    }
}

impl SecretStore for KeyringStore {
    fn get(&self) -> Result<Option<Zeroizing<String>>, StoreError> {
        match self.entry.get_password() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            // A value that is not UTF-8 is not ours: treat as missing (the next login overwrites it).
            Err(keyring::Error::BadEncoding(mut bytes)) => {
                zeroize::Zeroize::zeroize(&mut bytes);
                Ok(None)
            }
            Err(_) => Err(StoreError::Unavailable),
        }
    }

    fn set(&self, secret: &str) -> Result<(), StoreError> {
        self.entry.set_password(secret).map_err(|_| StoreError::Unavailable)
    }

    fn delete(&self) -> Result<(), StoreError> {
        match self.entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(StoreError::Unavailable),
        }
    }
}

/// In-memory store for tests (also used to simulate a broken credential store).
#[cfg(test)]
#[derive(Default)]
pub struct MemoryStore {
    value: Mutex<Option<Zeroizing<String>>>,
    fail: Mutex<bool>,
    fail_writes: Mutex<bool>,
    writes: Mutex<usize>,
}

#[cfg(test)]
impl MemoryStore {
    pub fn with_value(value: &str) -> Self {
        let store = Self::default();
        if let Ok(mut slot) = store.value.lock() {
            *slot = Some(Zeroizing::new(value.to_string()));
        }
        store
    }

    pub fn set_failing(&self, fail: bool) {
        if let Ok(mut flag) = self.fail.lock() {
            *flag = fail;
        }
    }

    /// Only `set` fails (reading and deleting work): a store that cannot keep a new token.
    pub fn set_failing_writes(&self, fail: bool) {
        if let Ok(mut flag) = self.fail_writes.lock() {
            *flag = fail;
        }
    }

    pub fn writes(&self) -> usize {
        self.writes.lock().map(|w| *w).unwrap_or_default()
    }

    pub fn peek(&self) -> Option<String> {
        self.value
            .lock()
            .ok()
            .and_then(|v| v.as_ref().map(|s| s.as_str().to_string()))
    }

    fn failing(&self) -> bool {
        self.fail.lock().map(|f| *f).unwrap_or(true)
    }
}

#[cfg(test)]
impl SecretStore for MemoryStore {
    fn get(&self) -> Result<Option<Zeroizing<String>>, StoreError> {
        if self.failing() {
            return Err(StoreError::Unavailable);
        }
        self.value
            .lock()
            .map(|v| v.clone())
            .map_err(|_| StoreError::Unavailable)
    }

    fn set(&self, secret: &str) -> Result<(), StoreError> {
        if self.failing() || self.fail_writes.lock().map(|f| *f).unwrap_or(true) {
            return Err(StoreError::Unavailable);
        }
        let mut slot = self.value.lock().map_err(|_| StoreError::Unavailable)?;
        *slot = Some(Zeroizing::new(secret.to_string()));
        if let Ok(mut w) = self.writes.lock() {
            *w += 1;
        }
        Ok(())
    }

    fn delete(&self) -> Result<(), StoreError> {
        if self.failing() {
            return Err(StoreError::Unavailable);
        }
        let mut slot = self.value.lock().map_err(|_| StoreError::Unavailable)?;
        *slot = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_follows_the_d0_layout() {
        assert_eq!(
            refresh_target("mydashboard", "https://api.mydashboard.com"),
            "mydashboard/https://api.mydashboard.com/refresh"
        );
    }

    /// The default build keeps the D1 entry name, so an existing session survives the update.
    #[test]
    fn default_namespace_keeps_the_existing_entry_name() {
        if crate::config::KEYRING_NAMESPACE == "mydashboard" {
            assert_eq!(
                refresh_target(crate::config::KEYRING_NAMESPACE, "http://localhost"),
                "mydashboard/http://localhost/refresh"
            );
        }
    }

    #[test]
    fn memory_store_round_trip_and_idempotent_delete() {
        let store = MemoryStore::default();
        assert_eq!(store.get().unwrap(), None);
        store.set("r1").unwrap();
        assert_eq!(store.get().unwrap().as_deref().map(String::as_str), Some("r1"));
        store.delete().unwrap();
        store.delete().unwrap();
        assert_eq!(store.get().unwrap(), None);
    }

    #[test]
    fn failing_store_reports_unavailable() {
        let store = MemoryStore::with_value("r1");
        store.set_failing(true);
        assert_eq!(store.get(), Err(StoreError::Unavailable));
        assert_eq!(store.set("x"), Err(StoreError::Unavailable));
        assert_eq!(store.delete(), Err(StoreError::Unavailable));
    }

    /// Real Credential Manager round trip with a throw-away target (`cargo test -- --ignored`). Never keeps
    /// anything: the entry is deleted at the end, also when an assertion fails half-way.
    #[test]
    #[ignore = "touches the real OS credential store"]
    fn keyring_round_trip_on_this_machine() {
        struct Cleanup(KeyringStore);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = self.0.delete();
            }
        }
        let store = Cleanup(KeyringStore::in_namespace("mydashboard-test", "https://keyring-test.invalid").unwrap());
        store.0.delete().unwrap();
        assert_eq!(store.0.get().unwrap(), None);
        store.0.set("test-value-not-a-token").unwrap();
        assert_eq!(
            store.0.get().unwrap().as_deref().map(String::as_str),
            Some("test-value-not-a-token")
        );
        store.0.delete().unwrap();
        assert_eq!(store.0.get().unwrap(), None);
    }
}
