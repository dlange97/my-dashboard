//! Store tests on a throw-away directory with an in-memory key vault (SR-C46 test list).

use std::path::PathBuf;

use serde_json::json;

use super::*;

const USER_A: &str = "0b6f3a52-6f0e-4c1b-9a51-6d1c2a4e7f10";
const USER_B: &str = "7d2c9e41-1a3b-4f5c-8d6e-0f1a2b3c4d5e";
const INSTANCE_1: &str = "11111111-2222-4333-8444-555555555555";
const INSTANCE_2: &str = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const SENTINEL: &str = "SENTINEL-d2-7f3a9c";

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        let mut suffix = [0u8; 8];
        getrandom::fill(&mut suffix).unwrap();
        let dir = std::env::temp_dir().join(format!("mydashboard-store-test-{}", hex::encode(suffix)));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scope(user: &str, instance: &str) -> Scope {
    Scope {
        user_id: user.to_string(),
        instance_id: instance.to_string(),
    }
}

fn op(scope: &Scope, id: &str, title: &str) -> Value {
    json!({
        "opId": id, "deviceId": "d", "seq": 1, "instanceId": scope.instance_id, "userId": scope.user_id,
        "type": "item.update", "entityId": "e1", "payload": {"title": title}, "clientAt": "2026-12-25T10:00:00Z",
        "attempts": 0, "enqueuedAt": 1
    })
}

fn record(id: &str, title: &str) -> Value {
    json!({"id": id, "entityType": "item", "version": 1, "data": {"title": title}, "rootId": "t1"})
}

/// A store with a session of USER_A and INSTANCE_1, INSTANCE_2 confirmed.
fn store_for(dir: &TempDir) -> Store<MemoryVault> {
    let store = Store::new(dir.0.clone(), MemoryVault::default());
    store
        .begin_session(USER_A, Some(&[INSTANCE_1.to_string(), INSTANCE_2.to_string()]))
        .unwrap();
    store
}

fn files_in(dir: &TempDir) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(&dir.0)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn ids_are_parsed() {
    assert!(is_uuid(USER_A));
    for bad in [
        "",
        "x",
        "0b6f3a52-6f0e-4c1b-9a51-6d1c2a4e7f1",
        "0b6f3a52_6f0e-4c1b-9a51-6d1c2a4e7f10",
        "../../../../etc/passwd-aaaaaaaaaaaa",
    ] {
        assert!(!is_uuid(bad), "{bad}");
    }
    assert!(scope("not-a-uuid", INSTANCE_1).validate().is_err());
    assert!(meta_key_ok("cursor") && meta_key_ok("queueKeptSince"));
    assert!(!meta_key_ok("") && !meta_key_ok("a/b") && !meta_key_ok(&"k".repeat(65)));
    assert!(id_ok("op-1") && !id_ok("") && !id_ok("a b") && !id_ok(&"i".repeat(129)));
}

#[test]
fn a_file_without_its_key_is_unreadable_and_removed() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    store_for(&dir).put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    assert_eq!(files_in(&dir).len(), 1);
    // Another credential store (another Windows user, or the key was deleted): no key, no data.
    let other = store_for(&dir);
    assert!(other.load_operations(&a1).unwrap().is_empty());
    assert!(files_in(&dir).is_empty());
}

#[test]
fn reload_from_disk_with_the_same_vault() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store
        .put_operations(&a1, vec![op(&a1, "op1", "x"), op(&a1, "op2", "y")])
        .unwrap();
    store.put_records(&a1, vec![record("r1", "one")]).unwrap();
    store.set_meta(&a1, "cursor", json!("c7")).unwrap();
    store.set_meta(&a1, "nothing", Value::Null).unwrap();
    store.delete_operations(&a1, &["op2".to_string()]).unwrap();

    // Restart offline: memory gone, no membership, same credential store.
    store.forget_memory();
    store.start(Some(USER_A), false).unwrap();
    let ops = store.load_operations(&a1).unwrap();
    assert_eq!(ops.len(), 1);
    assert_eq!(ops[0]["opId"], "op1");
    assert_eq!(store.list_records(&a1).unwrap(), vec![record("r1", "one")]);
    assert_eq!(
        store.get_meta(&a1, "cursor").unwrap(),
        MetaValue {
            found: true,
            value: json!("c7")
        }
    );
    assert_eq!(
        store.get_meta(&a1, "nothing").unwrap(),
        MetaValue {
            found: true,
            value: Value::Null
        }
    );
    assert_eq!(
        store.get_meta(&a1, "missing").unwrap(),
        MetaValue {
            found: false,
            value: Value::Null
        }
    );
    store.clear_records(&a1).unwrap();
    assert!(store.list_records(&a1).unwrap().is_empty());
    assert_eq!(
        store.load_operations(&a1).unwrap().len(),
        1,
        "clearRecords keeps the queue"
    );
}

