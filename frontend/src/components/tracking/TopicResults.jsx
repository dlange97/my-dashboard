import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { lazyChunk } from "../../app/lazyChunk";
import ChunkBoundary from "../pwa/ChunkBoundary";
import { queryKeys } from "../../api/queryClient";
import { MQ, useMediaQuery } from "../../hooks/useMediaQuery";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { Button, EmptyState, ListSkeleton, QueryBoundary, Segmented, useToast } from "../ui";
import { safeHref, TRACKING_ANNOTATE } from "../../utils/tracking";
import { countFilters, filterResults, loadResults, matchesCriteria, PER_PAGE, readView, sortResults, writeView } from "../../utils/trackingResults";
import AnnotationDialog from "./AnnotationDialog";
import CompareDialog from "./CompareDialog";
import PriceHistoryDialog from "./PriceHistoryDialog";
import ResultCard from "./ResultCard";
import ResultsTable from "./ResultsTable";
import ResultsToolbar from "./ResultsToolbar";

const PlanEvent = lazyChunk(() => import("./PlanDialogs").then((m) => ({ default: m.PlanEvent })));
const PlanTodo = lazyChunk(() => import("./PlanDialogs").then((m) => ({ default: m.PlanTodo })));

/** Only the layout is remembered on the device (SR-ZA09). */
const LAYOUT_KEY = "tracking_layout";
const readLayout = () => {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "table" ? "table" : "cards";
  } catch {
    return "cards";
  }
};

