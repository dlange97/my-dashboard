import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "../../context/TranslationContext";
import IconButton from "./IconButton";
import "./Toast.css";

const ToastContext = createContext(null);

export const TOAST_DURATION = 5000;
export const TOAST_DURATION_ACTION = 8000;
const MAX_TOASTS = 3;
let nextId = 1;

/**
 * Toasts: `role="status"` (polite) region, errors in a `role="alert"` region.
 * Duration 5 s, 8 s with an action, errors stay until dismissed. The timer
 * pauses on hover and focus (WCAG 2.2.1). Max 3 visible.
 *
 * show({ message, variant, action: { label, onClick }, duration, onClose })
 * → id. `onClose(reason)` gets "timeout" | "action" | "dismiss" | "evicted".
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const toastsRef = useRef(toasts);
  toastsRef.current = toasts;

  const finish = useCallback((id, reason) => {
    const toast = toastsRef.current.find((item) => item.id === id);
    if (!toast) return;
    setToasts((prev) => prev.filter((item) => item.id !== id));
    toast.onClose?.(reason);
  }, []);

  const show = useCallback(
    (options) => {
      const opts = typeof options === "string" ? { message: options } : options;
      const id = nextId++;
      const variant = opts.variant ?? "info";
      const duration =
        opts.duration !== undefined
          ? opts.duration
          : variant === "error"
            ? null
            : opts.action
              ? TOAST_DURATION_ACTION
              : TOAST_DURATION;
      const toast = { ...opts, id, variant, duration };
      const current = toastsRef.current;
      const overflow = current.length + 1 - MAX_TOASTS;
      if (overflow > 0) {
        current.slice(0, overflow).forEach((old) => {
          // Oldest leaves early; its "onClose" commits pending work.
          setTimeout(() => finish(old.id, "evicted"), 0);
        });
      }
      setToasts((prev) => [...prev, toast]);
      return id;
    },
    [finish],
  );

  const dismiss = useCallback((id) => finish(id, "dismiss"), [finish]);

  // On page hide, flush toasts so pending (undoable) work gets committed.
  useEffect(() => {
    const onPageHide = () => {
      toastsRef.current.forEach((toast) => finish(toast.id, "timeout"));
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [finish]);

  const api = useMemo(
    () => ({
      show,
      dismiss,
      success: (message, opts) => show({ ...opts, message, variant: "success" }),
      info: (message, opts) => show({ ...opts, message, variant: "info" }),
      warning: (message, opts) => show({ ...opts, message, variant: "warning" }),
      error: (message, opts) => show({ ...opts, message, variant: "error" }),
    }),
    [show, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toasts={toasts} onFinish={finish} />
    </ToastContext.Provider>
  );
}

function ToastViewport({ toasts, onFinish }) {
  const { t } = useTranslation();
  const polite = toasts.filter((toast) => toast.variant !== "error");
  const assertive = toasts.filter((toast) => toast.variant === "error");
  return (
    <section className="toast-viewport" aria-label={t("toast.region", "App notifications")}>
      <div role="status" aria-live="polite" className="toast-stack">
        {polite.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onFinish={onFinish} />
        ))}
      </div>
      <div role="alert" className="toast-stack">
        {assertive.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onFinish={onFinish} />
        ))}
      </div>
    </section>
  );
}

function ToastItem({ toast, onFinish }) {
  const { t } = useTranslation();
  const [paused, setPaused] = useState(false);
  const remaining = useRef(toast.duration);
  const startedAt = useRef(0);

  useEffect(() => {
    if (toast.duration === null || paused) return undefined;
    startedAt.current = Date.now();
    const id = setTimeout(() => onFinish(toast.id, "timeout"), remaining.current);
    return () => {
      clearTimeout(id);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [paused, toast.duration, toast.id, onFinish]);

  return (
    <div
      className={`toast toast--${toast.variant}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
      data-paused={paused || undefined}
    >
      <p className="toast__message">{toast.message}</p>
      {toast.action && (
        <button
          type="button"
          className="toast__action"
          onClick={() => {
            toast.action.onClick?.();
            onFinish(toast.id, "action");
          }}
        >
          {toast.action.label}
        </button>
      )}
      <IconButton
        icon="close"
        label={t("common.dismiss", "Dismiss")}
        variant="ghost"
        className="toast__close"
        onClick={() => onFinish(toast.id, "dismiss")}
      />
    </div>
  );
}

const NOOP_TOAST = {
  show: () => 0,
  dismiss: () => {},
  success: () => 0,
  info: () => 0,
  warning: () => 0,
  error: () => 0,
};

/** Toast API. Outside a provider (isolated tests) it is a no-op. */
export function useToast() {
  return useContext(ToastContext) ?? NOOP_TOAST;
}
