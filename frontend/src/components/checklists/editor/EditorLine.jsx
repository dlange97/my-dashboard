import React, { useLayoutEffect, useRef } from "react";

const fit = (el) => {
  if (!el?.scrollHeight) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
};

/** One-line-looking textarea that grows with its text (long items stay readable at 390 px). */
export default function EditorLine({ value, className = "", ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => fit(ref.current), [value]);
  // a narrower screen (rotation, window resize) wraps the text differently
  useLayoutEffect(() => {
    const resize = () => fit(ref.current);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  return <textarea ref={ref} rows={1} data-editor-line className={`checklists-line ${className}`.trim()} value={value} {...props} />;
}

/** Arrow keys leave the field only when the caret cannot move further (wrapped texts). */
export function lineStep(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
  if (!delta) return 0;
  const el = event.currentTarget;
  if (el.clientHeight <= 56) return delta;
  const atEdge = delta < 0 ? el.selectionStart === 0 : el.selectionEnd === el.value.length;
  return atEdge ? delta : 0;
}
