#!/usr/bin/env bash
# G1 (GEO-P01..P03, P06, P24, P28; review G1-S04/S05) against the RUNNING dev stack with the `geo` profile up.
# Read-only checks:
#   - `geo` (photon + photon-gateway) and `geo_client` (events-php + photon-gateway) are internal, nothing else;
#   - Photon is reachable from events-php only (through the gateway); nginx, frontend and the other PHP services fail;
#   - Photon cannot open events-php:9000 (FastCGI) or anything in `mydashboard` (G1-S04);
#   - the embedded OpenSearch (9200/9201/9300) listens on loopback only (G1-S05, Trivy exception conditions);
#   - no egress, port 2322 not published on the host;
#   - container hardening (read-only root, UID 10001 / 101, cap_drop ALL, limits, no SUID);
#   - no CORS header, no /nominatim-update, max 5 results;
#   - a SENTINEL query shows up neither in the Photon logs nor in the gateway logs.
# Usage: docker/photon/test-isolation.sh   (Git Bash on Windows works)
set -uo pipefail
export MSYS_NO_PATHCONV=1
P=mydashboard-photon
G=mydashboard-photon-gateway
E=mydashboard-events-php
fail=0
ok()  { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
networks() { docker inspect "$1" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | tr ' ' '\n' | grep . | sort | tr '\n' ' '; }
members()  { docker network inspect "$1" --format '{{range .Containers}}{{.Name}} {{end}}' | tr ' ' '\n' | grep . | sort | tr '\n' ' '; }

[ "$(networks "$P")" = "my-dashboard-app_geo " ] && ok "photon is only in the geo network" || bad "photon networks: $(networks "$P")"
[ "$(networks "$G")" = "my-dashboard-app_geo my-dashboard-app_geo_client " ] && ok "gateway is in geo + geo_client only" || bad "gateway networks: $(networks "$G")"
case "$(networks "$E")" in *my-dashboard-app_geo\ *) bad "events-php is in the geo network";; *) ok "events-php is not in the geo network";; esac
for n in my-dashboard-app_geo my-dashboard-app_geo_client; do
  [ "$(docker network inspect "$n" --format '{{.Internal}}')" = "true" ] && ok "$n is internal" || bad "$n is not internal"
done
[ "$(members my-dashboard-app_geo)" = "$P $G " ] && ok "geo members: $(members my-dashboard-app_geo)" || bad "geo members: $(members my-dashboard-app_geo)"
[ "$(members my-dashboard-app_geo_client)" = "$E $G " ] && ok "geo_client members: $(members my-dashboard-app_geo_client)" || bad "geo_client members: $(members my-dashboard-app_geo_client)"

code="$(docker exec "$E" wget -q -T 3 -O /dev/null -S http://photon:2322/status 2>&1 | awk '/^ *HTTP\//{print $2}' | tail -1)"
[ "$code" = "200" ] && ok "events-php reaches photon:2322 through the gateway (200)" || bad "events-php cannot reach photon ($code)"
for c in mydashboard-nginx mydashboard-frontend mydashboard-auth-php mydashboard-dashboard-php mydashboard-notification-php mydashboard-translation-php; do
  if docker exec "$c" sh -c 'wget -q -T 3 -O /dev/null http://photon:2322/status' >/dev/null 2>&1; then
    bad "$c reaches photon"
  else
    ok "$c cannot reach photon"
  fi
done

# G1-S04: from Photon nothing but the gateway (bash /dev/tcp, connect only, nothing is sent).
for target in events-php/9000 mydashboard-events-php/9000 mysql/3306 nginx/80 rabbitmq/5672 auth-php/9000; do
  if docker exec "$P" timeout 3 bash -c "exec 3<>/dev/tcp/${target}" >/dev/null 2>&1; then
    bad "photon can connect to ${target/\//:}"
  else
    ok "photon cannot connect to ${target/\//:}"
  fi
done

# G1-S05: OpenSearch (9200 0x23F0, 9201 0x23F1, 9300 0x2454) only on loopback (LISTEN = state 0A). Loopback in
# /proc/net/tcp* hex: 127.0.0.0/8 (little endian, ends in 7F; 127.0.0.11 is Docker DNS), ::1, ::ffff:127.x.
LOOPBACK="^([0-9A-F]{6}7F|00000000000000000000000001000000|0000000000000000FFFF0000[0-9A-F]{6}7F):"
listen="$(docker exec "$P" sh -c 'cat /proc/net/tcp /proc/net/tcp6 2>/dev/null' | awk '$4 == "0A" {print $2}')"
exposed="$(echo "$listen" | grep -E ':(23F0|23F1|2454)$' | grep -vE "$LOOPBACK" || true)"
opensearch="$(echo "$listen" | grep -cE ':(23F0|23F1|2454)$' || true)"
[ -z "$exposed" ] && [ "${opensearch:-0}" -ge 1 ] && ok "OpenSearch listens on loopback only ($opensearch sockets)" || bad "OpenSearch exposed: ${exposed:-none found}"
other="$(echo "$listen" | grep -vE ':(23F0|23F1|2454|0912)$' | grep -vE "$LOOPBACK" || true)"
[ -z "$other" ] && ok "photon listens only on 2322 beyond loopback" || bad "unexpected listeners: $other"

