#!/usr/bin/env bash
# Runs the REAL docker/nginx/prod.conf (and default.conf: nginx -t) in Docker in front of a stub PHP-FPM that
# echoes what PHP would see, and asserts the SEC-08 / SEC-17 behaviour:
#   - /<svc>/ready: exact-match locations; ACL = loopback + the allow file ONLY (W6-03): a private peer (LB without
#     real_ip, Docker NAT) is NOT allowed and a spoofed X-Forwarded-For does not help
#   - a client-sent X-Forwarded-For / X-Real-IP / Forwarded never reaches PHP (REMOTE_ADDR and X-Forwarded-For
#     are nginx's $remote_addr), so the rate limiter cannot be bypassed or shared by header tricks
#   - real_ip (opt-in): only a listed balancer is trusted; the right-most untrusted X-Forwarded-For entry is the client
#   - client_max_body_size 1m, server_tokens off, security headers
#   - internal gateway :8081 (SR-C21): only GET /auth/users/exists/{id}, MYDASHBOARD_INTERNAL_GATEWAY set only there
#   - SPA server of the frontend image (F7a, SR-C51): sw.js and manifest no-cache, worker-src/manifest-src 'self'
#   - live updates hub location (L2): query allow-list, header and cookie allow-list, no publish, no /subscriptions
# Needs: docker, curl, openssl. Creates (and removes on exit) only resources named w6b-nginx-test-<pid>.
# Does not touch any other container, network or volume. Usage: docker/nginx/test-prod-conf.sh
set -euo pipefail

cd "$(dirname "$0")/../.."
NGINX_IMAGE="${NGINX_IMAGE:-nginx:1.27-alpine}"
PHP_IMAGE="${PHP_IMAGE:-php:8.3-fpm-alpine}"
NAME="w6b-nginx-test-$$"
TMP="$(mktemp -d)"
# Git Bash on Windows: stop MSYS from rewriting container paths and pass native host paths to docker/openssl.
export MSYS_NO_PATHCONV=1
hp() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf "%s" "$1"; fi; }
TMPH="$(hp "$TMP")"
PWDH="$(hp "$PWD")"
fail=0

cleanup() {
  docker rm -f "$NAME-nginx" "$NAME-php" "$NAME-client" "$NAME-spa" "$NAME-hub" >/dev/null 2>&1 || true
  docker network rm "$NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
[ -n "${KEEP:-}" ] || trap cleanup EXIT

ok()   { echo "ok   - $1"; }
bad()  { echo "FAIL - $1"; fail=1; }
check() { # description, expected, actual
  if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected '$2', got '$3')"; fi
}

# nginx -t for the dev config (no TLS needed)
docker run --rm -v "$PWDH/docker/nginx/default.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$PWDH/docker/nginx/snippets:/etc/nginx/snippets:ro" "$NGINX_IMAGE" nginx -t >/dev/null 2>&1 \
  && ok "nginx -t (default.conf)" || bad "nginx -t (default.conf)"

# Throw-away TLS certificate and stub PHP front controller
mkdir -p "$TMP/tls" "$TMP/php"
cat > "$TMP/openssl.cnf" <<CNF
[req]
distinguished_name = dn
prompt = no
[dn]
CN = localhost
CNF
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -config "$TMPH/openssl.cnf" \
  -keyout "$TMPH/tls/privkey.pem" -out "$TMPH/tls/fullchain.pem" >/dev/null 2>&1
chmod 0644 "$TMP/tls/"*.pem
cat > "$TMP/php/index.php" <<'PHP'
<?php
header('Content-Type: application/json');
echo json_encode([
    'uri' => $_SERVER['REQUEST_URI'] ?? null,
    'remote_addr' => $_SERVER['REMOTE_ADDR'] ?? null,
    'xff' => $_SERVER['HTTP_X_FORWARDED_FOR'] ?? null,
    'real_ip' => $_SERVER['HTTP_X_REAL_IP'] ?? null,
    'forwarded' => $_SERVER['HTTP_FORWARDED'] ?? null,
    'xfh' => $_SERVER['HTTP_X_FORWARDED_HOST'] ?? null,
    'internal' => $_SERVER['MYDASHBOARD_INTERNAL_GATEWAY'] ?? null,
    'cookie' => $_SERVER['HTTP_COOKIE'] ?? null,
]);
PHP

