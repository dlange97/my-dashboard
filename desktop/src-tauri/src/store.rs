//! Encrypted offline store of the checklist sync (D2; SR-C46, SR-C35, SR-C36, SR-C38; D0 4.1, 4.2, 4.5).
//!
//! Layout: one file per scope (userId, instanceId), `<app_local_data_dir>/store/<h>.bin`, with
//! `h` = the first 40 hex digits of SHA-256("mydashboard-store-v1|" + userId + "|" + instanceId).
//! File: `MDS1` | version | userId | instanceId (plain technical ids, as in the web store) | nonce (24 B) |
//! XChaCha20-Poly1305 ciphertext of the whole scope (queue, local copy, meta as JSON).
//! - AAD = `mydashboard-store|v1|<instanceId>|<userId>`: a file moved to another scope does not decrypt.
//! - A fresh random 192-bit nonce for every write; written atomically (`.tmp`, fsync, rename). No SQLite, so no
//!   `-wal` / `-shm` files with plain text.
//! - One random 256-bit key per scope in the OS credential store (`<namespace>/<origin>/store/<h>`), held in
//!   `Zeroizing`. A wipe deletes the key first (crypto-shredding), then the file. A file without a key is
//!   deleted when it is found; a key without a file holds no data and is overwritten when the scope comes back.
//!
//! Gate (SR-C46, SR-C37): every call names its scope; it is served only for the user of the stored session, and
//! only for an instance the server confirmed for that user (login / refresh in this process) or a scope that is
//! already on disk (offline start). Operations must carry that user and instance. Nothing about another user,
//! no key, no path and no file name ever crosses IPC.
//!
//! Limits: record 256 KiB, operation 64 KiB, meta value 64 KiB, queue 5000 operations, scope 32 MiB, 64 scopes.
//! Values are kept as JSON in memory while the app runs (not zeroized: the same data is in the web view).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub const MAX_RECORD_BYTES: usize = 256 * 1024;
pub const MAX_OPERATION_BYTES: usize = 64 * 1024;
pub const MAX_META_BYTES: usize = 64 * 1024;
pub const MAX_QUEUE: usize = 5000;
pub const MAX_SCOPE_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_SCOPES: usize = 64;
pub const MAX_ID_CHARS: usize = 128;
pub const MAX_META_KEY_CHARS: usize = 64;
/// Items in one call (ops, records or ids).
pub const MAX_BATCH: usize = 5000;
/// Instances remembered from one session response.
pub const MAX_MEMBERSHIPS: usize = 1000;

const MAGIC: &[u8; 4] = b"MDS1";
const FILE_VERSION: u8 = 1;
const NONCE_BYTES: usize = 24;
const KEY_BYTES: usize = 32;
const NAME_HEX: usize = 40;
const FILE_EXT: &str = "bin";
const TMP_EXT: &str = "tmp";
/// Upper bound of a file we are willing to read (scope cap + header + tag).
const MAX_FILE_BYTES: u64 = (MAX_SCOPE_BYTES + 1024) as u64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreError {
    /// Bad argument: shape, size, id, or an operation of another user or instance.
    Invalid,
    /// No session for this user, or the instance is not confirmed for it: nothing is read or written.
    Closed,
    /// A limit (queue, scope size, number of scopes).
    Full,
    /// The credential store or the file system failed (nothing was changed).
    Unavailable,
}

/// (userId, instanceId), both canonical UUIDs (SR-C43: parsed, not just length-checked).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Scope {
    pub user_id: String,
    pub instance_id: String,
}

impl Scope {
    pub fn validate(&self) -> Result<(), StoreError> {
        if is_uuid(&self.user_id) && is_uuid(&self.instance_id) {
            Ok(())
        } else {
            Err(StoreError::Invalid)
        }
    }

    fn hash(&self) -> String {
        let mut digest = Sha256::new();
        digest.update(b"mydashboard-store-v1|");
        digest.update(self.user_id.as_bytes());
        digest.update(b"|");
        digest.update(self.instance_id.as_bytes());
        let mut name = hex::encode(digest.finalize());
        name.truncate(NAME_HEX);
        name
    }

