#!/usr/bin/env bash
# SEC-09 guard: the rendered production compose config must keep every container hardened.
# Needs docker compose and jq. Usage: docker/ci/check-prod-hardening.sh   (from anywhere in the repo)
set -euo pipefail
cd "$(dirname "$0")/../.."

export COMPOSE_DISABLE_ENV_FILE=1  # never read a developer .env
export CORS_ALLOW_ORIGIN="${CORS_ALLOW_ORIGIN:-^https://app\.example\.com\$}"
# L2: required in production without a default (like CORS_ALLOW_ORIGIN); throw-away values to render the config.
export MERCURE_ISSUER="${MERCURE_ISSUER:-https://auth.example.com}"
export MERCURE_RESOURCE_IDENTIFIER="${MERCURE_RESOURCE_IDENTIFIER:-https://app.example.com/.well-known/mercure}"
export MERCURE_IMAGE="${MERCURE_IMAGE:-registry.example.com/mydashboard/mercure@sha256:0000000000000000000000000000000000000000000000000000000000000000}"
# Placeholder values only to render the config (nothing is started, nothing is written).
for v in MYSQL_ROOT_PASSWORD MYSQL_PASSWORD AUTH_DB_PASSWORD DASHBOARD_DB_PASSWORD EVENTS_DB_PASSWORD \
         NOTIFICATION_DB_PASSWORD TRANSLATION_DB_PASSWORD RABBITMQ_DEFAULT_USER RABBITMQ_DEFAULT_PASS JWT_PASSPHRASE \
         AUTH_APP_SECRET DASHBOARD_APP_SECRET EVENTS_APP_SECRET NOTIFICATION_APP_SECRET TRANSLATION_APP_SECRET; do
  export "$v=${!v:-ci-placeholder}"
done

json="$(docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile migrate config --format json)"

