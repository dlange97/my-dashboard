// UX 2.3: one sentence per conflict / rejection (plain text, C30). Unknown codes and unknown `limit` values
// (x-extensible-enum on the server) fall back to a generic text instead of breaking.

const LIMIT_TEXT = {
  items: ["checklists.errors.limit_exceeded.items", "Not added: the template already has 500 items."],
  adHoc: ["checklists.errors.limit_exceeded.adHoc", "Not added: the run already has 100 ad hoc items."],
  activeRuns: ["checklists.errors.limit_exceeded.runs", "This template has 20 runs in progress. Finish or abandon one to start a new run."],
  templates: ["checklists.errors.limit_exceeded.templates", "You already have 500 checklists. Move unused ones to the trash to create a new one."],
  sections: ["checklists.errors.limit_exceeded.sections", "Not added: the template already has 30 sections."],
  runEvents: ["checklists.errors.limit_exceeded.runEvents", "This run has too many changes. Finish it and start a new one."],
};

const CODE_TEXT = {
  forbidden: ["checklists.errors.forbidden", "You don't have permission for this change."],
  not_found: ["checklists.errors.not_found", "This item no longer exists."],
  deleted: ["checklists.errors.deleted", "This item was deleted."],
  run_not_in_progress: ["checklists.errors.run_not_in_progress", "This run is no longer in progress. Reopen it to make changes."],
  dependency_failed: ["checklists.errors.dependency_failed.short", "Not saved because an earlier change was rejected."],
  access_revoked: ["checklists.errors.access_revoked", "You no longer have access to this checklist."],
  validation_failed: ["checklists.errors.validation_failed.short", "Not saved: the change isn't valid."],
  too_large: ["checklists.errors.too_large", "Not saved: the change is too large."],
  not_ad_hoc: ["checklists.errors.not_ad_hoc", "Only ad hoc items can be changed in a run."],
};

const STATE_TEXT = {
  unchecked: ["checklists.state.unchecked", "To do"],
  checked: ["checklists.state.checked", "Done"],
  skipped: ["checklists.state.skipped", "Skipped"],
};

// F7b3-04: the entry keeps only the server state/status (from the `current` envelope), never the record itself.
const serverState = (entry) => entry.currentState ?? null;
const serverStatus = (entry) => entry.currentStatus ?? null;

export function stateLabel(t, state) {
  const entry = STATE_TEXT[state];
  return entry ? t(...entry) : String(state ?? "");
}

/** @param {{ status: string, code?: string|null, limit?: string|null, opType: string, mine?: string|null, currentState?: string|null, currentStatus?: string|null }} entry */
export function attentionText(entry, { t }) {
  if (entry.status === "conflict") {
    if (entry.opType === "run_item.set_state") {
      return t("checklists.conflict.stateShort", "Marked as {state} meanwhile. Your \"{mine}\" wasn't saved.", {
        state: stateLabel(t, serverState(entry)),
        mine: stateLabel(t, entry.mine),
      });
    }
    if (entry.opType === "run.complete" || entry.opType === "run.abandon") {
      return t("checklists.conflict.runStatus", "The run was already {status}. Your change wasn't saved.", {
        status: t(`checklists.status.${serverStatus(entry) ?? "in_progress"}`, serverStatus(entry) ?? ""),
      });
    }
    return entry.mine
      ? t("checklists.conflict.textShort", "Changed meanwhile; the server version was kept. Your version: \"{value}\"", { value: entry.mine })
      : t("checklists.conflict.generic", "Changed meanwhile; the server version was kept.");
  }
  if (entry.code === "limit_exceeded") {
    const known = entry.limit && LIMIT_TEXT[entry.limit];
    return known ? t(...known) : t("checklists.errors.limit_exceeded.generic", "Not saved: a limit was reached.");
  }
  const known = entry.code && CODE_TEXT[entry.code];
  return known ? t(...known) : t("checklists.errors.generic", "This change wasn't saved.");
}