    fn aad(&self) -> Vec<u8> {
        format!("mydashboard-store|v1|{}|{}", self.instance_id, self.user_id).into_bytes()
    }
}

/// 8-4-4-4-12 hex digits.
pub fn is_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => *b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

/// Record and operation ids: 1..=128 printable ASCII characters.
pub fn id_ok(value: &str) -> bool {
    !value.is_empty() && value.len() <= MAX_ID_CHARS && value.bytes().all(|b| b.is_ascii_graphic())
}

/// Meta keys: 1..=64 of `[A-Za-z0-9_.:-]`.
pub fn meta_key_ok(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_META_KEY_CHARS
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
}

// ── Keys ────────────────────────────────────────────────────────────────────

/// Where the scope keys live. Names are `store/<h>`; the implementation adds namespace and origin.
pub trait KeyVault: Send + Sync {
    fn get(&self, name: &str) -> Result<Option<Zeroizing<String>>, StoreError>;
    fn set(&self, name: &str, secret: &str) -> Result<(), StoreError>;
    /// Idempotent.
    fn delete(&self, name: &str) -> Result<(), StoreError>;
}

/// Scope keys in the OS credential store, next to the refresh token: `<namespace>/<origin>/store/<h>`.
pub struct KeyringVault {
    namespace: String,
    origin: String,
}

impl KeyringVault {
    pub fn new(namespace: &str, origin: &str) -> Self {
        Self {
            namespace: namespace.to_string(),
            origin: origin.to_string(),
        }
    }

    pub fn target(namespace: &str, origin: &str, name: &str) -> String {
        format!("{namespace}/{origin}/{name}")
    }

    fn entry(&self, name: &str) -> Result<keyring::Entry, StoreError> {
        let target = Self::target(&self.namespace, &self.origin, name);
        keyring::Entry::new_with_target(&target, &self.namespace, &format!("{}/{name}", self.origin))
            .map_err(|_| StoreError::Unavailable)
    }
}

impl KeyVault for KeyringVault {
    fn get(&self, name: &str) -> Result<Option<Zeroizing<String>>, StoreError> {
        match self.entry(name)?.get_password() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(keyring::Error::BadEncoding(mut bytes)) => {
                zeroize::Zeroize::zeroize(&mut bytes);
                Ok(None)
            }
            Err(_) => Err(StoreError::Unavailable),
        }
    }

    fn set(&self, name: &str, secret: &str) -> Result<(), StoreError> {
        self.entry(name)?
            .set_password(secret)
            .map_err(|_| StoreError::Unavailable)
    }

    fn delete(&self, name: &str) -> Result<(), StoreError> {
        match self.entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(StoreError::Unavailable),
        }
    }
}

fn key_name(scope: &Scope) -> String {
    format!("store/{}", scope.hash())
}

fn random_bytes<const N: usize>() -> Result<Zeroizing<[u8; N]>, StoreError> {
    let mut bytes = Zeroizing::new([0u8; N]);
    getrandom::fill(bytes.as_mut()).map_err(|_| StoreError::Unavailable)?;
    Ok(bytes)
}

// ── Scope contents ──────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(deny_unknown_fields)]
struct ScopeData {
    ops: BTreeMap<String, Value>,
    records: BTreeMap<String, Value>,
    meta: BTreeMap<String, Value>,
}

impl ScopeData {
    fn is_empty(&self) -> bool {
        self.ops.is_empty() && self.records.is_empty() && self.meta.is_empty()
    }
}

struct Loaded {
    key: Zeroizing<[u8; KEY_BYTES]>,
    data: ScopeData,
}

// ── Encryption and the file format ──────────────────────────────────────────

fn header(scope: &Scope) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + 3 + scope.user_id.len() + scope.instance_id.len());
    out.extend_from_slice(MAGIC);
    out.push(FILE_VERSION);
    out.push(scope.user_id.len() as u8);
    out.extend_from_slice(scope.user_id.as_bytes());
    out.push(scope.instance_id.len() as u8);
    out.extend_from_slice(scope.instance_id.as_bytes());
    out
}

