import { describe, it, expect } from "vitest";
import { sanitizeRichText } from "../utils/sanitizeRichText";

describe("sanitizeRichText", () => {
  it("removes event handler attributes from images and drops the img tag", () => {
    const out = sanitizeRichText('<p>hi<img src="x" onerror="alert(1)"></p>');
    expect(out).toBe("<p>hi</p>");
    expect(out).not.toMatch(/onerror/i);
  });

  it("removes <script> elements with their content", () => {
    const out = sanitizeRichText("<p>a</p><script>alert(1)</script><p>b</p>");
    expect(out).toBe("<p>a</p><p>b</p>");
  });

  it("strips javascript: URLs from links but keeps the text", () => {
    const out = sanitizeRichText('<a href="javascript:alert(1)">click</a>');
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain("click");
  });

  it("strips obfuscated javascript: URLs", () => {
    const out = sanitizeRichText(
      '<a href="  jav&#x09;ascript:alert(1)">x</a><a href="JaVaScRiPt:alert(1)">y</a>',
    );
    expect(out).not.toMatch(/javascript/i);
  });

  it("removes <iframe> and <object> elements", () => {
    const out = sanitizeRichText(
      '<p>ok</p><iframe src="https://evil.test"></iframe><object data="x"></object>',
    );
    expect(out).toBe("<p>ok</p>");
  });

  it("keeps the TipTap formatting produced by the editor", () => {
    const html =
      "<h2>Title</h2><p><strong>b</strong> <em>i</em> <s>s</s> <u>u</u> <code>c</code></p>" +
      "<ul><li><p>one</p></li></ul><ol start=\"3\"><li><p>three</p></li></ol>" +
      "<blockquote><p>q</p></blockquote><pre><code class=\"language-js\">x</code></pre><hr>" +
      "<p>line<br>break</p>";
    expect(sanitizeRichText(html)).toBe(html);
  });

  it("keeps safe links and forces rel on target=_blank", () => {
    const out = sanitizeRichText(
      '<a href="https://example.com" target="_blank" rel="opener">ex</a>',
    );
    expect(out).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer nofollow">ex</a>',
    );
  });

  it("keeps only the color declaration in span styles", () => {
    const out = sanitizeRichText(
      '<p><span style="color: #ff0000; background: url(javascript:alert(1))">red</span></p>',
    );
    expect(out).toBe('<p><span style="color: #ff0000">red</span></p>');
  });

  it("drops unsafe style and class values", () => {
    const out = sanitizeRichText(
      '<p class="evil"><span style="color: expression(alert(1))">x</span></p>',
    );
    expect(out).toBe("<p><span>x</span></p>");
  });

  it("returns an empty string for non-string input", () => {
    expect(sanitizeRichText(null)).toBe("");
    expect(sanitizeRichText(undefined)).toBe("");
    expect(sanitizeRichText(42)).toBe("");
  });
});
