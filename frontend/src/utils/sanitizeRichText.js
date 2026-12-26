import DOMPurify from "dompurify";

/**
 * HTML allowed in notes — mirrors the TipTap schema used by NotesPage:
 * StarterKit (paragraph, headings, lists, blockquote, code, code block,
 * hard break, horizontal rule, bold, italic, strike, underline, link),
 * TextStyle (<span style>) and Color (style="color: …").
 */
const ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "s",
  "strike",
  "del",
  "u",
  "code",
  "pre",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "hr",
  "a",
  "span",
];

const ALLOWED_ATTR = ["href", "target", "rel", "class", "style", "start"];

// http(s), mailto, tel and relative/anchor links only — no javascript:, data:, vbscript:.
const ALLOWED_URI_REGEXP =
  /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

// Only `color: <hex | rgb()/rgba() | named>` survives in style attributes.
const SAFE_COLOR =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-z]{3,20})$/i;

// Code block language class emitted by TipTap, e.g. "language-js".
const SAFE_CLASS = /^language-[a-z0-9_+-]+$/i;

let purifier = null;

function getPurifier() {
  if (purifier) return purifier;
  // Dedicated instance so hooks do not leak into other DOMPurify users.
  purifier = DOMPurify(window);

  purifier.addHook("uponSanitizeAttribute", (_node, data) => {
    if (data.attrName === "style") {
      const colors = String(data.attrValue)
        .split(";")
        .map((decl) => decl.split(":"))
        .filter(
          ([prop, value]) =>
            prop?.trim().toLowerCase() === "color" &&
            value !== undefined &&
            SAFE_COLOR.test(value.trim()),
        )
        .map(([, value]) => `color: ${value.trim()}`);
      if (colors.length === 0) {
        data.keepAttr = false;
      } else {
        data.attrValue = colors[colors.length - 1];
      }
    }
    if (data.attrName === "class") {
      const classes = String(data.attrValue)
        .split(/\s+/)
        .filter((cls) => SAFE_CLASS.test(cls));
      if (classes.length === 0) {
        data.keepAttr = false;
      } else {
        data.attrValue = classes.join(" ");
      }
    }
    if (data.attrName === "target" && data.attrValue !== "_blank") {
      data.keepAttr = false;
    }
  });

  purifier.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A" && node.getAttribute("target") === "_blank") {
      node.setAttribute("rel", "noopener noreferrer nofollow");
    }
  });

  return purifier;
}

/**
 * Sanitizes note HTML before it is loaded into TipTap or sent to the API.
 * Returns an empty string for non-string input.
 */
export function sanitizeRichText(html) {
  if (typeof html !== "string" || html === "") return "";
  return getPurifier().sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

export default sanitizeRichText;
