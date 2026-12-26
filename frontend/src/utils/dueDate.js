/** Date-only helpers for task due dates ("YYYY-MM-DD…", local time). */
export function parseDateLocal(value) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function startOfToday(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Whole days from today (negative = overdue), or null without a date. */
export function daysUntil(value, now = new Date()) {
  const due = parseDateLocal(value);
  if (!due) return null;
  return Math.round((due.getTime() - startOfToday(now).getTime()) / 86400000);
}

/** "overdue" | "today" | "tomorrow" | "week" | "later" | "none" */
export function dueGroup(value, now = new Date()) {
  const days = daysUntil(value, now);
  if (days === null) return "none";
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days <= 7) return "week";
  return "later";
}

/** Short label: "today" / "tomorrow" / localized date. */
export function formatDue(value, t, locale = "pl-PL", now = new Date()) {
  const days = daysUntil(value, now);
  if (days === null) return null;
  if (days === 0) return t("todo.due.today", "today");
  if (days === 1) return t("todo.due.tomorrow", "tomorrow");
  return parseDateLocal(value).toLocaleDateString(locale, { day: "numeric", month: "numeric" });
}
