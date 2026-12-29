// A text field over a server value (L0): a background refresh never overwrites what the user is typing.
// - not focused and not edited: a new server value is shown at once (in place, no remount);
// - focused or edited: the local draft stays and `changedElsewhere` turns on (a subtle, non-blocking notice);
// - after the user's own save (or discard) the field follows the server again.
import { useCallback, useEffect, useRef, useState } from "react";

export interface DraftField {
  value: string;
  setValue: (next: string) => void;
  /** The server value changed while the user was editing this field. */
  changedElsewhere: boolean;
  onFocus: () => void;
  onBlur: () => void;
  /** Own save done or edit given up: the field shows `serverValue` (or `next`) and is clean again. */
  settle: (next?: string) => void;
}

export function useDraftField(serverValue: string): DraftField {
  const [value, setValueState] = useState(serverValue);
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const focused = useRef(false);
  const dirty = useRef(false);
  const base = useRef(serverValue);
  const server = useRef(serverValue);
  server.current = serverValue;

  useEffect(() => {
    if (serverValue === base.current) return;
    if (!focused.current && !dirty.current) {
      base.current = serverValue;
      setValueState(serverValue);
      return;
    }
    setChangedElsewhere(true);
  }, [serverValue]);

  const setValue = useCallback((next: string) => {
    dirty.current = next !== base.current;
    setValueState(next);
  }, []);

  const settle = useCallback((next?: string) => {
    const shown = next ?? server.current;
    base.current = next ?? server.current;
    dirty.current = false;
    setChangedElsewhere(false);
    setValueState(shown);
  }, []);

  const onFocus = useCallback(() => {
    focused.current = true;
  }, []);
  const onBlur = useCallback(() => {
    focused.current = false;
  }, []);

  return { value, setValue, changedElsewhere, onFocus, onBlur, settle };
}