docker network create "$NAME" >/dev/null
CLIENT_IMAGE="${CLIENT_IMAGE:-curlimages/curl:8.10.1}"

docker run -d --name "$NAME-client" --network "$NAME" --entrypoint sleep "$CLIENT_IMAGE" 3600 >/dev/null
CLIENT_IP="$(docker inspect "$NAME-client" --format "{{(index .NetworkSettings.Networks \"$NAME\").IPAddress}}")"

docker run -d --name "$NAME-php" --network "$NAME" \
  --network-alias auth-php --network-alias dashboard-php --network-alias events-php \
  --network-alias notification-php --network-alias translation-php \
  -v "$TMPH/php/index.php:/app/public/index.php:ro" "$PHP_IMAGE" >/dev/null

start_nginx() { # $1 = real-ip conf file, $2 = ready allow file (default: empty = loopback only), $3 = snippets dir
  docker rm -f "$NAME-nginx" >/dev/null 2>&1 || true
  docker run -d --name "$NAME-nginx" --network "$NAME" \
    -v "$PWDH/docker/nginx/prod.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$(hp "${3:-$PWD/docker/nginx/snippets}"):/etc/nginx/snippets:ro" \
    -v "$(hp "$1"):/etc/nginx/real-ip/real-ip.conf:ro" \
    -v "$(hp "${2:-$TMP/ready-allow.none.conf}"):/etc/nginx/ready-allow/allow.conf:ro" \
    -v "$TMPH/tls:/etc/nginx/tls:ro" "$NGINX_IMAGE" >/dev/null
  for _ in $(seq 1 30); do
    docker exec "$NAME-client" curl -ksf "https://$NAME-nginx/nginx-health" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  docker logs "$NAME-nginx" 2>&1 | tail -20 >&2
  echo "nginx did not start" >&2; exit 1
}
# The client is a container on the test network: its address (private, like a balancer or an internal caller)
# is what nginx sees as $remote_addr.
req() { docker exec -i "$NAME-client" curl -ks "$@"; }
field() { sed -n "s/.*\"$1\":\\(null\\|\"[^\"]*\"\\).*/\\1/p" | tr -d '"'; }
URL() { echo "https://$NAME-nginx$1"; }

# ── Phase 1: default (real_ip off) ───────────────────────────
: > "$TMP/real-ip.off.conf"
: > "$TMP/ready-allow.none.conf"
start_nginx "$TMP/real-ip.off.conf"
docker exec "$NAME-nginx" nginx -t >/dev/null 2>&1 && ok "nginx -t (prod.conf, real_ip off)" || bad "nginx -t (prod.conf)"

body="$(req -H 'X-Forwarded-For: 203.0.113.7' -H 'X-Real-IP: 203.0.113.8' -H 'Forwarded: for=203.0.113.9' \
  -H 'X-Forwarded-Host: evil.example' "$(URL /auth/health)")"
remote="$(echo "$body" | field remote_addr)"
[ -n "$remote" ] && [ "$remote" != "203.0.113.7" ] && ok "REMOTE_ADDR is not taken from X-Forwarded-For ($remote)" || bad "REMOTE_ADDR spoofed or empty ($remote)"
check "PHP X-Forwarded-For = nginx \$remote_addr, not the client header" "$remote" "$(echo "$body" | field xff)"
check "PHP X-Real-IP = nginx \$remote_addr" "$remote" "$(echo "$body" | field real_ip)"
check "PHP Forwarded header removed (absent)" "null" "$(echo "$body" | field forwarded)"
check "PHP X-Forwarded-Host removed (absent)" "null" "$(echo "$body" | field xfh)"

b1="$(req -H 'X-Forwarded-For: 198.51.100.1' "$(URL /dashboard/health)" | field xff)"
b2="$(req -H 'X-Forwarded-For: 198.51.100.2' "$(URL /dashboard/health)" | field xff)"
check "different spoofed X-Forwarded-For values collapse to one key (no bucket evasion)" "$b1" "$b2"

for svc in auth dashboard events notification translation; do
  check "/$svc/ready is 403 from a PRIVATE peer by default (LB without real_ip / Docker NAT must not open it)" "403" "$(req -o /dev/null -w '%{http_code}' "$(URL /$svc/ready)")"
done
check "/auth/ready stays 403 with a spoofed private X-Forwarded-For" "403" "$(req -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 127.0.0.1' -H 'X-Real-IP: 10.0.0.1' "$(URL /auth/ready)")"
# Loopback (a throw-away client sharing nginx's network namespace) is the only default exception.
for svc in auth dashboard events notification translation; do
  check "/$svc/ready is 200 from loopback" "200" "$(docker run --rm --network "container:$NAME-nginx" "$CLIENT_IMAGE" -ks -o /dev/null -w '%{http_code}' "https://127.0.0.1/$svc/ready")"
done
check "/auth/ready/ (not exact) is routed as a normal API path" "200" "$(req -o /dev/null -w '%{http_code}' "$(URL /auth/ready/x)")"
check "/notification/internal stays closed" "404" "$(req -o /dev/null -w '%{http_code}' "$(URL /notification/internal/x)")"
# SR-C21: internal gateway :8081 (never published): one GET route, marked by a FastCGI param only it sets.
IGW="http://$NAME-nginx:8081"
check "internal gateway: share target check reaches auth" "/auth/users/exists/user-b" "$(req "$IGW/auth/users/exists/user-b" | field uri | tr -d '\\')"
check "internal gateway: sets MYDASHBOARD_INTERNAL_GATEWAY=1" "1" "$(req "$IGW/auth/users/exists/user-b" | field internal)"
check "internal gateway: any other path is 404" "404" "$(req -o /dev/null -w '%{http_code}' "$IGW/auth/me")"
check "internal gateway: no path traversal to other routes" "404" "$(req -o /dev/null -w '%{http_code}' --path-as-is "$IGW/auth/users/exists/../../me")"
check "internal gateway: POST is refused" "403" "$(req -o /dev/null -w '%{http_code}' -X POST "$IGW/auth/users/exists/user-b")"
check "internal gateway: trailing newline in the id is refused (W10-04)" "404" "$(req -o /dev/null -w '%{http_code}' "$IGW/auth/users/exists/user-b%0a")"
check "public :443 never sets MYDASHBOARD_INTERNAL_GATEWAY" "null" "$(req -H 'MYDASHBOARD_INTERNAL_GATEWAY: 1' "$(URL /auth/users/exists/user-b)" | field internal)"
check "public :443 ignores a Mydashboard-Internal-Gateway header (W10-04)" "null" "$(req -H 'Mydashboard-Internal-Gateway: 1' "$(URL /auth/users/exists/user-b)" | field internal)"

# L2 (D-L13, L2-06, L2-13): PHP never sees the hub cookie; the other cookies are kept.
check "PHP: hub cookie removed, the others kept" "jwt_token=APP; other=1" "$(req -H 'Cookie: jwt_token=APP; __Host-mercure_access_token=HUBTOK; other=1' "$(URL /auth/health)" | field cookie)"
check "PHP: hub cookie as the first cookie removed" "; jwt_token=APP" "$(req -H 'Cookie: __Host-mercure_access_token=HUBTOK; jwt_token=APP' "$(URL /dashboard/health)" | field cookie)"
check "PHP: a second copy of the hub cookie removed too (L2-13)" "jwt_token=APP; other=1" "$(req -H 'Cookie: __Host-mercure_access_token=T1; jwt_token=APP; __Host-mercure_access_token=T2; other=1' "$(URL /auth/health)" | field cookie | sed 's/^; //')"
check "PHP: three copies = an empty Cookie header (fail closed)" "" "$(req -H 'Cookie: __Host-mercure_access_token=T1; a=1; __Host-mercure_access_token=T2; __Host-mercure_access_token=T3' "$(URL /auth/health)" | field cookie)"
check "PHP: a cookie that only ends with the hub name is kept" "x__Host-mercure_access_token=K" "$(req -H 'Cookie: x__Host-mercure_access_token=K' "$(URL /auth/health)" | field cookie)"

# G1 (GEO-31): the geocoding query (search text, coordinates) never reaches the access log; PHP still gets it.
req -o /dev/null "$(URL '/events/geocode/search?q=G1SENTINEL&lang=pl')"
req -o /dev/null "$(URL '/events/geocode/reverse?lat=50.12345&lon=19.98765')"
# G1-S07: non-canonical spellings of the same path.
req -o /dev/null "$(URL '/events/geocode/search/?q=G1SENTINEL')"
req -o /dev/null "$(URL '/events//geocode/search?q=G1SENTINEL')"
req -o /dev/null "$(URL '//events/geocode/search?q=G1SENTINEL')"
# L2-01: percent-encoded letters of the path (nginx decodes them before choosing the location).
check "encoded geocoding path still reaches the geocoder" "/events/g%65ocode/search?q=G1SENTINEL" "$(req "$(URL '/events/g%65ocode/search?q=G1SENTINEL')" | field uri | tr -d '\\')"
req -o /dev/null "$(URL '/events/geocod%65/reverse?lat=50.12345&lon=19.98765')"
req -o /dev/null "$(URL '/%65vents/geocode/search?q=G1SENTINEL')"
req -o /dev/null "$(URL '/events/%67eocode/../geocode/search?q=G1SENTINEL')"
sleep 0.5
geolog="$(docker logs "$NAME-nginx" 2>&1)"
echo "$geolog" | grep -qE 'G1SENTINEL|50\.12345|19\.98765' && bad "access log contains the geocoding query" || ok "access log has no geocoding query (GEO-31)"
echo "$geolog" | grep -qF '/events/geocode/search?[redacted]' && ok "access log keeps the geocoding path with the query [redacted]" || bad "geocoding request missing from the access log"
check "geocoding request reaches PHP with its query" "/events/geocode/search?q=G1SENTINEL" "$(req "$(URL '/events/geocode/search?q=G1SENTINEL')" | field uri | tr -d '\\')"

# G1-S06: on an upstream failure nginx writes `request: "GET /...?q=..."` into error_log. Not for geocoding.
# Control: the same failure on another /events path does show its sentinel (the check can see error_log at all).
docker stop -t 1 "$NAME-php" >/dev/null
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
c1="$(req -o /dev/null -w '%{http_code}' "$(URL '/events/geocode/search?q=G1ERRSENTINEL')")"
c2="$(req -o /dev/null -w '%{http_code}' "$(URL '/events/notes?q=G1CTLSENTINEL')")"
sleep 0.5
errlog="$(docker logs --since "$since" "$NAME-nginx" 2>&1 >/dev/null)"
docker start "$NAME-php" >/dev/null
case "$c1$c2" in 5*5*) ok "upstream down: geocoding and control request fail with 5xx ($c1, $c2)";; *) bad "upstream down not simulated ($c1, $c2)";; esac
echo "$errlog" | grep -q 'G1CTLSENTINEL' && ok "control: error_log records the failing request line" || bad "control sentinel missing from error_log (check is blind)"
echo "$errlog" | grep -q 'G1ERRSENTINEL' && bad "error_log contains the geocoding query (G1-S06)" || ok "error_log has no geocoding query on an upstream failure (G1-S06)"
for _ in $(seq 1 30); do [ "$(req -o /dev/null -w '%{http_code}' "$(URL /auth/health)")" = 200 ] && break; sleep 0.5; done

