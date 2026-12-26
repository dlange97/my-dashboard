#!/usr/bin/env bash
# photon-import (G1, GEO-P30/P31): one-shot job of the `photon-import` compose service (image target `import`).
#
#   run    (default) fetch the snapshot pinned in dataset.lock over HTTPS, verify it (server MD5, pinned SHA-256,
#          size, zstd -t), import it into a NEW directory /data/releases/<release>, smoke test it with a private
#          Photon on 127.0.0.1, then switch /data/current to it (atomic symlink rename). The running `photon`
#          service keeps serving the old directory until it is restarted.
#   prune  delete every release directory except the current one, and the downloaded dumps.
#   status print the current release and disk usage.
#
# Trust on first use: with an empty PHOTON_DATASET_SHA256 the computed hash is written to dataset.lock (with the
# date) and must be reviewed and committed. The job runs on an egress network; the `photon` service never does.
set -Eeuo pipefail
umask 0027

LOCK=${PHOTON_LOCK:-/etc/photon/dataset.lock}
DATA=${PHOTON_DATA:-/data}
MIN_FREE_GB=${PHOTON_MIN_FREE_GB:-20}
IMPORT_HEAP=${PHOTON_IMPORT_HEAP:-3g}
IMPORT_THREADS=${PHOTON_IMPORT_THREADS:-1}
LANGUAGES=${PHOTON_LANGUAGES:-pl,en}
BASE_URL=https://download1.graphhopper.com/public/europe/poland
JAR=/opt/photon/photon.jar
SMOKE_PORT=2399

