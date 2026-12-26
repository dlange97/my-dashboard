import React, { useEffect, useState } from "react";
import api from "../../api/api";
import { useTranslation } from "../../context/TranslationContext";
import { Button, ErrorState, Field, Input, ListSkeleton, Select, useToast } from "../ui";
import "./wishsearch.css";

const DEFAULT_TOPIC_KEY = "wishsearch_default_topic";
const DEFAULT_LIMIT_KEY = "wishsearch_default_limit";

/** Personal Wish Search defaults (stored in this browser) + read-only provider info. */
export default function WishSearchSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const [topics, setTopics] = useState([]);
  const [config, setConfig] = useState(null);
  const [defaultTopic, setDefaultTopic] = useState(() => localStorage.getItem(DEFAULT_TOPIC_KEY) || "");
  const [defaultLimit, setDefaultLimit] = useState(() => Number(localStorage.getItem(DEFAULT_LIMIT_KEY)) || 5);
  const [state, setState] = useState({ loading: true, error: null });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, error: null });
    api
      .getWishTopics()
      .then((data) => {
        if (cancelled) return;
        setTopics(Array.isArray(data?.topics) ? data.topics : []);
        setConfig(data?.config ?? null);
        if (!localStorage.getItem(DEFAULT_LIMIT_KEY) && data?.config?.defaultLimit) setDefaultLimit(data.config.defaultLimit);
        setState({ loading: false, error: null });
      })
      .catch((error) => !cancelled && setState({ loading: false, error }));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const maxLimit = config?.maxLimit ?? 100;

  const save = (event) => {
    event.preventDefault();
    const cleanLimit = Math.max(1, Math.min(maxLimit, Number(defaultLimit) || 1));
    localStorage.setItem(DEFAULT_TOPIC_KEY, defaultTopic);
    localStorage.setItem(DEFAULT_LIMIT_KEY, String(cleanLimit));
    setDefaultLimit(cleanLimit);
    toast.success(t("wishSearch.settingsSaved", "Preferences saved."));
  };

  if (state.loading) return <ListSkeleton rows={3} />;
  if (state.error) return <ErrorState error={state.error} onRetry={() => setReloadKey((k) => k + 1)} />;

  return (
    <div className="wishsearch-preferences">
      <form className="form-stack" onSubmit={save}>
        <Field label={t("wishSearch.defaultTopic", "Default topic")}>
          <Select value={defaultTopic} onChange={(e) => setDefaultTopic(e.target.value)}>
            <option value="">—</option>
            {topics.map((topic) => (
              <option key={topic.key} value={topic.key}>
                {topic.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("wishSearch.limitLabel", "Number of results (1–{max})", { max: maxLimit })}>
          <Input type="number" min={1} max={maxLimit} value={defaultLimit} onChange={(e) => setDefaultLimit(e.target.value)} />
        </Field>
        <div>
          <Button type="submit">{t("wishSearch.savePreferences", "Save preferences")}</Button>
        </div>
      </form>

      {config && (
        <dl className="template-preview">
          <dt>{t("wishSearch.activeProvider", "Active provider")}</dt>
          <dd>
            {config.provider}
            {config.configuredProvider && config.configuredProvider !== config.provider
              ? ` ${t("wishSearch.configuredFallback", "(configured: {configured} – falling back)", { configured: config.configuredProvider })}`
              : ""}
          </dd>
          <dt>{t("wishSearch.model", "Model")}</dt>
          <dd>{config.model || t("wishSearch.providerDefault", "provider default")}</dd>
          <dt>{t("wishSearch.available", "Available providers")}</dt>
          <dd>{(config.availableProviders ?? []).join(", ") || "—"}</dd>
        </dl>
      )}
      <p className="settings-panel__description">
        {t(
          "wishSearch.keysHint",
          "Provider selection and API keys are configured server-side via environment variables (AI_PROVIDER, ANTHROPIC_API_KEY, AWS_BEDROCK_*).",
        )}
      </p>
    </div>
  );
}
