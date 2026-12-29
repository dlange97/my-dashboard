import { useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "../context/TranslationContext";
import { ops } from "./model";
import { useSend } from "./useSend";

/** Starts a run of `template` and opens it. A second call while the first is running does nothing (double click). */
export function useStartRun() {
  const send = useSend();
  const navigate = useNavigate();
  const { locale } = useTranslation();
  const busy = useRef(false);
  return useCallback(
    async (state, template) => {
      if (busy.current) return false;
      busy.current = true;
      try {
        const { id, input } = ops.startRun(state, template, `${template.title} · ${new Date().toLocaleDateString(locale)}`);
        if ((await send(input)) === false) return false;
        navigate(`/checklists/runs/${id}`);
        return true;
      } finally {
        busy.current = false;
      }
    },
    [send, navigate, locale],
  );
}
