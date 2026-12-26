/**
 * Only same-app paths are accepted as `returnTo` — prevents open redirects
 * after sign-in (SEC-06). Accepted: one leading "/" followed by a non-"/"
 * character, no backslash and no control or whitespace characters (the URL
 * parser strips tab/CR/LF, so "/<TAB>/evil.example" would otherwise turn
 * into "//evil.example"). The path part is also checked after
 * percent-decoding (%2f, %5c, %09, %0a, ...) and must not start with a
 * scheme ("/javascript:...", "/https://..."). Query and hash keep
 * percent-encoded text such as "%20".
 */
const BASE = "http://returnto.invalid";
const MAX_LENGTH = 2048;
const BACKSLASH = 0x5c;

/** C0/C1 controls, DEL, line/paragraph separators and byte-order mark: never valid in a path. */
function isControl(code) {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029 || code === 0xfeff;
}

/** Unicode white space (space, NBSP, Ogham, en/em spaces, narrow NBSP, ideographic, ...). */
function isSpace(code) {
  return (
    code === 0x20 ||
    code === 0xa0 ||
    code === 0x1680 ||
    code === 0x180e ||
    (code >= 0x2000 && code <= 0x200f) ||
    (code >= 0x202f && code <= 0x2030) ||
    code === 0x205f ||
    code === 0x2060 ||
    code === 0x3000
  );
}

function hasForbiddenChar(text, { spaces }) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === BACKSLASH || isControl(code) || (spaces && isSpace(code))) return true;
  }
  return false;
}

/** "." and ".." segments are collapsed by the URL parser ("/..//evil" becomes "//evil"). */
function hasDotSegment(path) {
  return path.split("/").some((segment) => segment === "." || segment === "..");
}

function isSafePath(path) {
  if (hasForbiddenChar(path, { spaces: true })) return false;
  if (hasDotSegment(path)) return false;
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  return !/^\/+[a-z][a-z0-9+.-]*:/i.test(path);
}

export function safeReturnTo(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return null;
  // Whole value (path, query, hash): no backslash or control character.
  if (hasForbiddenChar(value, { spaces: false })) return null;

  const cut = value.search(/[?#]/);
  const rawPath = cut === -1 ? value : value.slice(0, cut);
  if (!isSafePath(rawPath)) return null;
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (!isSafePath(decodedPath)) return null;

  // Final check with the parser the browser uses: must stay on this origin.
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE || url.pathname.startsWith("//")) return null;
  } catch {
    return null;
  }
  if (value.startsWith("/login")) return null;
  return value;
}
