/**
 * Rich-text helpers for notes (pure TypeScript, no DOM).
 *
 * `sanitizeRichText` mirrors frontend/src/utils/sanitizeRichText.js:
 *  - tags: the TipTap StarterKit v3 + TextStyle + Color + Link schema,
 *  - links: http(s), mailto, tel and relative/anchor only,
 *  - style: only `color: <hex | rgb()/rgba() | named>`,
 *  - class: only `language-*` (code block language).
 * It is built on the htmlparser2 tokenizer and re-serialises the HTML itself,
 * so nothing the parser produced is ever echoed back unchecked.
 */
import { Parser } from "htmlparser2";

const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "s", "strike", "del", "u", "code",
  "pre", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li",
  "hr", "a", "span",
]);

const VOID_TAGS = new Set(["br", "hr"]);

// Elements whose whole content is dropped (not only the tag itself).
const DROP_CONTENT_TAGS = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed",
  "noscript", "noembed", "noframes", "template", "textarea", "title",
  "svg", "math", "applet", "head", "select", "option", "xmp", "plaintext",
]);

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-z]{3,20})$/i;
const SAFE_CLASS = /^language-[a-z0-9_+-]+$/i;
const SAFE_SCHEME = /^(https?|mailto|tel)$/i;

const BLOCK_TAGS = new Set([
  "p", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li",
  "pre", "hr", "br",
]);

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

/**
 * Browsers ignore whitespace, control and zero-width characters inside a URL
 * scheme ("java\tscript:"), so they are removed before the scheme is checked.
 */
function stripInvisible(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const c = ch.codePointAt(0) as number;
    const invisible =
      c <= 0x20 ||
      (c >= 0x7f && c <= 0x9f) ||
      (c >= 0x200b && c <= 0x200f) ||
      c === 0x2028 ||
      c === 0x2029 ||
      c === 0xfeff;
    if (!invisible) out += ch;
  }
  return out;
}