/// Header of a file: the scope it claims. `None`: not one of ours.
fn parse_header(bytes: &[u8]) -> Option<(Scope, usize)> {
    if bytes.len() < 6 || &bytes[..4] != MAGIC || bytes[4] != FILE_VERSION {
        return None;
    }
    let mut at = 5;
    let mut field = |bytes: &[u8]| -> Option<String> {
        let len = usize::from(*bytes.get(at)?);
        let value = bytes.get(at + 1..at + 1 + len)?;
        at += 1 + len;
        String::from_utf8(value.to_vec()).ok()
    };
    let user_id = field(bytes)?;
    let instance_id = field(bytes)?;
    let scope = Scope { user_id, instance_id };
    scope.validate().ok()?;
    Some((scope, at))
}

pub(crate) fn seal(scope: &Scope, key: &[u8; KEY_BYTES], plain: &[u8]) -> Result<Vec<u8>, StoreError> {
    let cipher = XChaCha20Poly1305::new_from_slice(key.as_ref()).map_err(|_| StoreError::Unavailable)?;
    let nonce_bytes = random_bytes::<NONCE_BYTES>()?;
    let nonce = XNonce::from(*nonce_bytes);
    let aad = scope.aad();
    let sealed = cipher
        .encrypt(&nonce, Payload { msg: plain, aad: &aad })
        .map_err(|_| StoreError::Unavailable)?;
    let mut out = header(scope);
    out.extend_from_slice(nonce_bytes.as_ref());
    out.extend_from_slice(&sealed);
    Ok(out)
}

/// Decrypts a file of `scope`. `None`: another scope, damaged, or encrypted with another key.
pub(crate) fn open(scope: &Scope, key: &[u8; KEY_BYTES], file: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let (claimed, at) = parse_header(file)?;
    if &claimed != scope {
        return None;
    }
    let nonce = file.get(at..at + NONCE_BYTES)?;
    let nonce = XNonce::try_from(nonce).ok()?;
    let sealed = file.get(at + NONCE_BYTES..)?;
    // D2-11: no stack copy of the key (`new_from_slice` reads the zeroized buffer directly).
    let cipher = XChaCha20Poly1305::new_from_slice(key.as_ref()).ok()?;
    let aad = scope.aad();
    cipher
        .decrypt(&nonce, Payload { msg: sealed, aad: &aad })
        .ok()
        .map(Zeroizing::new)
}

fn encode_key(key: &[u8; KEY_BYTES]) -> Zeroizing<String> {
    Zeroizing::new(hex::encode(key))
}

fn decode_key(value: &str) -> Option<Zeroizing<[u8; KEY_BYTES]>> {
    let mut key = Zeroizing::new([0u8; KEY_BYTES]);
    hex::decode_to_slice(value, key.as_mut()).ok()?;
    Some(key)
}

// ── The store ───────────────────────────────────────────────────────────────

#[derive(Default)]
struct Inner {
    /// User of the stored session (from the credential store); `None`: everything is closed.
    session_user: Option<String>,
    /// Instances the server confirmed for that user in this process (login / refresh). `None`: not known yet
    /// (offline start): only scopes already on disk open.
    members: Option<BTreeSet<String>>,
    /// Instances closed by a 403 until the server confirms them again.
    forbidden: BTreeSet<String>,
    loaded: BTreeMap<Scope, Loaded>,
    /// Session epoch (D2-01), incremented by every full wipe.
    epoch: u64,
}

pub struct Store<V: KeyVault> {
    dir: PathBuf,
    vault: V,
    inner: Mutex<Inner>,
}

/// Result of `get_meta`: `found` tells a stored `null` from a missing key.
#[derive(Serialize, Debug, PartialEq)]
pub struct MetaValue {
    pub found: bool,
    pub value: Value,
}