/// SR-C46: the sentinel of a title is not in any file of the store directory; there are no -wal / -shm files.
#[test]
fn no_plain_text_on_disk() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", SENTINEL)]).unwrap();
    store.put_records(&a1, vec![record("r1", SENTINEL)]).unwrap();
    store.set_meta(&a1, "attention", json!([{"title": SENTINEL}])).unwrap();
    let names = files_in(&dir);
    assert_eq!(names.len(), 1);
    assert!(
        names[0].ends_with(".bin") && names[0].len() == NAME_HEX + 4,
        "{names:?}"
    );
    assert!(!names[0].contains(USER_A) && !names[0].contains(INSTANCE_1));
    for name in &names {
        let bytes = fs::read(dir.0.join(name)).unwrap();
        let text = String::from_utf8_lossy(&bytes);
        assert!(!text.contains(SENTINEL), "sentinel in {name}");
        assert!(!text.contains("item.update") && !text.contains("payload"));
        assert!(!name.ends_with("-wal") && !name.ends_with("-shm"));
    }
}

#[test]
fn every_write_uses_a_fresh_nonce() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.set_meta(&a1, "cursor", json!("same")).unwrap();
    let first = fs::read(store.file_of(&a1)).unwrap();
    store.set_meta(&a1, "cursor", json!("same")).unwrap();
    let second = fs::read(store.file_of(&a1)).unwrap();
    let (_, at) = parse_header(&first).unwrap();
    assert_eq!(first.len(), second.len());
    assert_ne!(
        first[at..at + NONCE_BYTES],
        second[at..at + NONCE_BYTES],
        "nonce reused"
    );
    assert_ne!(first, second);
}

#[test]
fn aad_binds_the_scope() {
    let key = [7u8; KEY_BYTES];
    let a1 = scope(USER_A, INSTANCE_1);
    let b1 = scope(USER_B, INSTANCE_1);
    let a2 = scope(USER_A, INSTANCE_2);
    let sealed = seal(&a1, &key, b"{\"ops\":{},\"records\":{},\"meta\":{}}").unwrap();
    assert!(open(&a1, &key, &sealed).is_some());
    assert!(open(&b1, &key, &sealed).is_none(), "another user");
    assert!(open(&a2, &key, &sealed).is_none(), "another instance");
    assert!(open(&a1, &[8u8; KEY_BYTES], &sealed).is_none(), "another key");

    // The same ciphertext under the header of another scope (AAD swap) does not decrypt.
    let (_, at) = parse_header(&sealed).unwrap();
    let mut swapped = header(&a2);
    swapped.extend_from_slice(&sealed[at..]);
    assert!(open(&a2, &key, &swapped).is_none());

    // One flipped bit anywhere after the header: refused.
    let mut tampered = sealed.clone();
    let last = tampered.len() - 1;
    tampered[last] ^= 1;
    assert!(open(&a1, &key, &tampered).is_none());
}

/// SR-C46: an operation of another instance or user is refused, so is a malformed one.
#[test]
fn operations_must_belong_to_the_scope() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let a2 = scope(USER_A, INSTANCE_2);
    let b1 = scope(USER_B, INSTANCE_1);
    let store = store_for(&dir);
    assert_eq!(
        store.put_operations(&a1, vec![op(&a2, "op1", "x")]),
        Err(StoreError::Invalid)
    );
    assert_eq!(
        store.put_operations(&a1, vec![op(&b1, "op1", "x")]),
        Err(StoreError::Invalid)
    );
    let mut no_id = op(&a1, "op1", "x");
    no_id.as_object_mut().unwrap().remove("opId");
    assert_eq!(store.put_operations(&a1, vec![no_id]), Err(StoreError::Invalid));
    assert_eq!(store.put_operations(&a1, vec![json!("text")]), Err(StoreError::Invalid));
    // One bad op refuses the whole call.
    assert_eq!(
        store.put_operations(&a1, vec![op(&a1, "ok", "x"), op(&a2, "bad", "x")]),
        Err(StoreError::Invalid)
    );
    assert!(store.load_operations(&a1).unwrap().is_empty());
    assert!(files_in(&dir).is_empty());
    assert_eq!(
        store.put_records(&a1, vec![json!({"entityType": "item"})]),
        Err(StoreError::Invalid)
    );
}