# body limit: 2 MiB -> 413, small -> passes
check "2 MiB body rejected (client_max_body_size 1m)" "413" "$(head -c 2097152 /dev/zero | tr "\\0" a | req -o /dev/null -w '%{http_code}' -X POST --data-binary "@-" -H 'Content-Type: application/json' "$(URL /auth/login)")"
check "small body accepted" "200" "$(req -o /dev/null -w '%{http_code}' -X POST -d '{}' -H 'Content-Type: application/json' "$(URL /auth/login)")"

hdrs="$(req -D - -o /dev/null "$(URL /auth/health)" | tr -d '\r')"
echo "$hdrs" | grep -qi '^server: nginx$' && ok "Server header without version" || bad "Server header exposes a version: $(echo "$hdrs" | grep -i '^server:')"
for h in strict-transport-security x-content-type-options x-frame-options content-security-policy referrer-policy x-request-id; do
  echo "$hdrs" | grep -qi "^$h:" && ok "header $h present" || bad "header $h missing"
done
echo "$hdrs" | grep -i '^content-security-policy:' | grep -qE "unsafe-(inline|eval)" && bad "API CSP contains unsafe-*" || ok "API CSP has no unsafe-inline/unsafe-eval"

# ── Phase 2: real_ip enabled for the balancer only ───────────
# The test client container plays the load balancer, so only its address is trusted.
cat > "$TMP/real-ip.on.conf" <<CONF
set_real_ip_from $CLIENT_IP/32;
real_ip_header X-Forwarded-For;
real_ip_recursive on;
CONF
printf "allow 10.1.2.0/24;\n" > "$TMP/ready-allow.on.conf"
start_nginx "$TMP/real-ip.on.conf" "$TMP/ready-allow.on.conf"
ok "nginx -t (prod.conf, real_ip on) = container started"