impl<V: KeyVault> Store<V> {
    /// Opens the store in `dir` (created if missing). Leftover `.tmp` files of an interrupted write go.
    pub fn new(dir: PathBuf, vault: V) -> Self {
        let store = Self {
            dir,
            vault,
            inner: Mutex::new(Inner::default()),
        };
        let _ = fs::create_dir_all(&store.dir);
        for path in store.files(TMP_EXT) {
            let _ = fs::remove_file(path);
        }
        store
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Inner>, StoreError> {
        self.inner.lock().map_err(|_| StoreError::Unavailable)
    }

    fn path(&self, scope: &Scope) -> PathBuf {
        self.dir.join(format!("{}.{FILE_EXT}", scope.hash()))
    }

    fn files(&self, ext: &str) -> Vec<PathBuf> {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        entries
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| path.extension().and_then(|e| e.to_str()) == Some(ext))
            .collect()
    }

    /// Scopes on disk (any user), from the plain headers. Runs with the store mutex held (`_held`), so it never
    /// races a write or a wipe (D2-02). Only a file that is definitively not ours goes: a header that was read and
    /// is not valid, or a valid header under another file name. A file that cannot be read right now (sharing
    /// violation by an antivirus or indexer, any I/O error) is skipped and kept.
    fn scopes_on_disk(&self, _held: &Inner) -> Vec<Scope> {
        let mut out = Vec::new();
        for path in self.files(FILE_EXT) {
            match read_header(&path) {
                Ok(Some(scope)) if path == self.path(&scope) => out.push(scope),
                Ok(_) => {
                    let _ = fs::remove_file(&path);
                }
                Err(_) => {}
            }
        }
        out
    }

    // ── session ─────────────────────────────────────────────────────────

    /// Session epoch (D2-01): every `wipe_all` increments it. A login or refresh reads it BEFORE talking to the
    /// server and hands it to `begin_session_at`; a logout or a rejected refresh in between makes that late
    /// transition a no-op instead of reopening the store.
    pub fn epoch(&self) -> u64 {
        self.lock().map(|inner| inner.epoch).unwrap_or(u64::MAX)
    }

    /// Start of the app: the stored session (if any) and what it may see. `None` with `definitive`: no token
    /// is stored, so nothing may stay (a token client wipes always, P5/D8).
    pub fn start(&self, session_user: Option<&str>, definitive: bool) -> Result<(), StoreError> {
        match session_user {
            Some(user) => self.begin_session(user, None),
            None if definitive => self.wipe_all(),
            None => {
                self.lock()?.session_user = None;
                Ok(())
            }
        }
    }

    /// Login or refresh of `user` (instances = `user.instances` of the response, if present). Data of every
    /// other user goes (SR-C35b).
    pub fn begin_session(&self, user: &str, instances: Option<&[String]>) -> Result<(), StoreError> {
        self.begin(user, instances, None).map(|_| ())
    }

    /// `begin_session` only if no wipe happened since `epoch` was read. `Ok(false)`: stale, nothing changed.
    pub fn begin_session_at(&self, epoch: u64, user: &str, instances: Option<&[String]>) -> Result<bool, StoreError> {
        self.begin(user, instances, Some(epoch))
    }

    fn begin(&self, user: &str, instances: Option<&[String]>, epoch: Option<u64>) -> Result<bool, StoreError> {
        let mut inner = self.lock()?;
        if epoch.is_some_and(|epoch| epoch != inner.epoch) {
            return Ok(false);
        }
        if !is_uuid(user) {
            self.wipe_all_locked(&mut inner)?;
            return Err(StoreError::Invalid);
        }
        let on_disk = self.scopes_on_disk(&inner);
        if inner.session_user.as_deref() != Some(user) {
            inner.members = None;
            inner.forbidden.clear();
            inner.loaded.retain(|scope, _| scope.user_id == user);
        }
        inner.session_user = Some(user.to_string());
        let mut doomed: Vec<Scope> = on_disk.iter().filter(|scope| scope.user_id != user).cloned().collect();
        if let Some(list) = instances {
            let members: BTreeSet<String> = list
                .iter()
                .filter(|id| is_uuid(id))
                .take(MAX_MEMBERSHIPS)
                .cloned()
                .collect();
            inner.forbidden.retain(|id| !members.contains(id));
            // SR-C35c: the server no longer lists the instance (access lost while offline): its scope goes.
            doomed.extend(
                on_disk
                    .iter()
                    .filter(|scope| scope.user_id == user && !members.contains(&scope.instance_id))
                    .cloned(),
            );
            inner.members = Some(members);
        }
        let mut result = Ok(true);
        for scope in doomed {
            if let Err(error) = self.wipe_locked(&mut inner, &scope) {
                result = Err(error);
            }
        }
        result
    }

