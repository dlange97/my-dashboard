import React, { useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";

/**
 * Formatting toolbar (WAI-ARIA toolbar): one Tab stop, ←/→/Home/End move
 * between buttons (roving tabindex), toggles expose aria-pressed, names and
 * tooltips are translated (with the shortcut where there is one).
 */
export default function NoteToolbar({ editor, onLink }) {
  const { t } = useTranslation();
  const [active, setActive] = useState(0);
  const refs = useRef([]);

  const is = (type, attrs) => editor?.isActive(type, attrs) ?? false;
  const run = (fn) => () => fn(editor.chain().focus()).run();
  const currentColor = editor?.getAttributes("textStyle").color || "#0f172a";

  const items = [
    { id: "bold", label: t("notes.toolbar.bold", "Bold"), shortcut: "Ctrl+B", glyph: <b>B</b>, pressed: is("bold"), action: run((c) => c.toggleBold()) },
    { id: "italic", label: t("notes.toolbar.italic", "Italic"), shortcut: "Ctrl+I", glyph: <i>I</i>, pressed: is("italic"), action: run((c) => c.toggleItalic()) },
    { id: "strike", label: t("notes.toolbar.strike", "Strikethrough"), glyph: <s>S</s>, pressed: is("strike"), action: run((c) => c.toggleStrike()) },
    { type: "sep" },
    { id: "h1", label: t("notes.toolbar.h1", "Heading 1"), glyph: "H1", pressed: is("heading", { level: 1 }), action: run((c) => c.toggleHeading({ level: 1 })) },
    { id: "h2", label: t("notes.toolbar.h2", "Heading 2"), glyph: "H2", pressed: is("heading", { level: 2 }), action: run((c) => c.toggleHeading({ level: 2 })) },
    { type: "sep" },
    { id: "quote", label: t("notes.toolbar.quote", "Quote"), glyph: "❝", pressed: is("blockquote"), action: run((c) => c.toggleBlockquote()) },
    { id: "code", label: t("notes.toolbar.code", "Inline code"), glyph: "</>", pressed: is("code"), action: run((c) => c.toggleCode()) },
    { id: "codeBlock", label: t("notes.toolbar.codeBlock", "Code block"), glyph: "{ }", pressed: is("codeBlock"), action: run((c) => c.toggleCodeBlock()) },
    { type: "sep" },
    { id: "bulletList", label: t("notes.toolbar.bulletList", "Bulleted list"), glyph: "•", pressed: is("bulletList"), action: run((c) => c.toggleBulletList()) },
    { id: "orderedList", label: t("notes.toolbar.orderedList", "Numbered list"), glyph: "1.", pressed: is("orderedList"), action: run((c) => c.toggleOrderedList()) },
    { type: "sep" },
    { id: "link", label: t("notes.toolbar.link", "Link"), glyph: "🔗", pressed: is("link"), action: onLink },
    { id: "hr", label: t("notes.toolbar.hr", "Horizontal line"), glyph: "―", action: run((c) => c.setHorizontalRule()) },
    { type: "sep" },
    { id: "clearColor", label: t("notes.toolbar.clearColor", "Remove text colour"), glyph: "A↺", action: run((c) => c.unsetColor()) },
  ];
  // Buttons plus the colour input at the end take part in the roving focus.
  const total = items.filter((item) => item.type !== "sep").length + 1;

  const onKeyDown = (event) => {
    const keys = { ArrowRight: 1, ArrowLeft: -1 };
    let next = null;
    if (event.key in keys) next = (active + keys[event.key] + total) % total;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = total - 1;
    if (next === null) return;
    event.preventDefault();
    setActive(next);
    refs.current[next]?.focus();
  };

  let index = -1;
  return (
    <div role="toolbar" aria-label={t("notes.toolbar.label", "Formatting")} className="note-toolbar" onKeyDown={onKeyDown}>
      {items.map((item, i) => {
        if (item.type === "sep") return <span key={`sep-${i}`} className="note-toolbar__sep" aria-hidden="true" />;
        index += 1;
        const position = index;
        const title = item.shortcut ? `${item.label} (${item.shortcut})` : item.label;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[position] = el;
            }}
            type="button"
            className="note-toolbar__btn"
            tabIndex={position === active ? 0 : -1}
            aria-label={item.label}
            aria-pressed={item.pressed === undefined ? undefined : item.pressed}
            title={title}
            onFocus={() => setActive(position)}
            onClick={item.action}
          >
            <span aria-hidden="true">{item.glyph}</span>
          </button>
        );
      })}
      <label className="note-toolbar__color" title={t("notes.toolbar.textColor", "Text colour")}>
        <span className="visually-hidden">{t("notes.toolbar.textColor", "Text colour")}</span>
        <span className="note-toolbar__swatch" style={{ background: currentColor }} aria-hidden="true" />
        <input
          type="color"
          ref={(el) => {
            refs.current[total - 1] = el;
          }}
          tabIndex={active === total - 1 ? 0 : -1}
          onFocus={() => setActive(total - 1)}
          value={currentColor}
          onChange={(e) => editor?.chain().focus().setColor(e.target.value).run()}
        />
      </label>
    </div>
  );
}
