/**
 * Unsaved drafts survive a forced logout (UX 2.3) and a reload: views
 * register a provider, the session-expiry handler flushes all providers to
 * sessionStorage, and the view takes its draft back after the next sign-in.
 *
 * L0W-01 (SR-L46): every draft belongs to one session scope
 * (`{userId}:{instanceId}`), carried in its key (`draftKey(scope, key)`).
 * Only the active scope can write, read or flush a draft:
 * - no active scope (signed out, no instance yet) → nothing is written,
 *   e.g. an editor unmounted by the logout itself;
 * - another user or instance becomes active → every draft of other scopes
 *   is deleted (shared device, instance switch);
 * - an explicit logout deletes all drafts (`clearAllDrafts`); a forced
 *   logout (session expired) keeps them for the same user.
 */
const PREFIX = "mydashboard_draft:";
const SCOPE_SEPARATOR = "|";
const providers = new Map();
let activeScope = null;
let activeUser = null;

/** Key of a draft within a session scope. */
export function draftKey(scope, key) {
  return `${scope}${SCOPE_SEPARATOR}${key}`;
}

/** `{userId}:{instanceId}`, or null when either is missing. */
export function draftScopeOf(userId, instanceId) {
  if (userId === undefined || userId === null || userId === "") return null;
  if (instanceId === undefined || instanceId === null || instanceId === "") return null;
  return `${userId}:${instanceId}`;
}

function scopeOfKey(key) {
  const index = String(key).indexOf(SCOPE_SEPARATOR);
  return index > 0 ? String(key).slice(0, index) : null;
}

const inActiveScope = (key) => activeScope !== null && scopeOfKey(key) === activeScope;

function storedKeys() {
  const keys = [];
  try {
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const name = sessionStorage.key(i);
      if (name && name.startsWith(PREFIX)) keys.push(name);
    }
  } catch {
    // storage unavailable
  }
  return keys;
}

function removeStored(predicate) {
  storedKeys().forEach((name) => {
    if (!predicate(name.slice(PREFIX.length))) return;
    try {
      sessionStorage.removeItem(name);
    } catch {
      // storage unavailable
    }
  });
}

/**
 * Sets the session the drafts belong to (called by AuthContext on every
 * render, so it is current before any view renders). A user without an
 * instance yet only drops the drafts of other users.
 */
export function setDraftScope(userId, instanceId) {
  const next = draftScopeOf(userId, instanceId);
  const user = userId === undefined || userId === null || userId === "" ? null : String(userId);
  if (next === activeScope && user === activeUser) return;
  activeScope = next;
  activeUser = user;
  if (next !== null) {
    removeStored((key) => scopeOfKey(key) !== next);
  } else if (user !== null) {
    const userPrefix = `${user}:`;
    removeStored((key) => !String(scopeOfKey(key) ?? "").startsWith(userPrefix));
  }
}

/** No session: drafts stay stored (forced logout) but nothing is written or read. */
export function endDraftScope() {
  activeScope = null;
  activeUser = null;
}

/** Explicit sign-out: every stored draft goes. */
export function clearAllDrafts() {
  removeStored(() => true);
}

/** Register `getDraft()` (returns serialisable data or null). Returns unregister. */
export function registerDraftProvider(key, getDraft) {
  providers.set(key, getDraft);
  return () => {
    if (providers.get(key) === getDraft) providers.delete(key);
  };
}

/** Persist every registered draft of the active scope. Called when the session expires. */
export function flushDrafts() {
  providers.forEach((getDraft, key) => {
    if (!inActiveScope(key)) return;
    try {
      const data = getDraft();
      if (data !== null && data !== undefined) {
        sessionStorage.setItem(PREFIX + key, JSON.stringify(data));
      }
    } catch {
      // storage unavailable or provider failed: nothing to restore later
    }
  });
}

/** Read and remove a stored draft of the active scope (null for any other scope). */
export function takeDraft(key) {
  if (!inActiveScope(key)) return null;
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    if (raw === null) return null;
    sessionStorage.removeItem(PREFIX + key);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Is there a stored draft for `key` in the active scope (L0WF-04: other scopes are invisible)? */
export function hasDraft(key) {
  if (!inActiveScope(key)) return false;
  try {
    return sessionStorage.getItem(PREFIX + key) !== null;
  } catch {
    return false;
  }
}

/** Store one draft right away (e.g. after a failed autosave); ignored outside the active scope. */
export function saveDraft(key, data) {
  if (!inActiveScope(key)) return;
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify(data));
  } catch {
    // storage unavailable
  }
}

/** Drop a stored draft once the server has the data. */
export function clearDraft(key) {
  try {
    sessionStorage.removeItem(PREFIX + key);
  } catch {
    // storage unavailable
  }
}