docker exec "$P" bash -c 'exec 3<>/dev/tcp/1.1.1.1/443' >/dev/null 2>&1 && bad "photon has egress" || ok "photon has no egress (1.1.1.1:443 unreachable)"
docker exec "$P" bash -c 'getent hosts example.org' >/dev/null 2>&1 && bad "photon resolves public names" || ok "photon cannot resolve public names"
docker exec "$G" sh -c 'wget -q -T 3 -O /dev/null http://1.1.1.1/' >/dev/null 2>&1 && bad "gateway has egress" || ok "gateway has no egress"
for c in "$P" "$G"; do
  [ -z "$(docker port "$c")" ] && ok "$c: no published port" || bad "$c published: $(docker port "$c")"
done
if (exec 3<>/dev/tcp/127.0.0.1/2322) 2>/dev/null; then bad "localhost:2322 open on the host"; else ok "localhost:2322 closed on the host"; fi

h="$(docker inspect "$P" --format '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.Config.User}} {{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.HostConfig.PidsLimit}}')"
case "$h" in "true [ALL] [no-new-privileges:true] 10001:10001 3221225472 1500000000 512") ok "photon hardening: $h";; *) bad "photon hardening: $h";; esac
[ "$(docker exec "$P" id -u)" = "10001" ] && ok "photon runs as UID 10001" || bad "photon UID $(docker exec "$P" id -u)"
[ -z "$(docker exec -u 0 "$P" find / -xdev -type f \( -perm -4000 -o -perm -2000 \) 2>/dev/null)" ] && ok "photon image has no SUID/SGID files" || bad "SUID/SGID files in photon"
h="$(docker inspect "$G" --format '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}')"
case "$h" in "true [ALL] [no-new-privileges:true] 67108864 32") ok "gateway hardening: $h";; *) bad "gateway hardening: $h";; esac
[ "$(docker exec "$G" id -u)" = "101" ] && ok "gateway runs as UID 101" || bad "gateway UID $(docker exec "$G" id -u)"

get() { docker exec "$E" wget -q -T 5 -O - -S "http://photon:2322$1" 2>&1; }
out="$(get '/api?q=war&limit=50')"
n="$(echo "$out" | grep -o '"type":"Feature"' | wc -l)"
[ "$n" -le 5 ] && [ "$n" -ge 1 ] && ok "limit=50 returns $n (<= 5) results" || bad "limit=50 returned $n"
echo "$out" | grep -qi 'access-control-allow-origin' && bad "CORS header present" || ok "no CORS header"
out="$(docker exec "$E" wget -q -T 3 -O - -S --header 'Origin: https://evil.example' 'http://photon:2322/api?q=krakow' 2>&1)"
echo "$out" | grep -qi 'access-control-allow-origin' && bad "CORS header with Origin" || ok "no CORS header for a foreign Origin"
for path in /nominatim-update /update /metrics; do
  c="$(docker exec "$E" wget -q -T 3 -O /dev/null -S "http://photon:2322$path" 2>&1 | awk '/^ *HTTP\//{print $2}' | tail -1)"
  [ "$c" != "200" ] && ok "$path not served (${c:-error})" || bad "$path served"
done

since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
get '/api?q=G1SENTINELxyz&limit=1' >/dev/null
get '/reverse?lat=50.12345&lon=19.98765' >/dev/null
sleep 1
for c in "$P" "$G"; do
  docker logs --since "$since" "$c" 2>&1 | grep -qE 'G1SENTINELxyz|50\.12345' && bad "$c logs the query" || ok "$c does not log queries (GEO-P24)"
done

# G1-R01: periodic warm-up. An old marker makes the next healthcheck run the control queries and refresh it.
if docker exec "$P" touch -d '10 minutes ago' /tmp/.photon-warm 2>/dev/null \
  && old="$(docker exec "$P" stat -c %Y /tmp/.photon-warm)" \
  && docker exec "$P" photon-healthcheck \
  && new="$(docker exec "$P" stat -c %Y /tmp/.photon-warm)" && [ "$new" -gt "$((old + 300))" ]; then
  ok "periodic warm-up refreshes an old marker (healthcheck exit 0)"
else
  bad "periodic warm-up did not run"
fi

[ "$fail" -eq 0 ] && echo "RESULT: all checks passed" || { echo "RESULT: FAILED"; exit 1; }