#[test]
fn only_the_session_user_and_confirmed_instances() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let b1 = scope(USER_B, INSTANCE_1);
    let unknown = scope(USER_A, "99999999-9999-4999-8999-999999999999");
    let store = store_for(&dir);
    assert_eq!(
        store.put_operations(&b1, vec![op(&b1, "op1", "x")]),
        Err(StoreError::Closed)
    );
    assert_eq!(store.load_operations(&b1), Err(StoreError::Closed));
    assert_eq!(store.set_meta(&unknown, "cursor", json!(1)), Err(StoreError::Closed));

    let closed = Store::new(dir.0.clone(), MemoryVault::default());
    assert_eq!(
        closed.put_operations(&a1, vec![op(&a1, "op1", "x")]),
        Err(StoreError::Closed)
    );
    assert_eq!(closed.list_scopes().unwrap(), Vec::<Scope>::new());
}

#[test]
fn list_scopes_returns_only_the_session_user() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let a2 = scope(USER_A, INSTANCE_2);
    let store = store_for(&dir);
    store.set_meta(&a1, "cursor", json!(1)).unwrap();
    store.set_meta(&a2, "cursor", json!(2)).unwrap();
    assert_eq!(store.list_scopes().unwrap(), vec![a1.clone(), a2.clone()]);
    store.begin_session(USER_B, Some(&[INSTANCE_1.to_string()])).unwrap();
    assert_eq!(store.list_scopes().unwrap(), Vec::<Scope>::new());
}

/// SR-C35b: another user signing in removes the data and keys of every other user.
#[test]
fn another_user_wipes_the_previous_one() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    assert_eq!(store.vault().names().len(), 1);
    store.begin_session(USER_B, Some(&[INSTANCE_1.to_string()])).unwrap();
    assert!(files_in(&dir).is_empty());
    assert!(store.vault().names().is_empty());
    store.begin_session(USER_A, Some(&[INSTANCE_1.to_string()])).unwrap();
    assert!(store.load_operations(&a1).unwrap().is_empty());
}

#[test]
fn wipe_scope_deletes_key_and_file() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let a2 = scope(USER_A, INSTANCE_2);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.put_operations(&a2, vec![op(&a2, "op2", "x")]).unwrap();
    let a1_key = key_name(&a1);
    store.wipe_scope(&a1, false).unwrap();
    assert!(!store.file_of(&a1).exists());
    assert!(!store.vault().names().contains(&a1_key));
    assert_eq!(store.load_operations(&a2).unwrap().len(), 1, "other scopes stay");
    // Not forbidden: the instance is still confirmed, the scope can start again (retention case).
    store.set_meta(&a1, "createdAt", json!(1)).unwrap();
}

#[test]
fn forbidden_instance_stays_closed_until_confirmed_again() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.wipe_scope(&a1, true).unwrap();
    assert_eq!(
        store.put_operations(&a1, vec![op(&a1, "late", "x")]),
        Err(StoreError::Closed)
    );
    assert!(
        !store.file_of(&a1).exists(),
        "a late write does not bring the scope back"
    );
    // A refresh without the instance keeps it closed; one that lists it again opens it.
    store.begin_session(USER_A, Some(&[INSTANCE_2.to_string()])).unwrap();
    assert_eq!(store.set_meta(&a1, "cursor", json!(1)), Err(StoreError::Closed));
    store.begin_session(USER_A, Some(&[INSTANCE_1.to_string()])).unwrap();
    store.set_meta(&a1, "cursor", json!(1)).unwrap();
}

/// SR-C44 / P5-D8: logout or a rejected refresh removes every key and file; afterwards everything is closed.
#[test]
fn wipe_all_removes_every_key_and_file() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let a2 = scope(USER_A, INSTANCE_2);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.put_records(&a2, vec![record("r", "x")]).unwrap();
    fs::write(dir.0.join("leftover.tmp"), b"x").unwrap();
    assert_eq!(store.vault().names().len(), 2);
    store.wipe_all().unwrap();
    assert!(files_in(&dir).is_empty(), "{:?}", files_in(&dir));
    assert!(store.vault().names().is_empty());
    assert_eq!(
        store.put_operations(&a1, vec![op(&a1, "late", "x")]),
        Err(StoreError::Closed)
    );
    assert_eq!(store.list_scopes().unwrap(), Vec::<Scope>::new());
}

