/**
 * Pure-TS sanitizer for note HTML: same allow-list as the web
 * (frontend/src/utils/sanitizeRichText.js), XSS payloads, round trips and the
 * legacy plain-text path.
 */
import {
  MAX_RICH_TEXT_DEPTH,
  htmlToPlainText,
  isEmptyHtml,
  isOpenableUrl,
  isSafeUrl,
  plainTextToHtml,
  sanitizeRichText,
  toEditorHtml,
} from "../utils/richText";

describe("sanitizeRichText: XSS payloads", () => {
  it("drops <script> together with its content", () => {
    expect(sanitizeRichText("<p>a</p><script>alert(1)</script><p>b</p>")).toBe(
      "<p>a</p><p>b</p>",
    );
  });

  it("drops <img onerror> (img is not in the schema)", () => {
    const out = sanitizeRichText('<p>x<img src=x onerror="alert(1)"></p>');
    expect(out).toBe("<p>x</p>");
    expect(out).not.toMatch(/onerror|<img/i);
  });

  it("removes event handler attributes from allowed tags", () => {
    expect(sanitizeRichText('<p onclick="alert(1)" onmouseover=x>hi</p>')).toBe(
      "<p>hi</p>",
    );
  });

  it("drops javascript: hrefs but keeps the link text", () => {
    expect(sanitizeRichText('<a href="javascript:alert(1)">click</a>')).toBe(
      "<a>click</a>",
    );
  });

  it.each([
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "java&#x09;script:alert(1)",
    "&#106;avascript:alert(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
  ])("rejects dangerous href %s", (href) => {
    const out = sanitizeRichText(`<a href="${href}">x</a>`);
    expect(out).not.toMatch(/href/i);
    expect(out).toBe("<a>x</a>");
  });

  it("drops <iframe> with its content", () => {
    expect(
      sanitizeRichText('<p>a</p><iframe src="https://evil.test">t</iframe>'),
    ).toBe("<p>a</p>");
  });

  it.each(["<object data=x>o</object>", "<embed src=x>", "<svg onload=alert(1)><circle/></svg>", "<style>p{}</style>", "<form action=x><input></form>"])(
    "neutralises %s",
    (payload) => {
      const out = sanitizeRichText(`<p>ok</p>${payload}`);
      expect(out).not.toMatch(/<(object|embed|svg|style|form|input)|onload/i);
      expect(out.startsWith("<p>ok</p>")).toBe(true);
    },
  );

  it("escapes text that looks like markup after entity decoding", () => {
    expect(sanitizeRichText("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>")).toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
    );
  });

  it("keeps style only for color", () => {
    expect(
      sanitizeRichText(
        '<span style="color: #ff0000; background:url(javascript:x); position:fixed">r</span>',
      ),
    ).toBe('<span style="color: #ff0000">r</span>');
    expect(sanitizeRichText('<span style="position:fixed">r</span>')).toBe(
      "<span>r</span>",
    );
    expect(
      sanitizeRichText('<span style="color: expression(alert(1))">r</span>'),
    ).toBe("<span>r</span>");
    expect(sanitizeRichText('<p style="color:rgb(1, 2, 3)">r</p>')).toBe(
      '<p style="color: rgb(1, 2, 3)">r</p>',
    );
  });

  it("keeps only language-* classes", () => {
    expect(
      sanitizeRichText('<p class="evil-class language-js other">x</p>'),
    ).toBe('<p class="language-js">x</p>');
    expect(sanitizeRichText('<p class="evil">x</p>')).toBe("<p>x</p>");
  });

  it("drops data-*, id and unknown attributes", () => {
    expect(sanitizeRichText('<p id="a" data-x="1" aria-label="b">x</p>')).toBe(
      "<p>x</p>",
    );
  });

  it("closes unbalanced tags and ignores stray closing tags", () => {
    expect(sanitizeRichText("<p><strong>a</p></em>")).toBe(
      "<p><strong>a</strong></p>",
    );
  });

  it("returns an empty string for non-strings", () => {
    expect(sanitizeRichText(null)).toBe("");
    expect(sanitizeRichText(undefined)).toBe("");
    expect(sanitizeRichText(42)).toBe("");
  });
});

