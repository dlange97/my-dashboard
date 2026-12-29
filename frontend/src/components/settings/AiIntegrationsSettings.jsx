import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useSessionWrite } from "../../live/useSessionWrite";
import { INTEGRATIONS_MANAGE } from "../../auth/permissions";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { AI_PROVIDERS, classifyAiError, formatDateSafe, validateApiKey, validateModel } from "../../utils/aiIntegrations";
import { rateLimitedMessage } from "../../utils/apiErrorMessage";
import { firstErrorField } from "../../utils/violations";
import { Alert, Badge, Button, ConfirmDialog, Field, Input, ListSkeleton, QueryBoundary, ReadOnlyNotice, Switch } from "../ui";
import AiIntegrationAudit from "./AiIntegrationAudit";
import AiKeyOrder from "./AiKeyOrder";
import "./aiIntegrations.css";

/**
 * F6: "AI integrations" section of the settings: the keys of the AI providers
 * (Gemini, OpenAI, Anthropic) and of the search services (Tavily, Exa, Brave),
 * and the order in which tracking uses them. No connection test. SR-15 (threat model):
 * - the API key lives only in an uncontrolled <input type="password"> (its DOM
 *   node), is read once on submit and is never put into React state, props,
 *   the query cache, a mutation (no useMutation: its `variables` would stay in
 *   the MutationCache), storage, the URL, logs or messages;
 * - the field is cleared after a success, after every failure except a
 *   validation error that concerns only the model, and when the card unmounts;
 * - the server answers with `…last4` only, which is all the UI ever shows;
 * - settings.view = status read-only; integrations.manage = edit/delete + audit
 *   (the server decides anyway, the UI only hides what would answer 403).
 */

const DEFAULT_COOLDOWN_SECONDS = 15;
const MAX_COOLDOWN_SECONDS = 3600;

const EMPTY_VIEW = (provider) => ({
  provider,
  label: provider,
  configured: false,
  enabled: false,
  keyLast4: null,
  model: null,
  updatedAt: null,
});

/** After a 429 every action is blocked until Retry-After elapses (limits are per user, not per card). */
/**
 * The end time lives at module level per user+instance (not in the component), so
 * leaving the section and coming back does not lift the block (F6b). Only a
 * timestamp and a message are kept, never request data.
 */
const cooldowns = new Map();

/** Tests only: forget every block. */
export function resetAiCooldowns() {
  cooldowns.clear();
}

function useCooldown(scope) {
  const [now, setNow] = useState(() => Date.now());
  const entry = cooldowns.get(scope);
  const until = entry?.until ?? 0;
  const active = until > now;
  useEffect(() => {
    const wait = until - Date.now();
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), wait + 20);
    return () => clearTimeout(timer);
  }, [until, now]);
  const start = useCallback(
    (seconds, message) => {
      const safe = Math.min(MAX_COOLDOWN_SECONDS, Math.max(1, Math.ceil(seconds || DEFAULT_COOLDOWN_SECONDS)));
      cooldowns.set(scope, { until: Date.now() + safe * 1000, message });
      setNow(Date.now());
    },
    [scope],
  );
  return { active, message: entry?.message ?? "", start };
}

/** Fixed, translated copy per failure kind (never the raw request or the server `detail`). */
function useFailureText() {
  const { t } = useTranslation();
  return useCallback(
    (failure, error) => {
      switch (failure.kind) {
        case "network":
          return t("aiIntegrations.error.network", "Can't reach the server. Check your connection and try again. The change may not have been saved.");
        case "instanceChanged":
          return t("aiIntegrations.error.instanceChanged", "The instance was changed in another tab. Nothing was sent. Reload the page.");
        case "unknown":
          return t("aiIntegrations.error.unknown", "Something went wrong. Reload the page to see the current state before trying again.");
        case "session":
          return t("aiIntegrations.error.session", "Your session has expired. Sign in again.");
        case "forbidden":
          return t("aiIntegrations.error.forbidden", "You don't have permission to change AI integrations (integrations.manage).");
        case "tooLarge":
          return t("aiIntegrations.error.tooLarge", "The request is too large.");
        case "unsupported":
          return t("aiIntegrations.error.unsupported", "The server didn't accept the request format. Reload the page and try again.");
        case "rateLimited":
          return rateLimitedMessage(error, t);
        case "unavailable":
          return t(
            "aiIntegrations.error.unavailable",
            "Saving is unavailable: encryption isn't configured on the server. Ask the server administrator to set the encryption key.",
          );
        case "validation":
          return failure.general || t("aiIntegrations.error.validation", "Check the highlighted fields.");
        default:
          return t("aiIntegrations.error.server", "Couldn't complete the action. Try again in a moment.");
      }
    },
    [t],
  );
}