    /// Logout, rejected refresh, broken session: every scope of every user, keys first.
    pub fn wipe_all(&self) -> Result<(), StoreError> {
        let mut inner = self.lock()?;
        self.wipe_all_locked(&mut inner)
    }

    fn wipe_all_locked(&self, inner: &mut Inner) -> Result<(), StoreError> {
        inner.epoch = inner.epoch.wrapping_add(1);
        inner.session_user = None;
        inner.members = None;
        inner.forbidden.clear();
        let mut scopes: BTreeSet<Scope> = inner.loaded.keys().cloned().collect();
        scopes.extend(self.scopes_on_disk(inner));
        let mut result = Ok(());
        for scope in scopes {
            if let Err(error) = self.wipe_locked(inner, &scope) {
                result = Err(error);
            }
        }
        inner.loaded.clear();
        for path in self.files(TMP_EXT) {
            let _ = fs::remove_file(path);
        }
        result
    }

    /// Key first (crypto-shredding), then the file. Fails only when neither went.
    fn wipe_locked(&self, inner: &mut Inner, scope: &Scope) -> Result<(), StoreError> {
        inner.loaded.remove(scope);
        let key_gone = self.vault.delete(&key_name(scope)).is_ok();
        let path = self.path(scope);
        let file_gone = match fs::remove_file(&path) {
            Ok(()) => true,
            Err(error) => error.kind() == std::io::ErrorKind::NotFound,
        };
        if key_gone || file_gone {
            Ok(())
        } else {
            Err(StoreError::Unavailable)
        }
    }

    // ── gate and loading ────────────────────────────────────────────────

    /// The scope may be used: the session user, and an instance the server confirmed (or, before the first
    /// confirmation in this process, a scope already on disk).
    fn gate(&self, inner: &Inner, scope: &Scope) -> Result<(), StoreError> {
        scope.validate()?;
        if inner.session_user.as_deref() != Some(scope.user_id.as_str()) {
            return Err(StoreError::Closed);
        }
        if inner.forbidden.contains(&scope.instance_id) {
            return Err(StoreError::Closed);
        }
        let allowed = match &inner.members {
            Some(members) => members.contains(&scope.instance_id),
            None => inner.loaded.contains_key(scope) || self.path(scope).is_file(),
        };
        if allowed {
            Ok(())
        } else {
            Err(StoreError::Closed)
        }
    }