body="$(req -H 'X-Forwarded-For: 203.0.113.50' "$(URL /auth/health)")"
check "real_ip: REMOTE_ADDR is the client from X-Forwarded-For" "203.0.113.50" "$(echo "$body" | field remote_addr)"
check "real_ip: PHP X-Forwarded-For is that single address" "203.0.113.50" "$(echo "$body" | field xff)"
body="$(req -H 'X-Forwarded-For: 6.6.6.6, 203.0.113.51' "$(URL /auth/health)")"
check "real_ip: spoofed left entry ignored, balancer-appended entry wins" "203.0.113.51" "$(echo "$body" | field remote_addr)"
check "real_ip: ready is 403 for a public client behind the balancer" "403" "$(req -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 203.0.113.52' "$(URL /auth/ready)")"
check "real_ip: ready is 200 for an address listed in the allow file" "200" "$(req -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 10.1.2.3' "$(URL /auth/ready)")"
check "real_ip: ready is 403 for a private address NOT in the allow file" "403" "$(req -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 10.9.9.9' "$(URL /auth/ready)")"
# Limiter key: with real_ip ON every client behind the balancer gets its OWN address (no shared bucket).
k1="$(req -H 'X-Forwarded-For: 203.0.113.70' "$(URL /auth/health)" | field remote_addr)"
k2="$(req -H 'X-Forwarded-For: 203.0.113.71' "$(URL /auth/health)" | field remote_addr)"
[ -n "$k1" ] && [ "$k1" != "$k2" ] && ok "real_ip: two clients behind the balancer get different limiter keys ($k1, $k2)" || bad "real_ip: clients share one limiter key ($k1, $k2)"
check "real_ip: ready is 403 for every service from a public client" "403" "$(req -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 203.0.113.53' "$(URL /translation/ready)")"

