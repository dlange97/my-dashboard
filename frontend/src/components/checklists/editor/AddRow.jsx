import React, { useState } from "react";
import { useTranslation } from "../../../context/TranslationContext";
import { LIMITS } from "../../../checklists/model";
import EditorLine, { lineStep } from "./EditorLine";

/**
 * The empty line: Enter adds an item and stays here; "# Name" starts a section. Text left in it is added on blur.
 */
export default function AddRow({ lineId, label, placeholder, onSubmit, onEmptyBack, onStep, onPaste, onLeave }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [error, setError] = useState(null);

  const submit = async () => {
    const value = text.trim();
    if (!value) return;
    const isSection = value.startsWith("# ");
    const max = isSection ? LIMITS.sectionTitle : LIMITS.itemText;
    const length = isSection ? value.slice(2).trim().length : value.length;
    if (length > max) {
      setError(t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max, count: length }));
      return;
    }
    setError(null);
    setText("");
    if (!(await onSubmit(value))) setText(value);
  };

  return (
    <li className="checklists-row checklists-row--edit checklists-row--add">
      <div className="checklists-row__main">
        <span className="checklists-row__plus" aria-hidden="true">
          +
        </span>
        <EditorLine
          data-line-id={lineId}
          data-add-row
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${lineId}-error` : undefined}
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value.replace(/[\r\n\t]+/g, " "))}
          onBlur={() => {
            submit();
            onLeave?.();
          }}
          onPaste={onPaste}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (!event.shiftKey) submit();
            } else if (event.key === "Escape" && text) {
              event.preventDefault();
              event.stopPropagation();
              setText("");
              setError(null);
            } else if (event.key === "Backspace" && !text) {
              event.preventDefault();
              onEmptyBack?.(event.currentTarget);
            } else {
              const delta = lineStep(event);
              if (delta) {
                event.preventDefault();
                onStep(event.currentTarget, delta);
              }
            }
          }}
        />
      </div>
      {error && (
        <p id={`${lineId}-error`} className="field__error checklists-row__extra" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