#[test]
fn start_without_a_stored_session_wipes_everything() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.forget_memory();
    // Credential store busy (not definitive): nothing is deleted, everything is closed.
    store.start(None, false).unwrap();
    assert!(store.file_of(&a1).exists());
    assert_eq!(store.load_operations(&a1), Err(StoreError::Closed));
    // Definitively no token: wipe.
    store.start(None, true).unwrap();
    assert!(files_in(&dir).is_empty());
    assert!(store.vault().names().is_empty());
}

#[test]
fn a_damaged_file_or_a_missing_key_is_dropped() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.forget_memory();
    let path = store.file_of(&a1);
    let mut bytes = fs::read(&path).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 0x80;
    fs::write(&path, &bytes).unwrap();
    assert!(store.load_operations(&a1).unwrap().is_empty());
    assert!(!path.exists());
    assert!(store.vault().names().is_empty(), "its key goes too");

    // A file whose header names another scope than its file name: not ours, removed.
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    let a2 = scope(USER_A, INSTANCE_2);
    fs::rename(store.file_of(&a1), store.file_of(&a2)).unwrap();
    store.forget_memory();
    assert!(store.load_operations(&a2).unwrap().is_empty());
    assert_eq!(store.list_scopes().unwrap(), Vec::<Scope>::new());
    assert!(files_in(&dir).is_empty());
}

#[test]
fn limits() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    let big = "x".repeat(MAX_RECORD_BYTES);
    assert_eq!(
        store.put_records(&a1, vec![record("r1", &big)]),
        Err(StoreError::Invalid)
    );
    assert_eq!(
        store.put_operations(&a1, vec![op(&a1, "op1", &"x".repeat(MAX_OPERATION_BYTES))]),
        Err(StoreError::Invalid)
    );
    assert_eq!(
        store.set_meta(&a1, "cursor", json!("x".repeat(MAX_META_BYTES))),
        Err(StoreError::Invalid)
    );
    assert_eq!(store.set_meta(&a1, "bad key", json!(1)), Err(StoreError::Invalid));
    let ops: Vec<Value> = (0..MAX_QUEUE).map(|i| op(&a1, &format!("op{i}"), "x")).collect();
    store.put_operations(&a1, ops).unwrap();
    assert_eq!(
        store.put_operations(&a1, vec![op(&a1, "one-more", "x")]),
        Err(StoreError::Full),
        "queue <= 5000"
    );
    assert_eq!(store.load_operations(&a1).unwrap().len(), MAX_QUEUE, "nothing changed");
    let too_many: Vec<String> = (0..=MAX_BATCH).map(|i| format!("id{i}")).collect();
    assert_eq!(store.delete_records(&a1, &too_many), Err(StoreError::Invalid));
}

#[test]
fn a_broken_credential_store_changes_nothing() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.vault().set_failing(true);
    assert_eq!(
        store.put_operations(&a1, vec![op(&a1, "op1", "x")]),
        Err(StoreError::Unavailable)
    );
    assert!(files_in(&dir).is_empty(), "no data without its key");
    store.vault().set_failing(false);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.forget_memory();
    store.vault().set_failing(true);
    assert_eq!(store.load_operations(&a1), Err(StoreError::Unavailable));
    assert!(store.file_of(&a1).exists(), "a busy credential store deletes nothing");
}

#[test]
fn empty_writes_create_nothing() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.delete_operations(&a1, &["x".to_string()]).unwrap();
    store.clear_records(&a1).unwrap();
    assert!(files_in(&dir).is_empty());
    assert!(store.vault().names().is_empty());
}

/// SR-C35c: a refresh that no longer lists an instance (access lost while offline) removes its scope.
#[test]
fn an_instance_the_server_no_longer_lists_is_wiped() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let a2 = scope(USER_A, INSTANCE_2);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.put_operations(&a2, vec![op(&a2, "op2", "x")]).unwrap();
    // Offline start: no list yet, both scopes on disk are usable.
    store.forget_memory();
    store.start(Some(USER_A), false).unwrap();
    assert_eq!(store.load_operations(&a1).unwrap().len(), 1);
    // The server lists INSTANCE_2 only.
    store.begin_session(USER_A, Some(&[INSTANCE_2.to_string()])).unwrap();
    assert!(!store.file_of(&a1).exists());
    assert_eq!(store.load_operations(&a1), Err(StoreError::Closed));
    assert_eq!(store.load_operations(&a2).unwrap().len(), 1);
    // A refresh without `instances` changes nothing.
    store.begin_session(USER_A, None).unwrap();
    assert_eq!(store.load_operations(&a2).unwrap().len(), 1);
}

