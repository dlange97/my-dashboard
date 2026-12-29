#!/bin/bash
# Per-service MySQL users (W5, least privilege): every service gets its own user with access to
# ITS database and its _test variant only. Idempotent: safe to run again (passwords are synced).
#
# Runs automatically on a fresh volume (/docker-entrypoint-initdb.d/20-service-users.sh) and on an
# existing volume through backend/helper-scripts/mysql-service-users.sh.
# Needs MYSQL_ROOT_PASSWORD and <SERVICE>_DB_PASSWORD in the mysql container environment.
# The MySQL entrypoint sources this file when it is not executable. The subshell keeps our strict mode
# out of the entrypoint, which reads unset variables and would abort the first start.
(
set -euo pipefail

# service user : database : password variable
SERVICES="
auth_svc:auth:AUTH_DB_PASSWORD
dashboard_svc:dashboard:DASHBOARD_DB_PASSWORD
events_svc:events:EVENTS_DB_PASSWORD
notification_svc:notifications:NOTIFICATION_DB_PASSWORD
translation_svc:translations:TRANSLATION_DB_PASSWORD
"

# DDL is included because the same user runs the Doctrine migrations of its own database.
PRIVILEGES="SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES, CREATE TEMPORARY TABLES, LOCK TABLES"

sql_quote() { printf "%s" "${1//\'/\'\'}"; }

SQL=""
for entry in $SERVICES; do
  IFS=: read -r user db password_var <<<"$entry"
  password="${!password_var:-}"
  if [[ -z "$password" ]]; then
    echo "[service-users] $password_var is not set: refusing to create $user without a password" >&2
    exit 1
  fi
  pw="$(sql_quote "$password")"
  SQL+="CREATE USER IF NOT EXISTS '${user}'@'%' IDENTIFIED BY '${pw}';"
  SQL+="ALTER USER '${user}'@'%' IDENTIFIED BY '${pw}';"
  # Start from a clean slate, then grant exactly the two databases.
  SQL+="REVOKE ALL PRIVILEGES, GRANT OPTION FROM '${user}'@'%';"
  for name in "$db" "${db}_test"; do
    SQL+="CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
    SQL+="GRANT ${PRIVILEGES} ON \`${name}\`.* TO '${user}'@'%';"
  done
done
SQL+="FLUSH PRIVILEGES;"

MYSQL_PWD="${MYSQL_ROOT_PASSWORD:?MYSQL_ROOT_PASSWORD is required}" mysql --protocol=socket -uroot -e "$SQL"
echo "[service-users] users ready: auth_svc dashboard_svc events_svc notification_svc translation_svc"
)
