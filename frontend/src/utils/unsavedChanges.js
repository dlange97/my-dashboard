import { useEffect, useId } from "react";

/** Global registry of views with unsaved changes (instance switch, logout). */
const dirty = new Set();

export function setUnsaved(id, isDirty) {
  if (isDirty) dirty.add(id);
  else dirty.delete(id);
}

export function hasUnsavedChanges() {
  return dirty.size > 0;
}

/** Registers the calling view as dirty while `isDirty` is true. */
export function useUnsavedChanges(isDirty) {
  const id = useId();
  useEffect(() => {
    setUnsaved(id, isDirty);
    return () => setUnsaved(id, false);
  }, [id, isDirty]);
}