php_like='auth-php auth-scheduler auth-migrate dashboard-php dashboard-scheduler dashboard-migrate events-php events-scheduler events-migrate notification-php notification-worker notification-migrate translation-php translation-worker translation-migrate live-publisher'
fail=0
for svc in $php_like nginx frontend photon photon-gateway mercure; do
  res="$(jq -r --arg s "$svc" '
    .services[$s] as $c
    | [ (if ($c.cap_drop // []) | index("ALL") then empty else "cap_drop ALL missing" end),
        (if $c.read_only == true then empty else "read_only missing" end),
        (if ($c.security_opt // []) | index("no-new-privileges:true") then empty else "no-new-privileges missing" end),
        (if ($c.mem_limit // 0) != 0 then empty else "mem_limit missing" end),
        (if ($c.pids_limit // 0) != 0 then empty else "pids_limit missing" end),
        (if ($c.cpus // 0) != 0 then empty else "cpus missing" end),
        (if ($c.privileged // false) then "privileged" else empty end),
        (if ($c.cap_add // []) | map(select(. != "NET_BIND_SERVICE" and . != "CHOWN" and . != "SETUID" and . != "SETGID")) | length > 0 then "unexpected cap_add" else empty end),
        (if ($c.volumes // []) | map(select(.type == "bind" and (.read_only != true) and (.target | startswith("/run/secrets") | not))) | length > 0 then "writable bind mount" else empty end)
      ] | join(", ")' <<<"$json")"
  if [ -n "$res" ]; then echo "FAIL $svc: $res"; fail=1; else echo "ok   $svc"; fi
done

# PHP containers: writable paths must be tmpfs only (the root filesystem is read-only).
for svc in $php_like; do
  jq -e --arg s "$svc" '[.services[$s].tmpfs[]? | select(startswith("/tmp"))] | length == 1' <<<"$json" >/dev/null \
    && echo "ok   $svc tmpfs /tmp" || { echo "FAIL $svc: no tmpfs /tmp"; fail=1; }
done

# data stores keep their capabilities but never gain privileges
for svc in mysql rabbitmq; do
  jq -e --arg s "$svc" '.services[$s].security_opt // [] | index("no-new-privileges:true")' <<<"$json" >/dev/null \
    && echo "ok   $svc no-new-privileges" || { echo "FAIL $svc: no-new-privileges missing"; fail=1; }
  jq -e --arg s "$svc" '(.services[$s].ports // []) | length == 0' <<<"$json" >/dev/null \
    && echo "ok   $svc not published" || { echo "FAIL $svc: published port"; fail=1; }
done

# CORS must have no default in production (render must fail without it)
if env -u CORS_ALLOW_ORIGIN docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q 2>/dev/null; then
  echo "FAIL CORS_ALLOW_ORIGIN has a default in prod"; fail=1
else
  echo "ok   CORS_ALLOW_ORIGIN required in prod"
fi

# W6-07: the JWT private key is mounted ONLY into the auth-php container (the issuer).
priv="$(jq -r '.services | to_entries[] | select([.value.secrets[]?.source] | index("jwt_private_key")) | .key' <<<"$json" | tr '\n' ' ')"
if [ "$priv" = "auth-php " ]; then echo "ok   JWT private key only in auth-php"; else echo "FAIL JWT private key is mounted in: $priv"; fail=1; fi

# W9 (SR-5): the AI key encryption key is mounted ONLY into dashboard-php (not the scheduler, not the migration job),
# and never passed as an environment variable.
aikey="$(jq -r '.services | to_entries[] | select([.value.secrets[]?.source] | index("AI_KEYS_ENCRYPTION_KEY")) | .key' <<<"$json" | tr '\n' ' ')"
if [ "$aikey" = "dashboard-php " ]; then echo "ok   AI key encryption key only in dashboard-php"; else echo "FAIL AI key encryption key is mounted in: $aikey"; fail=1; fi
if jq -e '[.services[].environment // {} | keys[] | select(test("AI_KEYS_ENCRYPTION_KEY$"))] | length == 0' <<<"$json" >/dev/null; then echo "ok   no AI key encryption key in environment"; else echo "FAIL AI key encryption key passed as environment variable"; fail=1; fi

# W9R-03 (SR-8): the prod image must not show errors and must keep arguments out of exception traces. The image is not
# built here, so the ini file and the line that installs it are checked statically.
ini=backend/docker/php/conf.d/prod-hardening.ini
for setting in 'display_errors = Off' 'display_startup_errors = Off' 'log_errors = On' 'zend.exception_ignore_args = On' 'expose_php = Off'; do
  if grep -Eq "^${setting//./\\.}[[:space:]]*$" "$ini"; then echo "ok   prod php.ini: $setting"; else echo "FAIL prod php.ini lacks '$setting' ($ini)"; fail=1; fi
done
if awk '/^FROM .* AS prod/{p=1} p && /prod-hardening\.ini/{f=1} END{exit !f}' backend/docker/php/Dockerfile; then echo "ok   Dockerfile prod stage installs prod-hardening.ini"; else echo "FAIL Dockerfile prod stage does not install prod-hardening.ini"; fail=1; fi

# W6-03: the /ready ACL must never allow a broad range (a load balancer without real_ip or Docker NAT makes every
# internet client look private), and a deployment behind a load balancer must really enable real_ip.
ready_files="docker/nginx/snippets/ready-acl.conf docker/nginx/ready-allow.default.conf"
[ -n "${NGINX_READY_ALLOW_CONF:-}" ] && ready_files="$ready_files $NGINX_READY_ALLOW_CONF"
# shellcheck disable=SC2086
if grep -Ehq '^[[:space:]]*allow[[:space:]]+(all|0\.0\.0\.0|10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|[0-9.]+/([0-9]|1[0-9]|2[0-3])[[:space:]]*;)' $ready_files; then
  echo "FAIL /ready ACL allows a broad or private range ($ready_files)"; fail=1
else
  echo "ok   /ready ACL has no broad or private range"
fi
if [ "${BEHIND_LB:-0}" = "1" ]; then
  realip="${NGINX_REAL_IP_CONF:-docker/nginx/real-ip.off.conf}"
  if [ -f "$realip" ] && grep -Eq '^[[:space:]]*set_real_ip_from[[:space:]]+[0-9a-fA-F:.]+(/[0-9]+)?[[:space:]]*;' "$realip" \
     && ! grep -Eq '^[[:space:]]*set_real_ip_from[[:space:]]+(0\.0\.0\.0/0|::/0)' "$realip"; then
    echo "ok   BEHIND_LB=1: real_ip configured ($realip)"
  else
    echo "FAIL BEHIND_LB=1 but NGINX_REAL_IP_CONF ($realip) has no set_real_ip_from (limiter and /ready ACL would see the balancer)"; fail=1
  fi
fi

# G1-S03/S04, GEO-P01: Photon's networks with EVERY profile rendered (`extends: events-php` silently copies its
# networks, e.g. into events-migrate of the `migrate` profile). `geo` = photon + photon-gateway, `geo_client` =
# events-php + photon-gateway, both internal: Photon never shares a network with events-php (FastCGI :9000).
all_json="$(docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile '*' config --format json)"
for spec in 'geo:["photon","photon-gateway"]' 'geo_client:["events-php","photon-gateway"]'; do
  net="${spec%%:*}"; want="${spec#*:}"
  got="$(jq -c --arg n "$net" '[.services | to_entries[] | select((.value.networks // {}) | has($n)) | .key] | sort' <<<"$all_json")"
  if [ "$got" = "$want" ] && [ "$(jq -r --arg n "$net" '.networks[$n].internal' <<<"$all_json")" = "true" ]; then
    echo "ok   $net network: internal, members $got (all profiles)"
  else
    echo "FAIL $net network members $got (expected $want, internal)"; fail=1
  fi
done


# L2 (SR-L29/L30, D-L5): Mercure hub. `live_edge` = nginx + mercure, `live_pub` = mercure + live-publisher, both
# internal (all profiles); the hub publishes no port; each private key in exactly one container, the hub only gets the
# public keys; the hub image and the token claims have no default in production.
for spec in 'live_edge:["mercure","nginx"]' 'live_pub:["live-publisher","mercure"]'; do
  net="${spec%%:*}"; want="${spec#*:}"
  got="$(jq -c --arg n "$net" '[.services | to_entries[] | select((.value.networks // {}) | has($n)) | .key] | sort' <<<"$all_json")"
  if [ "$got" = "$want" ] && [ "$(jq -r --arg n "$net" '.networks[$n].internal' <<<"$all_json")" = "true" ]; then
    echo "ok   $net network: internal, members $got (all profiles)"
  else
    echo "FAIL $net network members $got (expected $want, internal)"; fail=1
  fi
done
if jq -e '(.services.mercure.ports // []) | length == 0' <<<"$all_json" >/dev/null; then echo "ok   mercure publishes no port"; else echo "FAIL mercure publishes a port"; fail=1; fi
if jq -e '.services.mercure.networks | keys == ["live_edge","live_pub"]' <<<"$all_json" >/dev/null; then echo "ok   mercure only in live_edge + live_pub"; else echo "FAIL mercure joins another network"; fail=1; fi
for spec in 'mercure_subscriber_key:auth-php ' 'mercure_publisher_key:live-publisher '; do
  sec="${spec%%:*}"; want="${spec#*:}"
  got="$(jq -r --arg k "$sec" '.services | to_entries[] | select([.value.secrets[]?.source] | index($k)) | .key' <<<"$all_json" | tr '\n' ' ')"
  if [ "$got" = "$want" ]; then echo "ok   $sec only in $want"; else echo "FAIL $sec is mounted in: $got"; fail=1; fi
done
hubsec="$(jq -c '[.services.mercure.secrets[]?.source] | sort' <<<"$all_json")"
if [ "$hubsec" = '["mercure_publisher_pub","mercure_subscriber_pub"]' ]; then echo "ok   mercure gets only the public keys"; else echo "FAIL mercure secrets: $hubsec"; fail=1; fi
for v in MERCURE_IMAGE MERCURE_ISSUER MERCURE_RESOURCE_IDENTIFIER; do
  if env -u "$v" docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q 2>/dev/null; then
    echo "FAIL $v has a default in prod"; fail=1
  else
    echo "ok   $v required in prod"
  fi
done

# L2-03 / L2-11: least privilege of the new consumers. Only translation-worker of translation talks to the broker;
# live-publisher has no database credentials, no e-mail/push provider keys and no access-JWT key.
for svc in translation-php translation-migrate; do
  if jq -e --arg s "$svc" '[.services[$s].environment // {} | keys[] | select(startswith("MESSENGER_") and endswith("_DSN"))] | length == 0' <<<"$all_json" >/dev/null; then
    echo "ok   $svc has no broker DSN"; else echo "FAIL $svc has a broker DSN"; fail=1; fi
done
if jq -e '.services["translation-worker"].environment.MESSENGER_USER_EVENTS_DSN // "" | startswith("amqp://")' <<<"$all_json" >/dev/null; then
  echo "ok   translation-worker consumes user_events"; else echo "FAIL translation-worker has no user_events DSN"; fail=1; fi
lp="$(jq -c '.services["live-publisher"] | {db: (.environment.DATABASE_URL // ""), keys: ([.environment // {} | keys[] | select(test("^NOTIFICATION_|^MESSENGER_(TRANSPORT|USER_EVENTS)_DSN$"))]), secrets: ([.secrets[]?.source] | sort)}' <<<"$all_json")"
if [ "$lp" = '{"db":"mysql://none@127.0.0.1:1/none?serverVersion=8.4&charset=utf8mb4","keys":[],"secrets":["mercure_publisher_key"]}' ]; then
  echo "ok   live-publisher: no database credentials, no provider keys, only the publisher key"
else
  echo "FAIL live-publisher privileges: $lp"; fail=1
fi

[ "$fail" -eq 0 ] || { echo "RESULT: FAILED"; exit 1; }
echo "RESULT: prod hardening intact"
