// Coming back to a screen (e.g. from a detail view or the trash) refreshes it in the background (L0).
// The first focus is the mount, which the resource loads already, so it is skipped.
import { useCallback, useRef } from "react";
import { useFocusEffect } from "@react-navigation/native";

export function useRefetchOnFocus(revalidate: () => unknown): void {
  const focusedOnce = useRef(false);
  const latest = useRef(revalidate);
  latest.current = revalidate;
  useFocusEffect(
    useCallback(() => {
      if (!focusedOnce.current) {
        focusedOnce.current = true;
        return;
      }
      void latest.current();
    }, []),
  );
}