# ── Phase 3: real_ip enabled but the peer is NOT a trusted balancer ──
cat > "$TMP/real-ip.other.conf" <<'CONF'
set_real_ip_from 192.0.2.1;
real_ip_header X-Forwarded-For;
real_ip_recursive on;
CONF
start_nginx "$TMP/real-ip.other.conf"
body="$(req -H 'X-Forwarded-For: 203.0.113.60' "$(URL /auth/health)")"
remote="$(echo "$body" | field remote_addr)"
[ "$remote" != "203.0.113.60" ] && ok "untrusted peer cannot set the client address ($remote)" || bad "untrusted peer spoofed the client address"

# ── Phase 3b: live updates hub location (L2, L1P-01, SR-L25/L27, D-L13) ──
# An echo "hub" (PHP built-in server, network alias mercure) answers with what the real hub would receive.
cat > "$TMP/php/hub.php" <<'PHP'
<?php
header('Content-Type: application/json');
$h = function_exists('getallheaders') ? array_change_key_case(getallheaders(), CASE_LOWER) : [];
ksort($h);
if (str_contains($_SERVER['QUERY_STRING'] ?? '', 'slow')) {
    sleep(4); // a long-lived stream for the live_total test
}
echo json_encode(['uri' => $_SERVER['REQUEST_URI'] ?? '', 'query' => $_SERVER['QUERY_STRING'] ?? '', 'method' => $_SERVER['REQUEST_METHOD'], 'headers' => $h]);
PHP
# Also answers as the SPA upstream (frontend:8080), to see what the SPA server would receive.
docker run -d --name "$NAME-hub" --network "$NAME" --network-alias mercure --network-alias frontend \
  -v "$TMPH/php/hub.php:/hub.php:ro" "$PHP_IMAGE" php -S 0.0.0.0:8080 /hub.php >/dev/null
