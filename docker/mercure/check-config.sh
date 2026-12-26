#!/usr/bin/env bash
# L2 (SR-L24/L30, L1P-05, D-L5 b, D-L13): static checks of the hub image and its config. CI job `mercure`.
#   - Dockerfile: one FROM, dunglas/mercure 1.x pinned by digest; non-root USER 65534.
#   - Caddyfile (prod) and Caddyfile.dev, comments stripped: none of the PoC / demo features, ES256 keys from files
#     only, transport local, the limits present, admin off, no `log` inside the site block.
#   - The two files differ ONLY in the cookie name (prod `__Host-mercure_access_token`, dev `mercure_access_token`)
#     and the dev CORS origin http://localhost:3000 (desktop `tauri dev`), which prod must never carry.
#   - L1P-11: no PoC variant (naive|nolimit|buffered|/echo/) in docker/nginx/*.conf.
# Usage: docker/mercure/check-config.sh (from anywhere in the repo)
set -euo pipefail
cd "$(dirname "$0")"
fail=0
ok()  { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
strip() { sed 's/#.*//' "$1" | grep -v '^[[:space:]]*$'; }

froms="$(grep -cE '^FROM ' Dockerfile)"
[ "$froms" = 1 ] && grep -qE '^FROM dunglas/mercure:v1\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}$' Dockerfile \
  && ok "Dockerfile: dunglas/mercure 1.x pinned by digest" || bad "Dockerfile: FROM must be dunglas/mercure:v1.x@sha256:<digest> (once)"
grep -qE '^USER 65534:65534$' Dockerfile && ok "Dockerfile: USER 65534:65534" || bad "Dockerfile: USER 65534:65534 missing"

for file in Caddyfile Caddyfile.dev; do
  body="$(strip "$file")"
  for word in anonymous subscriptions debugger playground demo protocol_version_compatibility publish_origins metrics \
              jwks_uri jwks HS256 HS384 HS512 bolt '\bui\b' 'cors_origins[^[:alnum:]]*\*' 'admin[[:space:]]+[^o]' ; do
    if grep -qiE "$word" <<<"$body"; then bad "$file: forbidden directive /$word/"; else ok "$file: no /$word/"; fi
  done
  for need in 'admin off' 'transport local' 'subscription_limits ' 'max_request_body_size ' 'heartbeat ' 'write_timeout ' \
              'trusted_proxies_strict' 'jwt \{file\./run/secrets/mercure_publisher_pub\} ES256' \
              'jwt \{file\./run/secrets/mercure_subscriber_pub\} ES256'; do
    if grep -qE "$need" <<<"$body"; then ok "$file: has /$need/"; else bad "$file: missing /$need/"; fi
  done
  if awk '/^:8080[[:space:]]*\{/{s=1} s && /^[[:space:]]*log([[:space:]]|\{|$)/{f=1} END{exit !f}' <<<"$body"; then
    bad "$file: log directive inside the site block (would log every subscriber, PoC P5)"
  else
    ok "$file: no log inside the site block"
  fi
done

grep -qE '^[[:space:]]*cookie_name __Host-mercure_access_token$' <(strip Caddyfile) && ok "prod cookie __Host-mercure_access_token" || bad "prod Caddyfile: cookie_name __Host-mercure_access_token missing"
grep -qE '^[[:space:]]*cookie_name mercure_access_token$' <(strip Caddyfile.dev) && ok "dev cookie mercure_access_token" || bad "Caddyfile.dev: cookie_name mercure_access_token missing"
grep -qE '^[[:space:]]*cors_origins https://tauri\.localhost$' <(strip Caddyfile) \
  && ok "prod cors_origins = https://tauri.localhost only" || bad "prod Caddyfile: cors_origins must be exactly https://tauri.localhost"
if grep -qiE 'http://|localhost:3000' <(strip Caddyfile); then bad "prod Caddyfile contains an http:// or dev origin (localhost:3000)"; else ok "prod Caddyfile has no http:// or dev origin"; fi
grep -qE '^[[:space:]]*cors_origins https://tauri\.localhost http://localhost:3000$' <(strip Caddyfile.dev) \
  && ok "dev cors_origins adds only http://localhost:3000 (tauri dev)" || bad "Caddyfile.dev: cors_origins must be https://tauri.localhost http://localhost:3000"
if diff <(strip Caddyfile | grep -vE 'cookie_name|cors_origins') <(strip Caddyfile.dev | grep -vE 'cookie_name|cors_origins') >/dev/null; then
  ok "prod and dev Caddyfile differ only in the cookie name and the dev CORS origin"
else
  bad "prod and dev Caddyfile differ beyond the cookie name and the dev CORS origin"
fi


# L1P-11: the deliberately unsafe PoC variants (docker/mercure-poc/nginx) never reach the real gateway config.
if grep -rlE --include='*.conf' 'naive|nolimit|buffered|/echo/' ../nginx >/dev/null 2>&1; then
  bad "docker/nginx contains a PoC variant (naive|nolimit|buffered|/echo/): $(grep -rlE --include='*.conf' 'naive|nolimit|buffered|/echo/' ../nginx | tr '\n' ' ')"
else
  ok "docker/nginx has no PoC variant"
fi

[ "$fail" -eq 0 ] || { echo "RESULT: FAILED"; exit 1; }
echo "RESULT: hub config intact"