    /// Reads the scope into memory. Missing file: `None`. A file without its key, or one that does not decrypt,
    /// is unusable for good: it is removed (with its key) and the scope starts empty.
    fn load<'a>(&self, inner: &'a mut Inner, scope: &Scope) -> Result<Option<&'a mut Loaded>, StoreError> {
        if !inner.loaded.contains_key(scope) {
            let path = self.path(scope);
            let bytes = match read_bounded(&path) {
                Ok(Some(bytes)) => bytes,
                Ok(None) => return Ok(None),
                Err(()) => return Err(StoreError::Unavailable),
            };
            let key = match self.vault.get(&key_name(scope))? {
                Some(value) => decode_key(&value),
                None => None,
            };
            let data = key.as_ref().and_then(|key| {
                let plain = open(scope, key, &bytes)?;
                serde_json::from_slice::<ScopeData>(&plain).ok()
            });
            match (key, data) {
                (Some(key), Some(data)) => {
                    inner.loaded.insert(scope.clone(), Loaded { key, data });
                }
                _ => {
                    let _ = self.wipe_locked(inner, scope);
                    return Ok(None);
                }
            }
        }
        Ok(inner.loaded.get_mut(scope))
    }

    fn read<T>(&self, scope: &Scope, empty: T, f: impl FnOnce(&ScopeData) -> T) -> Result<T, StoreError> {
        let mut inner = self.lock()?;
        self.gate(&inner, scope)?;
        Ok(match self.load(&mut inner, scope)? {
            Some(loaded) => f(&loaded.data),
            None => empty,
        })
    }

    /// Applies `f` to a copy of the scope, checks the limits, writes the file, then keeps the copy. On any
    /// error nothing changes (memory and disk keep the previous state).
    fn write(&self, scope: &Scope, f: impl FnOnce(&mut ScopeData) -> Result<(), StoreError>) -> Result<(), StoreError> {
        let mut inner = self.lock()?;
        self.gate(&inner, scope)?;
        let existing = self.load(&mut inner, scope)?;
        let (mut data, key) = match existing {
            Some(loaded) => (loaded.data.clone(), None),
            None => (ScopeData::default(), Some(random_bytes::<KEY_BYTES>()?)),
        };
        f(&mut data)?;
        if data.ops.len() > MAX_QUEUE {
            return Err(StoreError::Full);
        }
        if key.is_some() && data.is_empty() {
            return Ok(()); // nothing to keep: no file, no key
        }
        // Every kept scope has its file: the files are the scopes.
        if key.is_some() && self.files(FILE_EXT).len() >= MAX_SCOPES {
            return Err(StoreError::Full);
        }
        let plain = Zeroizing::new(serde_json::to_vec(&data).map_err(|_| StoreError::Invalid)?);
        if plain.len() > MAX_SCOPE_BYTES {
            return Err(StoreError::Full);
        }
        let key = match key {
            Some(fresh) => {
                // Key before file: a crash in between leaves a key without data, never data without a key.
                self.vault.set(&key_name(scope), &encode_key(&fresh))?;
                fresh
            }
            None => match inner.loaded.get(scope) {
                Some(loaded) => Zeroizing::new(*loaded.key),
                None => return Err(StoreError::Unavailable),
            },
        };
        let sealed = seal(scope, &key, &plain)?;
        write_atomic(&self.path(scope), &sealed).map_err(|_| StoreError::Unavailable)?;
        inner.loaded.insert(scope.clone(), Loaded { key, data });
        Ok(())
    }

    // ── StoragePort (sync-core) ─────────────────────────────────────────

    pub fn load_operations(&self, scope: &Scope) -> Result<Vec<Value>, StoreError> {
        self.read(scope, Vec::new(), |data| data.ops.values().cloned().collect())
    }

    pub fn put_operations(&self, scope: &Scope, ops: Vec<Value>) -> Result<(), StoreError> {
        bounded(&ops)?;
        let mut checked = Vec::with_capacity(ops.len());
        for op in ops {
            checked.push((operation_id(scope, &op)?, op));
        }
        self.write(scope, |data| {
            for (id, op) in checked {
                data.ops.insert(id, op);
            }
            Ok(())
        })
    }

    pub fn delete_operations(&self, scope: &Scope, ids: &[String]) -> Result<(), StoreError> {
        ids_ok(ids)?;
        self.write(scope, |data| {
            for id in ids {
                data.ops.remove(id);
            }
            Ok(())
        })
    }

    pub fn get_meta(&self, scope: &Scope, key: &str) -> Result<MetaValue, StoreError> {
        if !meta_key_ok(key) {
            return Err(StoreError::Invalid);
        }
        let missing = MetaValue {
            found: false,
            value: Value::Null,
        };
        self.read(scope, missing, |data| match data.meta.get(key) {
            Some(value) => MetaValue {
                found: true,
                value: value.clone(),
            },
            None => MetaValue {
                found: false,
                value: Value::Null,
            },
        })
    }

    pub fn set_meta(&self, scope: &Scope, key: &str, value: Value) -> Result<(), StoreError> {
        if !meta_key_ok(key) || json_len(&value) > MAX_META_BYTES {
            return Err(StoreError::Invalid);
        }
        let key = key.to_string();
        self.write(scope, |data| {
            data.meta.insert(key, value);
            Ok(())
        })
    }

    pub fn delete_meta(&self, scope: &Scope, key: &str) -> Result<(), StoreError> {
        if !meta_key_ok(key) {
            return Err(StoreError::Invalid);
        }
        self.write(scope, |data| {
            data.meta.remove(key);
            Ok(())
        })
    }

    pub fn put_records(&self, scope: &Scope, records: Vec<Value>) -> Result<(), StoreError> {
        bounded(&records)?;
        let mut checked = Vec::with_capacity(records.len());
        for record in records {
            checked.push((record_id(&record)?, record));
        }
        self.write(scope, |data| {
            for (id, record) in checked {
                data.records.insert(id, record);
            }
            Ok(())
        })
    }

    pub fn delete_records(&self, scope: &Scope, ids: &[String]) -> Result<(), StoreError> {
        ids_ok(ids)?;
        self.write(scope, |data| {
            for id in ids {
                data.records.remove(id);
            }
            Ok(())
        })
    }

    pub fn list_records(&self, scope: &Scope) -> Result<Vec<Value>, StoreError> {
        self.read(scope, Vec::new(), |data| data.records.values().cloned().collect())
    }

    pub fn clear_records(&self, scope: &Scope) -> Result<(), StoreError> {
        self.write(scope, |data| {
            data.records.clear();
            Ok(())
        })
    }

    /// Always allowed for a valid scope (a wipe never needs a session). `forbidden` (403 of the instance): the
    /// instance also stays closed until the server lists it again, so a late write cannot bring it back.
    pub fn wipe_scope(&self, scope: &Scope, forbidden: bool) -> Result<(), StoreError> {
        scope.validate()?;
        let mut inner = self.lock()?;
        if forbidden && inner.session_user.as_deref() == Some(scope.user_id.as_str()) {
            if let Some(members) = inner.members.as_mut() {
                members.remove(&scope.instance_id);
            }
            inner.forbidden.insert(scope.instance_id.clone());
        }
        self.wipe_locked(&mut inner, scope)
    }

    /// Scopes of the session user only (never another user's).
    pub fn list_scopes(&self) -> Result<Vec<Scope>, StoreError> {
        let inner = self.lock()?;
        let Some(user) = inner.session_user.clone() else {
            return Ok(Vec::new());
        };
        let mut scopes: BTreeSet<Scope> = inner.loaded.keys().filter(|s| s.user_id == user).cloned().collect();
        scopes.extend(self.scopes_on_disk(&inner).into_iter().filter(|s| s.user_id == user));
        Ok(scopes.into_iter().collect())
    }

    #[cfg(test)]
    pub(crate) fn file_of(&self, scope: &Scope) -> PathBuf {
        self.path(scope)
    }

    #[cfg(test)]
    pub(crate) fn vault(&self) -> &V {
        &self.vault
    }

    #[cfg(test)]
    pub(crate) fn forget_memory(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.loaded.clear();
        }
    }
}

