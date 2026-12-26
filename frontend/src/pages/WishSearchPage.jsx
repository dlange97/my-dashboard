import "../components/wishsearch/wishsearch.css";
import React, { useEffect, useMemo, useState } from "react";
import api from "../api/api";
import { Alert, Badge, Button, EmptyState, ErrorState, Field, Input, ListSkeleton, PageHeader, Select } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";

const DEFAULT_TOPIC_KEY = "wishsearch_default_topic";
const DEFAULT_LIMIT_KEY = "wishsearch_default_limit";

// Fields with dedicated rendering, not shown as generic chips.
const SPECIAL_FIELDS = new Set(["title", "url", "description", "summary", "source"]);

/** AI output is untrusted: only http(s) links are rendered as links. */
export function safeHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export default function WishSearchPage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [topics, setTopics] = useState([]);
  const [config, setConfig] = useState(null);
  const [selectedKey, setSelectedKey] = useState(() => localStorage.getItem(DEFAULT_TOPIC_KEY) || "");
  const [criteria, setCriteria] = useState({});
  const [limit, setLimit] = useState(() => Number(localStorage.getItem(DEFAULT_LIMIT_KEY)) || 5);
  const [loadState, setLoadState] = useState({ loading: true, error: null });
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const selectedTopic = useMemo(() => topics.find((topic) => topic.key === selectedKey) || null, [topics, selectedKey]);
  const maxLimit = config?.maxLimit ?? 100;

  useEffect(() => {
    if (!user?.instanceId) return;
    let cancelled = false;
    setLoadState({ loading: true, error: null });
    api
      .getWishTopics()
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.topics) ? data.topics : [];
        setTopics(list);
        setConfig(data?.config ?? null);
        if (data?.config?.defaultLimit && !localStorage.getItem(DEFAULT_LIMIT_KEY)) setLimit(data.config.defaultLimit);
        setSelectedKey((key) => (list.some((topic) => topic.key === key) ? key : (list[0]?.key ?? "")));
        setLoadState({ loading: false, error: null });
      })
      .catch((err) => !cancelled && setLoadState({ loading: false, error: err }));
    return () => {
      cancelled = true;
    };
  }, [user?.instanceId, reloadKey]);

  const selectTopic = (key) => {
    setSelectedKey(key);
    setCriteria({});
    setResult(null);
    setError("");
  };

  async function handleSearch(event) {
    event.preventDefault();
    if (!selectedTopic) return;
    const cleanLimit = Math.max(1, Math.min(maxLimit, Number(limit) || 1));
    setSearching(true);
    setError("");
    setResult(null);
    try {
      setResult(await api.runWishSearch({ topic: selectedTopic.key, criteria, limit: cleanLimit }));
    } catch (err) {
      setError(err.message || t("wishSearch.searchFailed", "Search failed."));
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="wishsearch">
      <PageHeader
        title={t("wishSearch.title", "Wish Search")}
        description={t("wishSearch.subtitle", "Pick a topic, describe what you are looking for and let AI build a matching list.")}
        actions={
          config ? (
            <Badge variant="neutral">
              {t("wishSearch.provider", "Provider")}: {config.provider}
              {config.model ? ` · ${config.model}` : ""}
            </Badge>
          ) : null
        }
      />

      {loadState.loading ? (
        <ListSkeleton rows={3} />
      ) : loadState.error ? (
        <ErrorState error={loadState.error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : topics.length === 0 ? (
        <EmptyState title={t("wishSearch.noTopics", "No topics are configured yet.")} />
      ) : (
        <>
          <div className="wishsearch-topics" role="group" aria-label={t("wishSearch.topic", "Topic")}>
            {topics.map((topic) => (
              <button
                key={topic.key}
                type="button"
                className="wishsearch-topic-card"
                aria-pressed={topic.key === selectedKey}
                onClick={() => selectTopic(topic.key)}
              >
                <span className="wishsearch-topic-icon" aria-hidden="true">
                  {topic.icon}
                </span>
                <span className="wishsearch-topic-label">{topic.label}</span>
              </button>
            ))}
          </div>

          {selectedTopic && (
            <form className="wishsearch-form" onSubmit={handleSearch} aria-label={selectedTopic.label}>
              <div className="wishsearch-fields">
                {(selectedTopic.fields ?? []).map((field) => (
                  <Field key={field.name} label={`${field.label}${field.unit ? ` (${field.unit})` : ""}`} optional>
                    {field.type === "select" ? (
                      <Select value={criteria[field.name] ?? ""} onChange={(e) => setCriteria((c) => ({ ...c, [field.name]: e.target.value }))}>
                        <option value="">—</option>
                        {(field.options ?? []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        type={field.type === "number" ? "number" : "text"}
                        value={criteria[field.name] ?? ""}
                        placeholder={field.placeholder ?? ""}
                        onChange={(e) => setCriteria((c) => ({ ...c, [field.name]: e.target.value }))}
                      />
                    )}
                  </Field>
                ))}
              </div>
              <div className="wishsearch-controls">
                <Field label={t("wishSearch.limitLabel", "Number of results (1–{max})", { max: maxLimit })} className="wishsearch-limit">
                  <Input type="number" min={1} max={maxLimit} value={limit} onChange={(e) => setLimit(e.target.value)} />
                </Field>
                <Button type="submit" loading={searching}>
                  {searching ? t("wishSearch.searching", "Searching…") : t("wishSearch.search", "Search")}
                </Button>
              </div>
            </form>
          )}

          {error && (
            <Alert variant="error" live="assertive">
              {error}
            </Alert>
          )}

          <div aria-live="polite">
            {result && (
              <section className="wishsearch-results" aria-labelledby="wishsearch-results-title">
                <h2 id="wishsearch-results-title">{t("wishSearch.resultsCount", "Results: {count}", { count: result.count ?? 0 })}</h2>
                {!result.count ? (
                  <EmptyState variant="compact" title={t("wishSearch.noResults", "No matching results found.")} />
                ) : (
                  <ul className="wishsearch-result-list">
                    {(result.items ?? []).map((item, index) => (
                      <ResultCard key={index} item={item} />
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ResultCard({ item }) {
  const description = item.description || item.summary || "";
  const href = item.url ? safeHttpUrl(item.url) : null;
  const chips = Object.entries(item).filter(([key, value]) => !SPECIAL_FIELDS.has(key) && String(value ?? "").trim() !== "");

  return (
    <li className="wishsearch-card">
      <h3 className="wishsearch-card-title">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {item.title}
          </a>
        ) : (
          item.title
        )}
      </h3>
      {chips.length > 0 && (
        <ul className="wishsearch-chips">
          {chips.map(([key, value]) => (
            <li key={key} className="wishsearch-chip">
              <strong>{key}:</strong> {String(value)}
            </li>
          ))}
        </ul>
      )}
      {description && <p className="wishsearch-card-desc">{description}</p>}
      {item.source && <span className="wishsearch-card-source">{item.source}</span>}
    </li>
  );
}
