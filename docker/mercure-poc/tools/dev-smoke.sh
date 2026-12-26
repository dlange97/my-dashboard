#!/bin/bash
# L2 dev smoke of the real hub (see dev-smoke.mjs). Needs the dev stack (`docker compose up`) and the dev admin
# account; tokens stay in variables and are never printed. Usage: docker/mercure-poc/tools/dev-smoke.sh [email]
set -eu
DIR=$(cd "$(dirname "$0")" && pwd)
EMAIL=${1:-admin@mydashboard.local}
JWT=$(docker exec -u www-data mydashboard-auth-php php bin/console lexik:jwt:generate-token --user-class='App\Entity\User' "$EMAIL" 2>/dev/null | grep -o 'ey[A-Za-z0-9._-]*' | head -1)
INSTANCE=$(docker exec -i mydashboard-mysql sh -c 'mysql -N -uroot -p"$MYSQL_ROOT_PASSWORD" auth -e "SELECT ui.instance_id FROM user_instance ui JOIN user u ON u.id = ui.user_id WHERE u.email = \"$0\" LIMIT 1" 2>/dev/null' "$EMAIL")
MSYS_NO_PATHCONV=1 docker run --rm -e JWT="$JWT" -e INSTANCE="$INSTANCE" -e EDGE="${EDGE:-http://host.docker.internal}" \
  -v "$DIR:/tools:ro" -w /tools node:20-alpine node dev-smoke.mjs