fn json_len(value: &Value) -> usize {
    serde_json::to_vec(value).map(|v| v.len()).unwrap_or(usize::MAX)
}

fn bounded(items: &[Value]) -> Result<(), StoreError> {
    if items.len() > MAX_BATCH {
        Err(StoreError::Invalid)
    } else {
        Ok(())
    }
}

fn ids_ok(ids: &[String]) -> Result<(), StoreError> {
    if ids.len() <= MAX_BATCH && ids.iter().all(|id| id_ok(id)) {
        Ok(())
    } else {
        Err(StoreError::Invalid)
    }
}

/// SR-C46: an operation is an object of THIS scope: `opId` valid, `userId` and `instanceId` equal to the scope.
fn operation_id(scope: &Scope, op: &Value) -> Result<String, StoreError> {
    let object = op.as_object().ok_or(StoreError::Invalid)?;
    let id = object.get("opId").and_then(Value::as_str).filter(|id| id_ok(id));
    let user = object.get("userId").and_then(Value::as_str);
    let instance = object.get("instanceId").and_then(Value::as_str);
    match id {
        Some(id) if user == Some(scope.user_id.as_str()) && instance == Some(scope.instance_id.as_str()) => {
            if json_len(op) > MAX_OPERATION_BYTES {
                Err(StoreError::Invalid)
            } else {
                Ok(id.to_string())
            }
        }
        _ => Err(StoreError::Invalid),
    }
}