describe("sanitizeRichText: TipTap round trip (formatting is preserved)", () => {
  const samples = [
    "<h1>Title</h1><h2>Sub</h2><h3>Sub sub</h3>",
    "<p><strong>bold</strong> <em>it</em> <s>strike</s> <code>code</code> <u>u</u></p>",
    "<ul><li><p>one</p></li><li><p>two</p></li></ul>",
    '<ol start="3"><li><p>three</p></li></ol>',
    "<blockquote><p>quote</p></blockquote>",
    '<pre><code class="language-js">const a = 1;</code></pre>',
    '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer nofollow">link</a></p>',
    '<p><a href="mailto:a@b.co">m</a> <a href="tel:+48123">t</a> <a href="/path#x">r</a></p>',
    '<p><span style="color: #dc2626">red</span></p>',
    "<p>line<br>break</p><hr><p>after</p>",
    "<p>5 &lt; 6 &amp; 7 &gt; 2</p>",
  ];

  it.each(samples)("is stable for %s", (html) => {
    expect(sanitizeRichText(html)).toBe(html);
    // Idempotent: sanitizing the output again changes nothing.
    expect(sanitizeRichText(sanitizeRichText(html))).toBe(html);
  });

  it("adds rel to target=_blank links and drops other targets", () => {
    expect(sanitizeRichText('<a href="https://a.b" target="_blank">x</a>')).toBe(
      '<a href="https://a.b" target="_blank" rel="noopener noreferrer nofollow">x</a>',
    );
    expect(sanitizeRichText('<a href="https://a.b" target="_top">x</a>')).toBe(
      '<a href="https://a.b">x</a>',
    );
  });
});

describe("URL helpers", () => {
  it("isSafeUrl accepts http(s), mailto, tel and relative", () => {
    for (const u of ["https://a.b", "http://a.b/x?y=1", "mailto:a@b.c", "tel:123", "/x", "#a", "x/y", "//cdn.test/a"]) {
      expect(isSafeUrl(u)).toBe(true);
    }
    for (const u of ["", "javascript:1", "data:text/html,x", "ftp://x", "a:b"]) {
      expect(isSafeUrl(u)).toBe(false);
    }
  });

  it("isOpenableUrl allows only http(s), mailto, tel", () => {
    expect(isOpenableUrl("https://a.b")).toBe(true);
    expect(isOpenableUrl("mailto:a@b.c")).toBe(true);
    expect(isOpenableUrl("tel:+48123")).toBe(true);
    expect(isOpenableUrl("/relative")).toBe(false);
    expect(isOpenableUrl("javascript:alert(1)")).toBe(false);
    expect(isOpenableUrl("java\nscript:alert(1)")).toBe(false);
  });
});

describe("legacy plain-text notes", () => {
  it("turns lines into paragraphs and escapes markup", () => {
    expect(plainTextToHtml("first\n\nsecond <b>x</b> & y")).toBe(
      "<p>first</p><p>second &lt;b&gt;x&lt;/b&gt; &amp; y</p>",
    );
  });

  it("toEditorHtml: plain text becomes paragraphs", () => {
    expect(toEditorHtml("a\nb")).toBe("<p>a</p><p>b</p>");
    expect(toEditorHtml("1 < 2")).toBe("<p>1 &lt; 2</p>");
  });

  it("toEditorHtml: stored HTML is kept, not flattened", () => {
    const html = "<h2>T</h2><ul><li><p>x</p></li></ul>";
    expect(toEditorHtml(html)).toBe(html);
  });

  it("toEditorHtml: stored HTML is sanitized", () => {
    expect(toEditorHtml("<p>ok</p><script>x</script>")).toBe("<p>ok</p>");
  });

  it("handles empty content", () => {
    expect(toEditorHtml("")).toBe("");
    expect(toEditorHtml(null)).toBe("");
  });
});

describe("previews", () => {
  it("htmlToPlainText strips tags and separates blocks", () => {
    expect(
      htmlToPlainText("<h1>Title</h1><p>one <strong>two</strong></p><script>x</script>"),
    ).toBe("Title one two");
    expect(htmlToPlainText("plain  text\nhere")).toBe("plain text here");
  });

  it("isEmptyHtml", () => {
    expect(isEmptyHtml("<p></p>")).toBe(true);
    expect(isEmptyHtml("<p>x</p>")).toBe(false);
    expect(isEmptyHtml("<hr>")).toBe(false);
  });
});

describe("sanitizeRichText nesting limit (L0M-04)", () => {
  const nest = (levels: number, text: string) => "<blockquote>".repeat(levels) + `<p>${text}</p>` + "</blockquote>".repeat(levels);
  const maxDepth = (html: string) => {
    let depth = 0;
    let max = 0;
    for (const m of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>/g)) {
      if (m[2] === "br" || m[2] === "hr") continue;
      depth += m[1] ? -1 : 1;
      max = Math.max(max, depth);
    }
    return max;
  };

  it("leaves a note within the backend limit unchanged", () => {
    const html = nest(MAX_RICH_TEXT_DEPTH - 1, "deep but valid");
    expect(sanitizeRichText(html)).toBe(html);
  });

  it("unwraps elements below the limit and keeps their text", () => {
    const out = sanitizeRichText(nest(500, "kept text"));
    expect(maxDepth(out)).toBe(MAX_RICH_TEXT_DEPTH);
    expect(out).toContain("kept text");
    expect(sanitizeRichText(out)).toBe(out); // stable
  });
});
