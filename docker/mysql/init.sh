#!/bin/bash
# Tworzy bazy wszystkich serwisów (+ warianty _test) i nadaje uprawnienia użytkownikowi MYSQL_USER
# (konto administracyjne/deweloperskie, np. dla klienta GUI). Serwisy łączą się WŁASNYMI użytkownikami
# z dostępem tylko do swojej bazy: tworzy ich 20-service-users.sh (docker/mysql/service-users.sh).
# Uruchamiany automatycznie przez obraz mysql przy pierwszym starcie (pusty wolumen).
# The MySQL entrypoint sources this file when it is not executable. The subshell keeps our strict mode
# out of the entrypoint, which reads unset variables and would abort the first start.
(
set -euo pipefail

DATABASES="auth dashboard events notifications translations"

SQL=""
for db in $DATABASES; do
  for name in "$db" "${db}_test"; do
    SQL+="CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
    SQL+="GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${MYSQL_USER}'@'%';"
  done
done
SQL+="FLUSH PRIVILEGES;"

mysql --protocol=socket -uroot -p"${MYSQL_ROOT_PASSWORD}" -e "$SQL"
echo "[init] Databases created: $DATABASES (+ _test)"
)