fn record_id(record: &Value) -> Result<String, StoreError> {
    let id = record
        .as_object()
        .and_then(|object| object.get("id"))
        .and_then(Value::as_str)
        .filter(|id| id_ok(id))
        .ok_or(StoreError::Invalid)?;
    if json_len(record) > MAX_RECORD_BYTES {
        return Err(StoreError::Invalid);
    }
    Ok(id.to_string())
}

/// `Ok(None)`: read, and not a header of ours (definitive). `Err`: could not be read now (keep the file).
fn read_header(path: &Path) -> std::io::Result<Option<Scope>> {
    use std::io::Read;
    let mut file = fs::File::open(path)?;
    let mut head = [0u8; 4 + 1 + 1 + 255 + 1 + 255];
    let mut filled = 0;
    while filled < head.len() {
        match file.read(&mut head[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(error) => return Err(error),
        }
    }
    Ok(parse_header(&head[..filled]).map(|(scope, _)| scope))
}

/// `Ok(None)`: no file. `Err`: unreadable or larger than any file we write.
fn read_bounded(path: &Path) -> Result<Option<Vec<u8>>, ()> {
    match fs::metadata(path) {
        Ok(meta) if meta.len() > MAX_FILE_BYTES => {
            let _ = fs::remove_file(path);
            Ok(None)
        }
        Ok(_) => fs::read(path).map(Some).map_err(|_| ()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(()),
    }
}

/// `.tmp` next to the target, flushed to disk, then renamed over it (atomic on the same volume).
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(TMP_EXT);
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Test vault in memory (also simulates a broken credential store).
#[cfg(test)]
#[derive(Default)]
pub struct MemoryVault {
    entries: Mutex<BTreeMap<String, String>>,
    fail: Mutex<bool>,
}

#[cfg(test)]
impl MemoryVault {
    pub fn names(&self) -> Vec<String> {
        self.entries
            .lock()
            .map(|e| e.keys().cloned().collect())
            .unwrap_or_default()
    }

    pub fn set_failing(&self, fail: bool) {
        if let Ok(mut flag) = self.fail.lock() {
            *flag = fail;
        }
    }

    fn failing(&self) -> bool {
        self.fail.lock().map(|f| *f).unwrap_or(true)
    }
}

#[cfg(test)]
impl KeyVault for MemoryVault {
    fn get(&self, name: &str) -> Result<Option<Zeroizing<String>>, StoreError> {
        if self.failing() {
            return Err(StoreError::Unavailable);
        }
        Ok(self
            .entries
            .lock()
            .map_err(|_| StoreError::Unavailable)?
            .get(name)
            .map(|v| Zeroizing::new(v.clone())))
    }

    fn set(&self, name: &str, secret: &str) -> Result<(), StoreError> {
        if self.failing() {
            return Err(StoreError::Unavailable);
        }
        self.entries
            .lock()
            .map_err(|_| StoreError::Unavailable)?
            .insert(name.to_string(), secret.to_string());
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), StoreError> {
        if self.failing() {
            return Err(StoreError::Unavailable);
        }
        self.entries.lock().map_err(|_| StoreError::Unavailable)?.remove(name);
        Ok(())
    }
}

#[cfg(test)]
mod tests;
