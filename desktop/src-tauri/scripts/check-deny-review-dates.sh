#!/usr/bin/env bash
# N-5 (D1-fix2): every `ignore` exception in deny.toml carries `review-by YYYY-MM-DD` in its reason, and the date
# has not passed. Fails CI on the review date, so an exception cannot silently outlive its review.
# Usage: scripts/check-deny-review-dates.sh [deny.toml]   (TODAY=YYYY-MM-DD overrides the date, for tests)
set -euo pipefail
file="${1:-deny.toml}"
today="${TODAY:-$(date -u +%F)}"
if ! [[ "$today" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then echo "bad TODAY: $today" >&2; exit 2; fi

# A review date may be at most a year ahead, so "9999-99-99" is not a permanent exception.
max="$(( 10#${today:0:4} + 1 ))${today:4}"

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
  elif [[ "$date" > "$max" ]]; then
    echo "::error::$id: review date $date is more than a year ahead (max $max)"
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

# cargo audit exceptions next to it (.cargo/audit.toml): `"RUSTSEC-...", # reason; review-by YYYY-MM-DD`.
audit="$(dirname "$file")/.cargo/audit.toml"
if [[ -f "$audit" ]]; then
  # Only `[advisories]` with a one-line-per-id `ignore` list: any other key (e.g. severity_threshold) could mute the audit.
  if extra=$(grep -nvE '^\s*(#.*)?$|^\[advisories\]\s*$|^ignore = \[\s*$|^\]\s*$|^\s*"RUSTSEC-[0-9]{4}-[0-9]{4}", *#' "$audit"); then
    echo "::error file=$audit::only [advisories] ignore entries are allowed, found: $extra"
    status=1
  fi
  while IFS= read -r line; do
    entries=$((entries + 1))
    id=$(grep -oE 'RUSTSEC-[0-9]{4}-[0-9]{4}' <<<"${line%%#*}" | paste -sd, -)
    date=$(sed -n 's/.*#.*review-by \([0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}\).*/\1/p' <<<"$line")
    if [[ "$id" == *,* || -z "$date" ]]; then
      echo "::error file=$audit::$id needs its own line with '# ... review-by YYYY-MM-DD'"
      status=1
    elif [[ "$date" > "$max" ]]; then
      echo "::error file=$audit::$id: review date $date is more than a year ahead (max $max)"
      status=1
    elif [[ "$date" < "$today" ]]; then
      echo "::error file=$audit::$id: review date $date has passed (today $today); review the exception and set a new date"
      status=1
    else
      echo "ok: $id review-by $date (cargo audit)"
    fi
  done < <(grep -vE '^\s*#' "$audit" | grep -E 'RUSTSEC-' || true)
fi

echo "exceptions checked: $entries"
exit "$status"