start_nginx "$TMP/real-ip.off.conf"
for _ in $(seq 1 30); do req -sf "$(URL '/.well-known/mercure?match=%2Fu%2Fa')" >/dev/null 2>&1 && break; sleep 0.5; done
HUB() { URL "/.well-known/mercure$1"; }
code() { req -o /dev/null -w '%{http_code}' "$@"; }
check "hub: exact match topics pass" "200" "$(code "$(HUB '?match=%2Fi%2Fa-1%2Fu%2Fb_2&match=%2Fi%2Fa%2Fperm%2Fusers.view')")"
for q in 'topic=%2Fu%2Fa' 'match=%2Fu%2Fa&authorization=x' 'match=%2Fu%2Fa&foo=1' 'match=%2Fi%2F%7Bid%7D' 'match=%2Fu%2F%252F' 'match=%2Fu%2Fa%00' 'match=*' '' \
  'm%61tch_urlpattern=%2Fu%2Fa' 'match%5Furlpattern=%2Fu%2Fa' 'match=%2Fu%2Fa&%61uthorization=x' '%6Datch=%2Fu%2Fa' 'MATCH=%2Fu%2Fa' \
  'match=%2Fu%2Fa&last_event_id=e1' 'last_event_id=e1' 'match=%2Fu%2Fa&lastEventID=e1' 'match=%2Fu%2Fa&' 'match=%2Fu%2Fa%26authorization%3Dx' \
  "$(for i in $(seq 1 17); do printf 'match=u%s&' "$i"; done | sed 's/&$//')"; do
  check "hub: query '${q:0:40}' is 400" "400" "$(code "$(HUB "?$q")")"
done
check "hub: POST (publish) from outside is 403" "403" "$(code -X POST -d 'topic=/u/a&data=1' "$(HUB '')")"
check "hub: /subscriptions API is 404" "404" "$(code "$(HUB '/subscriptions?match=%2Fu%2Fa')")"
body="$(req -H 'Cookie: jwt_token=APP; __Host-mercure_access_token=HUBTOK; refresh_token=R; other=1' \
  -H 'Authorization: Bearer B' -H 'X-Instance-Id: i' -H 'X-Client-Type: desktop' -H 'X-Forwarded-For: 6.6.6.6' \
  -H 'Last-Event-ID: e1' "$(HUB '?match=%2Fu%2Fa')")"