function ProviderCard({ def, item, instanceId, canManage, saveBlocked, pending, cooldownActive, onSave, onDelete, failureText }) {
  const { t, locale } = useTranslation();
  const headingId = useId();
  const keyRef = useRef(null);
  const modelRef = useRef(null);
  const headingRef = useRef(null);
  const submitRef = useRef(null);
  const [modelDraft, setModelDraft] = useState(null); // null = show the saved model
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(null); // { kind: "success" | "error", text }
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);

  const busy = pending === def.id;
  const blocked = (pending !== null && !busy) || cooldownActive;
  const model = modelDraft ?? item.model ?? "";

  useEffect(() => {
    if (focusTick > 0) headingRef.current?.focus();
  }, [focusTick]);

  // Uncontrolled field: the value exists only in this DOM node, which is destroyed
  // with the card (logout, section change, instance switch).
  const clearKey = () => {
    if (keyRef.current) keyRef.current.value = "";
  };

  const dateFormatter = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-GB", { dateStyle: "short", timeStyle: "short" });

  const failWith = (outcome) => {
    const { failure, error } = outcome;
    // Keep the key only when the server rejected nothing but the model (no need to paste it again).
    const modelOnly = failure.kind === "validation" && failure.fields.model && !failure.fields.apiKey;
    if (!modelOnly) clearKey();
    setErrors(failure.fields);
    setNotice({ kind: "error", text: failureText(failure, error) });
    const target = firstErrorField(failure.fields, ["apiKey", "model"]);
    if (target === "apiKey") keyRef.current?.focus();
    else if (target === "model") modelRef.current?.focus();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy || blocked || saveBlocked) return;
    const key = (keyRef.current?.value ?? "").trim();
    const modelValue = model.trim();
    const next = {};
    if (key === "" && !item.configured) next.apiKey = t("aiIntegrations.apiKey.required", "Enter the API key.");
    else if (key !== "") {
      const problem = validateApiKey(key);
      if (problem === "length") next.apiKey = t("aiIntegrations.apiKey.length", "The API key must be 20-512 characters long.");
      else if (problem) next.apiKey = t("aiIntegrations.apiKey.chars", "The API key can contain only visible ASCII characters, without spaces.");
    }
    const modelProblem = validateModel(modelValue);
    if (modelProblem === "length") next.model = t("aiIntegrations.model.length", "The model name can have at most 100 characters.");
    else if (modelProblem) {
      next.model = t("aiIntegrations.model.chars", "Use letters, digits and . _ : - only, starting with a letter or digit.");
    }
    setNotice(null);
    setErrors(next);
    if (Object.keys(next).length > 0) {
      const target = firstErrorField(next, ["apiKey", "model"]);
      (target === "apiKey" ? keyRef : modelRef).current?.focus();
      return;
    }

    const payload = { model: modelValue === "" ? null : modelValue };
    if (key !== "") payload.apiKey = key;
    const wasConfigured = item.configured;
    const outcome = await onSave(def.id, payload, instanceId);
    delete payload.apiKey;
    if (!outcome.ok) {
      failWith(outcome);
      return;
    }
    clearKey();
    setModelDraft(null);
    setNotice({
      kind: "success",
      text: wasConfigured
        ? t("aiIntegrations.saved", "Changes saved.")
        : t("aiIntegrations.keySaved", "Key saved. It is stored encrypted and can't be shown again."),
    });
    // The button was disabled while saving (focus is lost): give focus back to it.
    submitRef.current?.focus();
  };

  const toggle = async (event) => {
    const checked = event.target.checked;
    if (busy) return;
    setNotice(null);
    setErrors({});
    const outcome = await onSave(def.id, { enabled: checked }, instanceId);
    if (!outcome.ok) {
      setNotice({ kind: "error", text: failureText(outcome.failure, outcome.error) });
      return;
    }
    setNotice({
      kind: "success",
      text: checked ? t("aiIntegrations.enabledOn", "Integration enabled.") : t("aiIntegrations.enabledOff", "Integration disabled."),
    });
  };

  const confirmDelete = async () => {
    const outcome = await onDelete(def.id, instanceId);
    setConfirmOpen(false);
    clearKey();
    setErrors({});
    if (outcome.ok) {
      setModelDraft(null);
      setNotice({ kind: "success", text: t("aiIntegrations.deleted", "Key deleted permanently.") });
      setFocusTick((n) => n + 1);
    } else {
      setNotice({ kind: "error", text: failureText(outcome.failure, outcome.error) });
    }
  };

  const title = `${def.name} (${def.vendor})`;

  return (
    <article className="ai-card" aria-labelledby={headingId}>
      <header className="ai-card__header">
        <h3 id={headingId} className="ai-card__title" tabIndex={-1} ref={headingRef}>
          {title}
        </h3>
        <Badge variant={item.configured ? "success" : "neutral"}>
          {item.configured ? t("aiIntegrations.status.configured", "Configured") : t("aiIntegrations.status.notConfigured", "Not configured")}
        </Badge>
      </header>

      {item.configured && (
        <dl className="ai-card__facts">
          <div>
            <dt>{t("aiIntegrations.keyEnds", "Key ends with")}</dt>
            <dd className="ai-card__mono">{item.keyLast4 ? `…${item.keyLast4}` : "—"}</dd>
          </div>
          {!canManage && (
            <div>
              <dt>{t("aiIntegrations.enabled", "Enabled")}</dt>
              <dd>{item.enabled ? t("common.yes", "Yes") : t("common.no", "No")}</dd>
            </div>
          )}
          {!def.search && (
            <div>
              <dt>{t("aiIntegrations.model", "Model")}</dt>
              <dd className="ai-card__mono">{item.model || t("aiIntegrations.model.default", "Provider default")}</dd>
            </div>
          )}
          <div>
            <dt>{t("aiIntegrations.updatedAt", "Updated")}</dt>
            <dd>{formatDateSafe(dateFormatter, item.updatedAt)}</dd>
          </div>
        </dl>
      )}

      {canManage && (
        <>
          {item.configured && (
            <Switch
              label={t("aiIntegrations.enabled", "Enabled")}
              checked={item.enabled}
              onChange={toggle}
              disabled={blocked}
            />
          )}
          <form className="ai-card__form" onSubmit={submit} autoComplete="off" noValidate>
            <Field
              label={item.configured ? t("aiIntegrations.apiKey.new", "New API key") : t("aiIntegrations.apiKey", "API key")}
              optional={item.configured}
              hint={
                item.configured
                  ? t("aiIntegrations.apiKey.hintKeep", "Leave empty to keep the current key. The key is stored encrypted and can't be read again.")
                  : t("aiIntegrations.apiKey.hint", "The key is stored encrypted and can't be read again.")
              }
              error={errors.apiKey}
            >
              <Input
                ref={keyRef}
                type="password"
                autoComplete="new-password"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                data-form-type="other"
              />
            </Field>
            {!def.search && (
            <Field
              label={t("aiIntegrations.model", "Model")}
              optional
              hint={t("aiIntegrations.model.hint", "Letters, digits and . _ : - (up to 100). Empty means the provider default.")}
              error={errors.model}
            >
              <Input
                ref={modelRef}
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                value={model}
                onChange={(event) => setModelDraft(event.target.value)}
              />
            </Field>
            )}
            <div className="ai-card__actions">
              <Button ref={submitRef} type="submit" loading={busy} disabled={blocked || saveBlocked}>
                {item.configured ? t("aiIntegrations.save", "Save changes") : t("aiIntegrations.saveKey", "Save key")}
              </Button>
              {item.configured && (
                <Button variant="danger-ghost" onClick={() => setConfirmOpen(true)} disabled={busy || blocked}>
                  {t("aiIntegrations.delete", "Delete key")}
                </Button>
              )}
            </div>
          </form>
        </>
      )}

      {!canManage && !item.configured && (
        <p className="ai-card__muted">{t("aiIntegrations.noKey", "No key has been added for this provider.")}</p>
      )}

      <p role="status" className="ai-card__status">
        {notice?.kind === "success" ? notice.text : ""}
      </p>
      {notice?.kind === "error" && (
        <Alert variant="error" live="assertive">
          {notice.text}
        </Alert>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={t("aiIntegrations.delete.title", "Delete the {name} key?", { name: def.name })}
        message={t(
          "aiIntegrations.delete.message",
          "The stored key is deleted permanently and can't be recovered. To use {name} again you will have to enter a new key.",
          { name: def.name },
        )}
        confirmLabel={t("aiIntegrations.delete", "Delete key")}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={confirmDelete}
      />
    </article>
  );
}

export default function AiIntegrationsSettings() {
  const { t } = useTranslation();
  const { user, hasPermission, refreshProfile } = useAuth();
  const sessionWrite = useSessionWrite();
  const queryClient = useQueryClient();
  const failureText = useFailureText();
  const instanceId = user?.instanceId;
  const canManage = hasPermission(INTEGRATIONS_MANAGE);
  const listKey = queryKeys.aiIntegrations(instanceId);
  const [pending, setPending] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const cooldown = useCooldown(`${user?.id ?? "-"}:${instanceId ?? "-"}`);
  const startCooldown = cooldown.start;

  const query = useQuery({
    queryKey: listKey,
    queryFn: () => api.getAiIntegrations(instanceId),
    enabled: Boolean(instanceId),
  });
  const boundaryQuery = { ...query, isLoading: query.isLoading || (!query.data && !query.error) };

  const writeItem = useCallback(
    (forInstance, view) => {
      const key = queryKeys.aiIntegrations(forInstance);
      // SR-L36: an answer that arrives after logout / instance switch writes nothing.
      sessionWrite(key, (old) =>
        old ? { ...old, items: old.items.map((entry) => (entry.provider === view.provider ? view : entry)) } : old,
      );
      queryClient.invalidateQueries({ queryKey: [...key, "audit"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.tracking(forInstance) });
    },
    [queryClient, sessionWrite],
  );

  /** Runs one write; resolves to { ok, failure?, error? } and never rejects. */
  const perform = useCallback(
    async (provider, action) => {
      setPending(provider);
      try {
        await action();
        return { ok: true };
      } catch (error) {
        const failure = classifyAiError(error);
        if (failure.kind === "rateLimited") startCooldown(failure.retryAfter, rateLimitedMessage(error, t));
        if (failure.kind === "unavailable") setUnavailable(true);
        if (failure.kind === "forbidden") refreshProfile?.();
        return { ok: false, failure, error };
      } finally {
        setPending(null);
      }
    },
    [startCooldown, refreshProfile, t],
  );

  // `forInstance` is the instance the card was rendered for; the API client refuses to send
  // when the stored instance differs (another tab switched it, F6b SEC-01).
  const save = useCallback(
    (provider, payload, forInstance) =>
      perform(provider, async () => {
        writeItem(forInstance, await api.saveAiIntegration(provider, payload, forInstance));
      }),
    [perform, writeItem],
  );

  const remove = useCallback(
    (provider, forInstance) =>
      perform(provider, async () => {
        await api.deleteAiIntegration(provider, forInstance);
        writeItem(forInstance, EMPTY_VIEW(provider));
      }),
    [perform, writeItem],
  );

  return (
    <div className="ai-integrations">
      <Alert variant="info">
        {t(
          "aiIntegrations.intro.tracking",
          "The keys stored here are used by Tracking to search the web. There is no connection test: the first check of a topic shows whether a key works.",
        )}
      </Alert>
      {!canManage && (
        <ReadOnlyNotice>
          {t("aiIntegrations.readOnly", "View only. Adding, changing and deleting keys requires the integrations.manage permission.")}
        </ReadOnlyNotice>
      )}
      {canManage && (unavailable || query.data?.encryptionAvailable === false) && (
        <Alert variant="warning" live="polite">
          {t(
            "aiIntegrations.error.unavailable",
            "Saving is unavailable: encryption isn't configured on the server. Ask the server administrator to set the encryption key.",
          )}{" "}
          {t("aiIntegrations.unavailable.delete", "Deleting a key still works.")}
        </Alert>
      )}
      {cooldown.active && (
        <Alert variant="warning" live="polite">
          {cooldown.message}
        </Alert>
      )}

      <QueryBoundary query={boundaryQuery} loading={<ListSkeleton rows={3} />}>
        {(data) => {
          const byProvider = new Map((data?.items ?? []).map((entry) => [entry.provider, entry]));
          return (
            <div className="ai-integrations__grid">
              {AI_PROVIDERS.map((def) => (
                <ProviderCard
                  key={`${instanceId}:${def.id}`}
                  def={def}
                  item={byProvider.get(def.id) ?? EMPTY_VIEW(def.id)}
                  instanceId={instanceId}
                  canManage={canManage}
                  saveBlocked={unavailable || data?.encryptionAvailable === false}
                  pending={pending}
                  cooldownActive={cooldown.active}
                  onSave={save}
                  onDelete={remove}
                  failureText={failureText}
                />
              ))}
            </div>
          );
        }}
      </QueryBoundary>

      {canManage && <AiKeyOrder instanceId={instanceId} />}

      {canManage && <AiIntegrationAudit instanceId={instanceId} />}
    </div>
  );
}