/** True for http(s), mailto, tel and scheme-less (relative / anchor) URLs. */
export function isSafeUrl(raw: string): boolean {
  // Browsers ignore whitespace/control characters inside the scheme
  // ("java\tscript:"), so strip them before looking at it.
  const value = stripInvisible(raw);
  if (value === "") return false;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  if (scheme) return SAFE_SCHEME.test(scheme[1]);
  // A colon before any "/", "?" or "#" would still be a scheme-like prefix.
  const firstDelim = value.search(/[/?#]/);
  const head = firstDelim === -1 ? value : value.slice(0, firstDelim);
  return !head.includes(":");
}

/** Only http(s), mailto, tel may be opened via Linking from a note. */
export function isOpenableUrl(raw: string): boolean {
  const value = stripInvisible(raw);
  return /^(https?:\/\/|mailto:|tel:)/i.test(value);
}

function safeStyle(value: string): string | null {
  const colors = value
    .split(";")
    .map((decl) => {
      const idx = decl.indexOf(":");
      return idx === -1
        ? null
        : ([decl.slice(0, idx), decl.slice(idx + 1)] as const);
    })
    .filter(
      (pair): pair is readonly [string, string] =>
        pair !== null &&
        pair[0].trim().toLowerCase() === "color" &&
        SAFE_COLOR.test(pair[1].trim()),
    )
    .map(([, v]) => `color: ${v.trim()}`);
  return colors.length > 0 ? colors[colors.length - 1] : null;
}

function safeClass(value: string): string | null {
  const classes = value.split(/\s+/).filter((c) => SAFE_CLASS.test(c));
  return classes.length > 0 ? classes.join(" ") : null;
}

function buildAttrs(
  tag: string,
  attribs: Record<string, string>,
): string {
  const out: string[] = [];
  const add = (name: string, value: string) =>
    out.push(` ${name}="${escapeAttr(value)}"`);

  if (tag === "a") {
    const href = attribs.href;
    if (typeof href === "string" && isSafeUrl(href)) add("href", href.trim());
    if (attribs.target === "_blank") {
      add("target", "_blank");
      add("rel", "noopener noreferrer nofollow");
    }
  }
  if (tag === "ol" && /^\d{1,9}$/.test(attribs.start ?? "")) {
    add("start", attribs.start);
  }
  if (typeof attribs.class === "string") {
    const cls = safeClass(attribs.class);
    if (cls) add("class", cls);
  }
  if (typeof attribs.style === "string") {
    const style = safeStyle(attribs.style);
    if (style) add("style", style);
  }
  return out.join("");
}

interface StackEntry {
  name: string;
  emitted: boolean;
}

/**
 * L0M-04 (defence in depth): the backend refuses note HTML nested deeper than 64 elements, so a stored note never
 * reaches this limit. Deeper elements are unwrapped (their text stays); valid notes are unchanged.
 */
export const MAX_RICH_TEXT_DEPTH = 64;

/**
 * Sanitizes note HTML before it is loaded into the editor or sent to the API.
 * Returns an empty string for non-string input.
 */
export function sanitizeRichText(html: unknown): string {
  if (typeof html !== "string" || html === "") return "";
  let out = "";
  const stack: StackEntry[] = [];
  let depth = 0; // emitted elements currently open
  // Depth inside a drop-content element (script, iframe, ...).
  let dropDepth = 0;
  let dropName = "";

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const tag = name.toLowerCase();
        if (dropDepth > 0) {
          if (tag === dropName) dropDepth += 1;
          return;
        }
        if (DROP_CONTENT_TAGS.has(tag)) {
          dropDepth = 1;
          dropName = tag;
          return;
        }
        if (!ALLOWED_TAGS.has(tag)) {
          // Unknown tag: unwrap (children kept, tag removed).
          if (!VOID_TAGS.has(tag)) stack.push({ name: tag, emitted: false });
          return;
        }
        if (!VOID_TAGS.has(tag) && depth >= MAX_RICH_TEXT_DEPTH) {
          stack.push({ name: tag, emitted: false });
          return;
        }
        out += `<${tag}${buildAttrs(tag, attribs)}>`;
        if (!VOID_TAGS.has(tag)) {
          stack.push({ name: tag, emitted: true });
          depth += 1;
        }
      },
      ontext(text) {
        if (dropDepth > 0) return;
        out += escapeHtml(text);
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (dropDepth > 0) {
          if (tag === dropName) {
            dropDepth -= 1;
            if (dropDepth === 0) dropName = "";
          }
          return;
        }
        if (VOID_TAGS.has(tag)) return;
        let idx = -1;
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          if (stack[i].name === tag) {
            idx = i;
            break;
          }
        }
        if (idx === -1) return;
        while (stack.length > idx) {
          const entry = stack.pop() as StackEntry;
          if (entry.emitted) {
            out += `</${entry.name}>`;
            depth -= 1;
          }
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  while (stack.length > 0) {
    const entry = stack.pop() as StackEntry;
    if (entry.emitted) out += `</${entry.name}>`;
  }
  return out;
}

const HTML_HINT =
  /<\/?(p|br|strong|b|em|i|s|u|del|strike|code|pre|blockquote|h[1-6]|ul|ol|li|hr|a|span|div)(\s[^>]*)?\/?>/i;

/** True when the stored note content looks like HTML (TipTap) not plain text. */
export function looksLikeHtml(content: string): boolean {
  return HTML_HINT.test(content);
}

/** Plain text (legacy mobile notes) to paragraphs; one `<p>` per non-empty line. */
export function plainTextToHtml(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
}

/**
 * Content of a stored note ready for the editor/renderer: HTML is sanitized,
 * legacy plain text becomes paragraphs. Existing HTML is never flattened.
 */
export function toEditorHtml(content: string | null | undefined): string {
  if (typeof content !== "string" || content === "") return "";
  return looksLikeHtml(content)
    ? sanitizeRichText(content)
    : plainTextToHtml(content);
}

/** Plain-text preview (list view): tags removed, blocks separated by a space. */
export function htmlToPlainText(content: string | null | undefined): string {
  if (typeof content !== "string" || content === "") return "";
  if (!looksLikeHtml(content)) return content.replace(/\s+/g, " ").trim();
  let text = "";
  let dropDepth = 0;
  let dropName = "";
  const parser = new Parser(
    {
      onopentag(name) {
        const tag = name.toLowerCase();
        if (dropDepth > 0) {
          if (tag === dropName) dropDepth += 1;
          return;
        }
        if (DROP_CONTENT_TAGS.has(tag)) {
          dropDepth = 1;
          dropName = tag;
          return;
        }
        if (BLOCK_TAGS.has(tag)) text += " ";
      },
      ontext(t) {
        if (dropDepth === 0) text += t;
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (dropDepth > 0) {
          if (tag === dropName) {
            dropDepth -= 1;
            if (dropDepth === 0) dropName = "";
          }
          return;
        }
        if (BLOCK_TAGS.has(tag)) text += " ";
      },
    },
    { decodeEntities: true },
  );
  parser.write(content);
  parser.end();
  return text.replace(/\s+/g, " ").trim();
}

/** True when the HTML has no text and no horizontal rule. */
export function isEmptyHtml(html: string): boolean {
  return htmlToPlainText(html) === "" && !/<hr\b/i.test(html);
}
