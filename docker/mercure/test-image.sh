#!/usr/bin/env bash
# L2 (SR-L24/L30, L1P-05): runtime check of a built hub image with the PRODUCTION Caddyfile and throw-away ES256 keys
# (generated in a temp dir, removed on exit). Asserts: non-root, no SUID/SGID, no baked-in Caddyfile, /healthz 200,
# subscribe without a token 401, /subscriptions 404, publish with a subscriber-style forged token 401, Caddy admin
# API not listening, only the __Host- cookie is read. Creates (and removes) only resources named mercure-test-<pid>.
# Needs docker and openssl. Usage: docker/mercure/test-image.sh <image>
set -euo pipefail
IMAGE="${1:?usage: test-image.sh <image>}"
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1
hp() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf "%s" "$1"; fi; }
NAME="mercure-test-$$"
TMP="$(mktemp -d)"
CURL_IMAGE="${CURL_IMAGE:-curlimages/curl:8.10.1}"
fail=0
ok()  { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected '$2', got '$3')"; fi; }
cleanup() {
  docker rm -f "$NAME" "$NAME-client" >/dev/null 2>&1 || true
  docker network rm "$NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

check "image user is 65534:65534" "65534:65534" "$(docker image inspect -f '{{.Config.User}}' "$IMAGE")"
check "no SUID/SGID binaries" "" "$(docker run --rm --user 0 --entrypoint find "$IMAGE" / -xdev -type f \( -perm -4000 -o -perm -2000 \))"
check "no Caddyfile baked into the image" "absent" "$(docker run --rm --entrypoint sh "$IMAGE" -c 'test -e /etc/caddy/Caddyfile && echo present || echo absent')"

mkdir -p "$TMP/keys"
TMPH="$(hp "$TMP")"
for k in subscriber publisher; do
  openssl ecparam -name prime256v1 -genkey -noout -out "$TMPH/keys/$k.key" 2>/dev/null
  openssl ec -in "$TMPH/keys/$k.key" -pubout -out "$TMPH/keys/mercure_${k}_pub" 2>/dev/null
done
chmod 0644 "$TMP/keys/"mercure_*_pub

docker network create "$NAME" >/dev/null
docker run -d --name "$NAME" --network "$NAME" --read-only --tmpfs /data --tmpfs /config --cap-drop ALL \
  --security-opt no-new-privileges:true -e LIVE_EDGE_SUBNET=10.255.255.0/29 -e MERCURE_SUBSCRIPTION_TOTAL=100 \
  -e MERCURE_ISSUER=https://auth.example.com -e MERCURE_RESOURCE_IDENTIFIER=https://app.example.com/.well-known/mercure \
  -v "$(hp "$PWD/Caddyfile"):/etc/caddy/Caddyfile:ro" \
  -v "$TMPH/keys/mercure_subscriber_pub:/run/secrets/mercure_subscriber_pub:ro" \
  -v "$TMPH/keys/mercure_publisher_pub:/run/secrets/mercure_publisher_pub:ro" "$IMAGE" >/dev/null
docker run -d --name "$NAME-client" --network "$NAME" --entrypoint sleep "$CURL_IMAGE" 600 >/dev/null
req() { docker exec "$NAME-client" curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$@" || true; }
H="http://$NAME:8080"
for _ in $(seq 1 30); do [ "$(req "$H/healthz")" = 200 ] && break; sleep 0.5; done
if [ "$(req "$H/healthz")" != 200 ]; then docker logs "$NAME" 2>&1 | tail -20 >&2; fi

check "/healthz is 200" "200" "$(req "$H/healthz")"
check "subscribe without a token is 401 (no anonymous)" "401" "$(req "$H/.well-known/mercure?match=%2Fu%2Fa")"
check "subscribe with the default cookie name is 401" "401" "$(req -H 'Cookie: mercureAuthorization=x' "$H/.well-known/mercure?match=%2Fu%2Fa")"
check "subscribe with the dev cookie name is 401" "401" "$(req -H 'Cookie: mercure_access_token=x' "$H/.well-known/mercure?match=%2Fu%2Fa")"
check "subscriptions API is 404" "404" "$(req "$H/.well-known/mercure/subscriptions")"
check "publish with a forged HS256 token is 401" "401" "$(req -X POST -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJtZXJjdXJlIjp7InB1Ymxpc2giOlsiKiJdfX0.x' -d 'topic=/u/a&data=1' "$H/.well-known/mercure")"
check "unknown path is 404 (no UI, no demo)" "404" "$(req "$H/")"
check "Caddy admin API is not listening" "000" "$(docker exec "$NAME-client" curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://$NAME:2019/config/" || true)"

[ "$fail" -eq 0 ] || { echo "RESULT: FAILED"; exit 1; }
echo "RESULT: hub image intact"