/// Real OS credential store with a throw-away namespace (`cargo test -- --ignored`). Never touches the
/// `mydashboard/...` entries; everything it creates is deleted at the end, also on a failed assertion.
#[test]
#[ignore = "touches the real OS credential store"]
fn keyring_vault_round_trip_and_wipe_on_this_machine() {
    struct Cleanup(Store<KeyringVault>);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = self.0.wipe_all();
        }
    }
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = Cleanup(Store::new(
        dir.0.clone(),
        KeyringVault::new("mydashboard-d2-test", "https://store-test.invalid"),
    ));
    store.0.begin_session(USER_A, Some(&[INSTANCE_1.to_string()])).unwrap();
    store.0.put_operations(&a1, vec![op(&a1, "op1", SENTINEL)]).unwrap();
    let name = key_name(&a1);
    let key = store
        .0
        .vault()
        .get(&name)
        .unwrap()
        .expect("key in the credential store");
    assert_eq!(key.len(), KEY_BYTES * 2);
    let bytes = fs::read(store.0.file_of(&a1)).unwrap();
    assert!(!String::from_utf8_lossy(&bytes).contains(SENTINEL));
    store.0.forget_memory();
    assert_eq!(
        store.0.load_operations(&a1).unwrap().len(),
        1,
        "read back with the stored key"
    );
    store.0.wipe_all().unwrap();
    assert_eq!(store.0.vault().get(&name).unwrap(), None, "key deleted");
    assert!(files_in(&dir).is_empty());
}

/// D2-01: a session transition read before a wipe is a no-op after it.
#[test]
fn stale_session_transition_is_ignored() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    let before = store.epoch();
    store.wipe_all().unwrap();
    assert_ne!(store.epoch(), before);
    assert_eq!(
        store.begin_session_at(before, USER_A, Some(&[INSTANCE_1.to_string()])),
        Ok(false)
    );
    assert_eq!(store.set_meta(&a1, "cursor", json!(1)), Err(StoreError::Closed));
    let now = store.epoch();
    assert_eq!(
        store.begin_session_at(now, USER_A, Some(&[INSTANCE_1.to_string()])),
        Ok(true)
    );
    store.set_meta(&a1, "cursor", json!(1)).unwrap();
}

/// D2-02: a file that is not ours (bad header, or a valid header under another name) goes; a valid file that
/// cannot be read right now stays.
#[test]
fn only_definitively_invalid_files_are_removed() {
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    fs::write(dir.0.join("garbage.bin"), b"not a store file").unwrap();
    fs::write(dir.0.join(format!("{}.bin", "0".repeat(NAME_HEX))), header(&a1)).unwrap();
    assert_eq!(store.list_scopes().unwrap(), vec![a1.clone()]);
    let names = files_in(&dir);
    assert_eq!(names.len(), 1, "{names:?}");
    assert!(store.file_of(&a1).exists());
}

/// D2-02 on Windows: a scope file held open without sharing (antivirus, indexer) is skipped, not deleted.
#[cfg(windows)]
#[test]
fn a_file_locked_by_another_process_is_kept() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = TempDir::new();
    let a1 = scope(USER_A, INSTANCE_1);
    let store = store_for(&dir);
    store.put_operations(&a1, vec![op(&a1, "op1", "x")]).unwrap();
    store.forget_memory();
    {
        let _lock = fs::OpenOptions::new()
            .read(true)
            // FILE_SHARE_DELETE only: opening for read fails (sharing violation), deleting would still succeed.
            .share_mode(0x4)
            .open(store.file_of(&a1))
            .unwrap();
        let _ = store.list_scopes();
        store.begin_session(USER_A, Some(&[INSTANCE_1.to_string()])).unwrap();
    }
    assert!(
        store.file_of(&a1).exists(),
        "a transient I/O error never deletes a scope"
    );
    assert_eq!(store.load_operations(&a1).unwrap().len(), 1, "and it is still readable");
}