log() { printf '%s photon-import: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# KEY=VALUE from the lock file; the file is parsed, never sourced (no code from it runs).
lock_get() {
  sed -n "s/^$1=\([A-Za-z0-9._:-]*\)\$/\1/p" "$LOCK" | tail -n 1
}

# Rewrite one key in place (cat > keeps the inode: the lock is a single-file bind mount).
lock_set() {
  local key=$1 value=$2 content
  content=$(sed "s|^${key}=.*\$|${key}=${value}|" "$LOCK")
  printf '%s\n' "$content" > "$LOCK"
}

free_gb() {
  df -Pk "$DATA" | awk 'NR == 2 { printf "%d", $4 / 1024 / 1024 }'
}

fetch() {
  local name=$1 dump=$2 url="$BASE_URL/$1.jsonl.zst"
  if [[ -f "$dump" ]]; then
    log "dump already downloaded: $(basename "$dump")"
    return
  fi
  log "downloading $url"
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 --retry-delay 5 --connect-timeout 20 \
    -o "$dump.part" "$url"
  mv -f "$dump.part" "$dump"
}

verify() {
  local name=$1 dump=$2 md5_line md5 size sha expected_sha prev_size
  # 1. MD5 from the server: protects against transfer errors only (same host as the dump).
  md5_line=$(curl --proto '=https' --tlsv1.2 -fsSL --retry 3 --connect-timeout 20 "$BASE_URL/$name.jsonl.zst.md5")
  md5=${md5_line%% *}
  [[ "$md5" =~ ^[0-9a-f]{32}$ ]] || die "unexpected .md5 format"
  printf '%s  %s\n' "$md5" "$dump" | md5sum -c --quiet - || die "MD5 mismatch (server .md5)"
  log "MD5 ok ($md5)"

  # 2. size against the previous pin (+-10 %), 3. SHA-256 against the pin (TOFU when empty).
  size=$(stat -c %s "$dump")
  sha=$(sha256sum "$dump" | cut -d ' ' -f 1)
  expected_sha=$(lock_get PHOTON_DATASET_SHA256)
  prev_size=$(lock_get PHOTON_DATASET_SIZE)
  if [[ -z "$expected_sha" ]]; then
    if [[ -n "$prev_size" && "$prev_size" -gt 0 ]]; then
      local low=$(( prev_size * 90 / 100 )) high=$(( prev_size * 110 / 100 ))
      (( size >= low && size <= high )) || die "size $size outside +-10 % of the previous snapshot ($prev_size)"
    fi
    lock_set PHOTON_DATASET_SHA256 "$sha"
    lock_set PHOTON_DATASET_SIZE "$size"
    lock_set PHOTON_DATASET_PINNED "$(date -u +%Y-%m-%d)"
    log "TRUST ON FIRST USE: pinned sha256=$sha size=$size in dataset.lock: review and commit it"
  else
    [[ "$sha" == "$expected_sha" ]] || die "SHA-256 mismatch: got $sha, dataset.lock pins $expected_sha"
    log "SHA-256 ok ($sha)"
  fi

  # 4. archive integrity.
  zstd -q -t "$dump" || die "zstd -t failed"
  log "zstd -t ok, size $size B"
}

smoke_test() {
  local dir=$1 pid i body
  log "smoke test: private Photon on 127.0.0.1:$SMOKE_PORT"
  java -Xmx"$IMPORT_HEAP" -XX:+ExitOnOutOfMemoryError -Djava.io.tmpdir=/tmp \
    -Dlog4j2.configurationFile=/opt/photon/log4j2.xml \
    -jar "$JAR" serve -data-dir "$dir" -listen-ip 127.0.0.1 -listen-port "$SMOKE_PORT" \
    -max-results 5 -query-timeout 1 -default-language pl &
  pid=$!
  for i in $(seq 1 120); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$SMOKE_PORT/status" >/dev/null 2>&1; then break; fi
    kill -0 "$pid" 2>/dev/null || die "smoke Photon exited"
    sleep 2
  done
  curl -fsS --max-time 2 "http://127.0.0.1:$SMOKE_PORT/status" >/dev/null || { kill "$pid"; die "smoke: /status not up"; }

  local queries=(
    "/api?q=Krak%C3%B3w&limit=1&lang=pl"
    "/api?q=Warszawa&limit=1&lang=pl"
    "/reverse?lat=52.2297&lon=21.0122&limit=1&lang=pl"
  )
  for q in "${queries[@]}"; do
    body=$(curl -fsS --max-time 5 "http://127.0.0.1:$SMOKE_PORT$q") || { kill "$pid"; die "smoke: request failed"; }
    [[ "$body" == *'"type":"Feature"'* ]] || { kill "$pid"; die "smoke: no result for a control query"; }
  done
  # GEO-P06: limit above -max-results must not return more than 5 features.
  body=$(curl -sS --max-time 5 "http://127.0.0.1:$SMOKE_PORT/api?q=war&limit=50") || true
  local count
  count=$(grep -o '"type":"Feature"' <<<"$body" | wc -l || true)
  (( count <= 5 )) || { kill "$pid"; die "smoke: -max-results not enforced ($count)"; }
  kill "$pid"
  wait "$pid" 2>/dev/null || true
  log "smoke test ok (3 control queries, limit capped)"
}

cmd_run() {
  [[ -r "$LOCK" ]] || die "dataset.lock not readable at $LOCK"
  local name release dump target start elapsed
  name=$(lock_get PHOTON_DATASET)
  [[ "$name" =~ ^photon-dump-poland-release-[0-9]{6}$ ]] || die "PHOTON_DATASET must be photon-dump-poland-release-YYMMDD"
  release=${name#photon-dump-poland-}
  target="$DATA/releases/$release"

  local free; free=$(free_gb)
  (( free >= MIN_FREE_GB )) || die "only ${free} GB free on $DATA, need >= ${MIN_FREE_GB} GB"
  log "free space ${free} GB, release $release"

  mkdir -p "$DATA/download" "$DATA/releases"
  dump="$DATA/download/$name.jsonl.zst"
  fetch "$name" "$dump"
  verify "$name" "$dump"

  if [[ -f "$target/.complete" ]]; then
    log "release $release already imported and tested"
  else
    rm -rf -- "$target"
    mkdir -p "$target"
    log "importing into $target (languages $LANGUAGES, heap $IMPORT_HEAP, threads $IMPORT_THREADS)"
    start=$(date +%s)
    zstd -dc "$dump" | java -Xmx"$IMPORT_HEAP" -XX:+ExitOnOutOfMemoryError -Djava.io.tmpdir=/tmp \
      -jar "$JAR" import -import-file - -data-dir "$target" -languages "$LANGUAGES" -country-codes pl \
      -j "$IMPORT_THREADS"
    elapsed=$(( $(date +%s) - start ))
    log "import finished in ${elapsed}s, index size $(du -sh "$target" | cut -f 1)"
    smoke_test "$target"
    printf 'dataset=%s\nsha256=%s\nimported=%s\nimport_seconds=%s\n' \
      "$name" "$(lock_get PHOTON_DATASET_SHA256)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$elapsed" > "$target/DATASET"
    touch "$target/.complete"
  fi

  ln -sfn "releases/$release" "$DATA/current.new"
  mv -Tf "$DATA/current.new" "$DATA/current"
  log "switched $DATA/current -> releases/$release"
  log "next: restart photon, then 'photon-import prune'; set GEOCODING_DATASET_VERSION=$release"
}

cmd_prune() {
  local current
  current=$(readlink "$DATA/current" 2>/dev/null || true)
  [[ -n "$current" ]] || die "no current release, nothing pruned"
  for dir in "$DATA"/releases/*; do
    [[ -d "$dir" ]] || continue
    [[ "releases/$(basename "$dir")" == "$current" ]] && continue
    log "removing old release $(basename "$dir")"
    rm -rf -- "$dir"
  done
  rm -f -- "$DATA"/download/*.jsonl.zst "$DATA"/download/*.part
  log "pruned; current: $current"
}

cmd_status() {
  log "current: $(readlink "$DATA/current" 2>/dev/null || echo none)"
  du -sh "$DATA"/releases/* "$DATA"/download 2>/dev/null || true
  [[ -f "$DATA/current/DATASET" ]] && cat "$DATA/current/DATASET"
  log "free: $(free_gb) GB"
}

case "${1:-run}" in
  run) cmd_run ;;
  prune) cmd_prune ;;
  status) cmd_status ;;
  *) die "usage: photon-import [run|prune|status]" ;;
esac
