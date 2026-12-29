#!/usr/bin/env bash
# N-5 (D1-fix2): every `ignore` exception in deny.toml carries `review-by YYYY-MM-DD` in its reason, and the date
# has not passed. Fails CI on the review date, so an exception cannot silently outlive its review.
# Usage: scripts/check-deny-review-dates.sh [deny.toml]   (TODAY=YYYY-MM-DD overrides the date, for tests)
set -euo pipefail
file="${1:-deny.toml}"
today="${TODAY:-$(date -u +%F)}"
if ! [[ "$today" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then echo "bad TODAY: $today" >&2; exit 2; fi

status=0
entries=0
# One exception per line: `{ id = "...", reason = "..." }` (the format used in deny.toml).
while IFS= read -r line; do
  entries=$((entries + 1))
  id=$(sed -n 's/.*id = "\([^"]*\)".*/\1/p' <<<"$line")
  date=$(sed -n 's/.*review-by \([0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}\).*/\1/p' <<<"$line")
  if [[ -z "$date" ]]; then
    echo "::error file=$file::$id has no 'review-by YYYY-MM-DD' in its reason"
    status=1
  elif [[ "$date" < "$today" ]]; then
    echo "::error file=$file::$id: review date $date has passed (today $today); review the exception and set a new date"
    status=1
  else
    echo "ok: $id review-by $date"
  fi
done < <(grep -E '^\s*\{ *id *= *"' "$file" || true)

# Every advisory id outside comments must be in that one-line form, so none escapes the check.
ids=$(grep -vE '^\s*#' "$file" | grep -oE '"RUSTSEC-[0-9]{4}-[0-9]{4}"' | wc -l | tr -d ' ')
if [[ "$ids" != "$entries" ]]; then
  echo "::error file=$file::$ids RUSTSEC ids but $entries one-line exceptions: use { id = \"...\", reason = \"... review-by YYYY-MM-DD\" }"
  status=1
fi

echo "exceptions checked: $entries"
exit "$status"
