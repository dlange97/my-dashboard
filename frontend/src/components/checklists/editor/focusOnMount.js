/** Focus a field the user has just asked for. A stable ref callback: it runs only when the element appears. */
export const focusOnMount = (element) => element?.focus();

/**
 * For onMouseDown around the editor lines: pressing a button must not blur the line first. The blur adds its
 * text, the buttons move down and the click is lost.
 */
export const keepFocusOnButtons = (event) => {
  if (event.target.closest?.("button")) event.preventDefault();
};
