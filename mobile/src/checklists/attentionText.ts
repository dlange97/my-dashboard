// UX 2.3: one sentence per conflict / rejection (plain text, C30). Unknown codes and unknown `limit` values
// (x-extensible-enum on the server) fall back to a generic text instead of breaking.
// Port of frontend/src/components/checklists/attentionText.js (candidate for sharing).
import type { Translate } from "./i18n";

/** F7b3-02: only what the text needs; never a copy of the server record. */
export interface AttentionEntry {
  id: string;
  status: string;
  code: string | null;
  limit: string | null;
  opType: string;
  entityId: string;
  rootId: string | null;
  mine: string | null;
  currentState: string | null;
  currentStatus: string | null;
  at: number;
}

const LIMIT_KEY: Record<string, string> = {
  items: "checklists.errors.limit_exceeded.items",
  adHoc: "checklists.errors.limit_exceeded.adHoc",
  activeRuns: "checklists.errors.limit_exceeded.runs",
  templates: "checklists.errors.limit_exceeded.templates",
  sections: "checklists.errors.limit_exceeded.sections",
  runEvents: "checklists.errors.limit_exceeded.runEvents",
};

const CODE_KEY: Record<string, string> = {
  forbidden: "checklists.errors.forbidden",
  not_found: "checklists.errors.not_found",
  deleted: "checklists.errors.deleted",
  run_not_in_progress: "checklists.errors.run_not_in_progress",
  dependency_failed: "checklists.errors.dependency_failed.short",
  access_revoked: "checklists.errors.access_revoked",
  validation_failed: "checklists.errors.validation_failed.short",
  too_large: "checklists.errors.too_large",
  not_ad_hoc: "checklists.errors.not_ad_hoc",
};

const own = (map: Record<string, string>, key: string | null): string | undefined =>
  key !== null && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;

const STATES = new Set(["unchecked", "checked", "skipped"]);
const STATUSES = new Set(["in_progress", "completed", "abandoned"]);

export function stateLabel(tx: Translate, state: string | null | undefined): string {
  return state && STATES.has(state) ? tx(`checklists.state.${state}`) : String(state ?? "");
}

export function statusLabel(tx: Translate, status: string | null | undefined): string {
  return status && STATUSES.has(status) ? tx(`checklists.status.${status}`) : String(status ?? "");
}

export function attentionText(entry: Pick<AttentionEntry, "status" | "code" | "limit" | "opType" | "mine" | "currentState" | "currentStatus">, tx: Translate): string {
  if (entry.status === "conflict") {
    if (entry.opType === "run_item.set_state") {
      return tx("checklists.conflict.stateShort", { state: stateLabel(tx, entry.currentState), mine: stateLabel(tx, entry.mine) });
    }
    if (entry.opType === "run.complete" || entry.opType === "run.abandon") {
      return tx("checklists.conflict.runStatus", { status: statusLabel(tx, entry.currentStatus ?? "in_progress") });
    }
    return entry.mine ? tx("checklists.conflict.textShort", { value: entry.mine }) : tx("checklists.conflict.generic");
  }
  if (entry.code === "limit_exceeded") {
    const key = own(LIMIT_KEY, entry.limit);
    return tx(key ?? "checklists.errors.limit_exceeded.generic");
  }
  const key = own(CODE_KEY, entry.code);
  return tx(key ?? "checklists.errors.generic");
}