hh() { echo "$body" | sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p"; }
check "hub: only the hub cookie reaches the hub (D-L13)" "__Host-mercure_access_token=HUBTOK" "$(hh cookie)"
check "hub: Authorization passes" "Bearer B" "$(hh authorization)"
check "hub: Last-Event-ID not forwarded (D-L4, L2-09)" "" "$(hh last-event-id)"
check "hub: X-Instance-Id not forwarded" "" "$(hh x-instance-id)"
check "hub: X-Client-Type not forwarded" "" "$(hh x-client-type)"
xff="$(hh x-forwarded-for)"; [ -n "$xff" ] && [ "$xff" != "6.6.6.6" ] && ok "hub: X-Forwarded-For is nginx \$remote_addr ($xff)" || bad "hub: forged X-Forwarded-For reached the hub ($xff)"
body="$(req -H 'Cookie: mercure_access_token=DEVNAME; jwt_token=APP' "$(HUB '?match=%2Fu%2Fa')")"
check "hub: the dev cookie name is not forwarded in prod" "" "$(hh cookie)"
grep -v '^\s*#' docker/nginx/prod.conf | grep -E '(^|[^-])mercure_access_token' | grep -qv '__Host-mercure_access_token' \
  && bad "prod.conf mentions the dev cookie name" || ok "prod.conf has no dev cookie name"
sed 's/#.*//' docker/mercure/Caddyfile | grep -qE 'http://|localhost:3000' \
  && bad "prod hub Caddyfile carries the dev CORS origin" || ok "prod hub Caddyfile has no dev CORS origin (localhost:3000)"
grep -v '^\s*#' docker/nginx/snippets/mercure-location.conf | grep -qiE 'proxy_buffering on|naive|nolimit|/echo/' \
  && bad "hub snippet contains a PoC variant" || ok "hub snippet has no PoC variant (buffering off, limits on)"

# L2-12: the hub always gets the canonical path, whatever the client's spelling.
body="$(req "$(URL '/.well-known/%6Dercure?match=%2Fu%2Fa')")"
check "hub: encoded path reaches the hub as the canonical path (L2-12)" "/.well-known/mercure?match=%2Fu%2Fa" "$(hh uri | tr -d '\\')"
body="$(req --path-as-is "$(URL '/.well-known/x/../mercure?match=%2Fu%2Fa')")"
check "hub: dot segments reach the hub as the canonical path (L2-12)" "/.well-known/mercure?match=%2Fu%2Fa" "$(hh uri | tr -d '\\')"

# L2-01 / SR-L26: the hub query (topics, a token put in the URL by a broken client) never reaches the access log,
# whatever the spelling of the path. PHP-side controls: the same sentinel in an ordinary API query IS logged.
req -o /dev/null "$(URL '/.well-known/mercure?match=%2Fu%2FHUBLOGSENTINEL1')"
req -o /dev/null "$(URL '/.well-known/%6Dercure?match=%2Fu%2FHUBLOGSENTINEL2')"
req -o /dev/null "$(URL '/.well-known/%6Dercure?authorization=HUBLOGSENTINEL3')"
req -o /dev/null "$(URL '/.well-known/m%65rcure/subscriptions?match=HUBLOGSENTINEL4')"
req -o /dev/null "$(URL '/.WELL-KNOWN/MERCURE?match=HUBLOGSENTINEL5')"
req -o /dev/null --path-as-is "$(URL '/.well-known/x/../mercure?match=%2Fu%2FHUBLOGSENTINEL6')"
req -o /dev/null "$(URL '/auth/health?probe=HUBLOGCONTROL')"
sleep 0.5
hublog="$(docker logs "$NAME-nginx" 2>/dev/null)"
echo "$hublog" | grep -q 'HUBLOGCONTROL' && ok "control: an ordinary query is in the access log (check is not blind)" || bad "control query missing from the access log"
echo "$hublog" | grep -qE 'HUBLOGSENTINEL[0-9]' && bad "access log contains a hub query: $(echo "$hublog" | grep -oE '"uri":"[^"]*HUBLOGSENTINEL[0-9][^"]*"' | head -3 | tr '\n' ' ')" || ok "access log has no hub query, also for encoded paths (L2-01)"
echo "$hublog" | grep -qF '"uri":"/.well-known/mercure?[redacted]"' && ok "access log keeps the hub path with the query [redacted]" || bad "hub request missing from the access log"

# D-L13 / L2-06: the SPA upstream never gets the hub cookie (the echo container also answers as frontend:8080).
body="$(req -H 'Cookie: __Host-mercure_access_token=HUBTOK; theme=dark; __Host-mercure_access_token=HUBTOK2' "$(URL '/todos/1')")"
check "SPA: the hub cookie (both copies) is not forwarded to the SPA server" "; theme=dark" "$(hh cookie)"

# L1P-02 / L2-06: the gateway-wide budget of streams (live_total) answers 429 when full. A copy of the snippet with a
# budget of 1, one long-lived stream (the echo hub sleeps on `slow`), then a second stream from the same client.
cp -r docker/nginx/snippets "$TMP/snippets-live-total"
sed -i 's/^limit_conn live_total [0-9]*;/limit_conn live_total 1;/' "$TMP/snippets-live-total/mercure-location.conf"
grep -q '^limit_conn live_total 1;' "$TMP/snippets-live-total/mercure-location.conf" && ok "live_total test copy has a budget of 1" || bad "live_total line not found in mercure-location.conf"
start_nginx "$TMP/real-ip.off.conf" "" "$TMP/snippets-live-total"
docker exec -d "$NAME-client" curl -ks -m 8 -o /dev/null "$(HUB '?match=slow')"
sleep 1
check "hub: a stream beyond the gateway budget (live_total) is 429" "429" "$(code "$(HUB '?match=%2Fu%2Fa')")"
sleep 4
check "hub: after the long stream ended the budget is free again" "200" "$(code "$(HUB '?match=%2Fu%2Fa')")"
docker rm -f "$NAME-hub" >/dev/null 2>&1 || true

# ── Phase 4: SPA server of the frontend image (frontend/docker/nginx.conf), PWA headers (F7a, SR-C51/C32) ──
# The real config and a CSP snippet generated by the real frontend/docker/csp-hash.mjs, over a fake dist.
SPA_IMAGE="${SPA_IMAGE:-nginxinc/nginx-unprivileged:1.27-alpine}"
NODE_IMAGE="${NODE_IMAGE:-node:22-alpine}"
mkdir -p "$TMP/dist/assets" "$TMP/spa"
printf '<!doctype html><html><head><script>document.documentElement.dataset.t="1"</script><link rel="manifest" href="/manifest.webmanifest"></head><body></body></html>' > "$TMP/dist/index.html"
printf 'self.addEventListener("install",()=>{});\n' > "$TMP/dist/sw.js"
printf '{"name":"MyDashboard","start_url":"/","scope":"/"}' > "$TMP/dist/manifest.webmanifest"
printf 'console.log(1);\n' > "$TMP/dist/assets/index-abc123.js"
chmod -R a+rX "$TMP/dist"
docker run --rm -v "$PWDH/frontend/docker/csp-hash.mjs:/w/csp-hash.mjs:ro" -v "$TMPH/dist:/w/dist:ro" \
  "$NODE_IMAGE" node /w/csp-hash.mjs /w/dist/index.html > "$TMP/spa/csp.conf"
chmod 0644 "$TMP/spa/csp.conf"
docker run -d --name "$NAME-spa" --network "$NAME" \
  -v "$PWDH/frontend/docker/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$TMPH/spa/csp.conf:/etc/nginx/snippets/csp.conf:ro" \
  -v "$TMPH/dist:/usr/share/nginx/html:ro" "$SPA_IMAGE" >/dev/null
for _ in $(seq 1 30); do
  req -sf "http://$NAME-spa:8080/healthz" >/dev/null 2>&1 && break
  sleep 0.5
done
docker exec "$NAME-spa" nginx -t >/dev/null 2>&1 && ok "nginx -t (frontend/docker/nginx.conf)" || bad "nginx -t (frontend/docker/nginx.conf)"
SPA="http://$NAME-spa:8080"
hdr() { req -D - -o /dev/null "$SPA$1" | tr -d '\r' | sed -n "s/^$2: //Ip" | head -1; }

check "/sw.js is 200" "200" "$(req -o /dev/null -w '%{http_code}' "$SPA/sw.js")"
check "/sw.js Cache-Control: no-cache" "no-cache" "$(hdr /sw.js cache-control)"
check "/sw.js is served as JavaScript" "text/javascript" "$(hdr /sw.js content-type)"
check "/sw.js has no Service-Worker-Allowed (root scope is enough)" "" "$(hdr /sw.js service-worker-allowed)"
check "/manifest.webmanifest Cache-Control: no-cache" "no-cache" "$(hdr /manifest.webmanifest cache-control)"
check "/manifest.webmanifest content type" "application/manifest+json" "$(hdr /manifest.webmanifest content-type)"
check "hashed assets stay immutable" "public, max-age=31536000, immutable" "$(hdr /assets/index-abc123.js cache-control)"
check "index.html: no-cache" "no-cache" "$(hdr / cache-control)"
check "client route falls back to index.html" "200" "$(req -o /dev/null -w '%{http_code}' "$SPA/todos/123")"
# A missing worker must never be answered with the HTML shell (it would be parsed as a script).
mv "$TMP/dist/sw.js" "$TMP/dist/sw.js.off"
check "missing /sw.js is 404, not index.html" "404" "$(req -o /dev/null -w '%{http_code}' "$SPA/sw.js")"
mv "$TMP/dist/sw.js.off" "$TMP/dist/sw.js"
csp="$(hdr / content-security-policy)"
for d in "worker-src 'self'" "manifest-src 'self'" "default-src 'self'" "object-src 'none'" "frame-ancestors 'none'" "base-uri 'self'"; do
  case "$csp" in *"$d"*) ok "SPA CSP contains $d";; *) bad "SPA CSP lacks $d";; esac
done
echo "$csp" | grep -oE "script-src [^;]*" | grep -qE "unsafe-(inline|eval)|\*|data:|blob:" \
  && bad "SPA script-src is loosened" || ok "SPA script-src has no unsafe-*, wildcard, data: or blob:"
echo "$csp" | grep -oE "worker-src [^;]*" | grep -qE "blob:|data:|\*" && bad "worker-src allows blob:/data:/*" || ok "worker-src is 'self' only"
check "/sw.js carries the same CSP" "$csp" "$(hdr /sw.js content-security-policy)"
docker rm -f "$NAME-spa" >/dev/null 2>&1 || true

if [ "$fail" -ne 0 ]; then echo "RESULT: FAILED"; exit 1; fi
echo "RESULT: all checks passed"
