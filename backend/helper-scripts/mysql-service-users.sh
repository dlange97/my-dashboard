#!/usr/bin/env bash
# Applies per-service MySQL users to an EXISTING mysql97_data volume (W5). Idempotent.
#   ./backend/helper-scripts/mysql-service-users.sh
# 1. `docker compose up -d --wait mysql`: recreates the mysql container only when its config changed
#    (new *_DB_PASSWORD env, new init mount). The mysql97_data volume is kept.
# 2. runs docker/mysql/service-users.sh inside the container (CREATE/ALTER USER, REVOKE, GRANT).
# 3. verifies isolation: each user reads its own database and is denied on another one.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# Git Bash on Windows: do not rewrite container paths (/docker-entrypoint-initdb.d/...).
export MSYS_NO_PATHCONV=1

for var in AUTH_DB_PASSWORD DASHBOARD_DB_PASSWORD EVENTS_DB_PASSWORD NOTIFICATION_DB_PASSWORD TRANSLATION_DB_PASSWORD; do
  grep -qE "^${var}=.+" .env || { echo "Missing ${var} in .env (run ./dev.sh once or add it)" >&2; exit 1; }
done

docker compose up -d --wait mysql
docker compose exec -T mysql bash /docker-entrypoint-initdb.d/20-service-users.sh

check() { # user password_var own_db foreign_db
  local user=$1 var=$2 own=$3 foreign=$4
  docker compose exec -T mysql sh -c "MYSQL_PWD=\"\$$var\" mysql -u$user -N -e 'SELECT 1' $own" >/dev/null \
    || { echo "FAIL: $user cannot access $own" >&2; return 1; }
  if docker compose exec -T mysql sh -c "MYSQL_PWD=\"\$$var\" mysql -u$user -N -e 'SELECT 1' $foreign" >/dev/null 2>&1; then
    echo "FAIL: $user can access $foreign" >&2; return 1
  fi
  echo "OK: $user -> $own (allowed), $foreign (denied)"
}

check auth_svc AUTH_DB_PASSWORD auth dashboard
check dashboard_svc DASHBOARD_DB_PASSWORD dashboard auth
check events_svc EVENTS_DB_PASSWORD events auth
check notification_svc NOTIFICATION_DB_PASSWORD notifications auth
check translation_svc TRANSLATION_DB_PASSWORD translations auth