/** The results of a topic: tabs, search, filters, sorting, cards or table, comparison and the actions of a result. */
export default function TopicResults({ topic, instanceId, act, onShown }) {
  const { t, locale } = useTranslation();
  const { hasPermission } = useAuth();
  const toast = useToast();
  const client = useQueryClient();
  const wide = useMediaQuery(MQ.md);
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => readView(params), [params]);
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState(readLayout);
  const [picked, setPicked] = useState([]);
  const [dialog, setDialog] = useState(null);
  const focusAfterHide = useRef(null);
  const headingRef = useRef(null);
  const { view, filters, sort, dir } = state;
  const property = topic.type === "real_estate";
  const run = topic.lastRun;
  const can = { annotate: hasPermission(TRACKING_ANNOTATE), events: hasPermission("events.manage"), todos: hasPermission("todos.manage") };

  // The state of the last run is part of the key: a finished check reloads the list.
  const resultsKey = queryKeys.trackingResults(instanceId, topic.id, view, "list", `${run?.id}:${run?.status}`);
  const results = useQuery({
    queryKey: resultsKey,
    queryFn: () => loadResults((page) => api.getTrackingResults(topic.id, { view, page, perPage: PER_PAGE }, instanceId)),
    placeholderData: keepPreviousData,
  });
  const { data, isPlaceholderData } = results;
  const items = useMemo(() => data?.items ?? [], [data]);
  const visible = useMemo(
    () => sortResults(filterResults(items, { query, filters, view, criteria: topic.filters }), sort, dir, locale),
    [items, query, filters, view, topic.filters, sort, dir, locale],
  );
  const filtered = countFilters(filters, view) > 0 || query.trim() !== "";

  // Results count as seen only when the whole list was shown: a filter must not swallow new ones nobody saw.
  useEffect(() => {
    if (isPlaceholderData || filtered || items.length === 0 || (view !== "new" && view !== "all")) return;
    onShown(items.reduce((max, item) => [item.firstSeenAt, item.priceChangedAt ?? ""].reduce((a, b) => (b > a ? b : a), max), ""));
  }, [items, isPlaceholderData, filtered, view, onShown]);

  // After hiding, the focus goes to the next result, or to the heading of the list.
  useEffect(() => {
    const target = focusAfterHide.current;
    if (!target || items.some((item) => item.id === target.hidden)) return;
    focusAfterHide.current = null;
    (document.getElementById(`result-${target.next}`) ?? headingRef.current)?.focus();
  }, [items]);

  const change = (next) => setParams(writeView({ ...state, ...next }), { replace: true });
  const changeLayout = (value) => {
    setLayout(value);
    try {
      localStorage.setItem(LAYOUT_KEY, value);
    } catch {
      // storage unavailable: until the page is left
    }
  };
  const open = (kind, item) => setDialog({ kind, item });
  const close = () => setDialog(null);
  const reload = async (id) => {
    await client.invalidateQueries({ queryKey: queryKeys.tracking(instanceId) });
    return client.getQueryData(resultsKey)?.items.find((item) => item.id === id);
  };

  const setState = async (item, next) => {
    if (next === "hidden") {
      const index = visible.indexOf(item);
      focusAfterHide.current = { hidden: item.id, next: (visible[index + 1] ?? visible[index - 1])?.id };
    }
    const saved = await act(() => api.updateTrackingResult(item.id, next, instanceId));
    if (!saved) {
      focusAfterHide.current = null;
      return;
    }
    const messages = {
      hidden: t("tracking.hidden.toast", "Result hidden."),
      saved: t("tracking.saved.toast", "Saved."),
      active: item.state === "hidden" ? t("tracking.restored.toast", "Result restored.") : t("tracking.unsaved.toast", "Removed from the saved ones."),
    };
    toast.show({
      message: messages[next],
      action: { label: t("common.undo", "Undo"), onClick: () => act(() => api.updateTrackingResult(item.id, item.state, instanceId)) },
    });
  };

  const compared = view === "saved" ? items.filter((item) => picked.includes(item.id)) : [];
  const isOutside = (item) => !matchesCriteria(item, topic.filters);
  const shared = { property, can, onOpen: open, onState: setState, ...(view === "saved" ? { picked: compared.map((i) => i.id), onPick: setPicked } : {}) };
  const counts = data?.counts;
  const tabs = { new: t("tracking.tab.new", "New"), all: t("tracking.tab.all", "All"), saved: t("tracking.tab.saved", "Saved"), hidden: t("tracking.tab.hidden", "Hidden") };

  const nothing = () => {
    if (items.length > 0) {
      return { title: t("tracking.filters.none", "No result matches the filters"), body: t("tracking.filters.none.body", "Filters work only on the results found. They do not change the topic criteria.") };
    }
    if (view === "new") return { title: t("tracking.noNew", "Nothing new since last time") };
    if (view === "saved") return { title: t("tracking.noSaved", "Nothing saved yet"), body: t("tracking.noSaved.body", "Saved results are kept here. You can compare them.") };
    const rejected = view === "all" && run?.status === "succeeded" && run.rejectedCount > 0;
    return {
      title: t("tracking.noResults", "No results here yet"),
      body: rejected ? t("tracking.rejected", "Skipped {count} without a trustworthy source or outside the filters.", { count: run.rejectedCount }) : undefined,
    };
  };

  return (
    <section className={`tracking-detail${compared.length ? " tracking-detail--bar" : ""}`} aria-labelledby="tracking-results-title">
      <h2 id="tracking-results-title" className="visually-hidden" tabIndex={-1} ref={headingRef}>{t("tracking.results", "Results")}</h2>
      <Segmented
        label={t("tracking.view", "Which results")}
        value={view}
        onChange={(value) => {
          setPicked([]);
          change({ view: value });
        }}
        options={Object.entries(tabs).map(([value, label]) => ({ value, label, count: counts?.[value] }))}
      />
      <p className="tracking-disclaimer">
        {t("tracking.disclaimer", "Hints read automatically. Check price and availability at the source. The list is not complete. Never pay a deposit without verifying the offer.")}
      </p>

      <QueryBoundary query={results} loading={<ListSkeleton rows={3} />}>
        {() => (
          <>
            {(items.length > 0 || filtered) && (
              <ResultsToolbar state={state} onChange={change} query={query} onQuery={setQuery} items={items} shown={visible.length} total={data.total} property={property} wide={wide} layout={layout} onLayout={changeLayout} />
            )}
            {visible.length === 0 && <EmptyState variant="compact" as="h3" {...nothing()} />}
            {visible.length > 0 && wide && layout === "table" && (
              <ResultsTable
                {...shared}
                items={visible}
                caption={t("tracking.table.caption", "Results of the topic {name}", { name: topic.name })}
                isOutside={isOutside}
                sort={sort}
                dir={dir}
                onSort={(key) => change({ sort: key, dir: sort === key ? (dir === "asc" ? "desc" : "asc") : key === "first" ? "desc" : "asc" })}
              />
            )}
            {visible.length > 0 && !(wide && layout === "table") && (
              <ul className="tracking-list">
                {visible.map((item) => <ResultCard key={item.id} {...shared} item={item} outside={isOutside(item)} />)}
              </ul>
            )}
            {data.listPages.length > 0 && (
              <details className="tracking-pages">
                <summary>{t("tracking.listPages", "Pages with many offers ({count})", { count: data.listPages.length })}</summary>
                <ul>
                  {data.listPages.map((p) => (
                    <li key={p.id}>
                      {safeHref(p.url) && (
                        <a className="tracking-card__source" href={p.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
                          {p.domain}: {p.title}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </QueryBoundary>

      {compared.length > 0 && (
        <div className="tracking-bar" role="region" aria-label={t("tracking.compare.title", "Comparison")}>
          <span role="status">{t("tracking.compare.count", "Selected: {count} (4 at most)", { count: compared.length })}</span>
          <Button disabled={compared.length < 2} onClick={() => open("compare")}>{t("tracking.compare", "Compare")}</Button>
          <Button variant="ghost" onClick={() => setPicked([])}>{t("tracking.compare.clear", "Clear selection")}</Button>
        </div>
      )}

      {dialog?.kind === "compare" && <CompareDialog items={compared} property={property} onClose={close} />}
      {dialog?.kind === "annotate" && <AnnotationDialog item={dialog.item} property={property} instanceId={instanceId} onReload={() => reload(dialog.item.id)} onClose={close} />}
      {dialog?.kind === "prices" && <PriceHistoryDialog item={dialog.item} instanceId={instanceId} onClose={close} />}
      <ChunkBoundary key={dialog?.kind ?? "none"} onClose={close}>
        <Suspense fallback={null}>
          {dialog?.kind === "event" && <PlanEvent item={dialog.item} property={property} onClose={close} />}
          {dialog?.kind === "todo" && <PlanTodo item={dialog.item} property={property} onClose={close} />}
        </Suspense>
      </ChunkBoundary>
    </section>
  );
}
