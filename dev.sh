#!/usr/bin/env bash
# MyDashboard: lokalne środowisko jednym poleceniem (Linux / macOS / Git Bash).
#   ./dev.sh            uruchom wszystko (to samo co: ./dev.sh up)
#   ./dev.sh down       zatrzymaj
#   ./dev.sh logs [svc] logi (np. ./dev.sh logs auth-php)
#   ./dev.sh ps         status kontenerów
#   ./dev.sh reset      usuń kontenery i dane (baza, vendor), wymaga potwierdzenia
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

info() { printf '\033[36m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[31mBłąd:\033[0m %s\n' "$*" >&2; exit 1; }

env_get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }

rand_secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex 16
  else head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'; fi
}

ensure_docker() {
  command -v docker >/dev/null 2>&1 || fail "Nie znaleziono Dockera. Zainstaluj Docker Desktop: https://www.docker.com/products/docker-desktop/"
  docker info >/dev/null 2>&1 || fail "Docker nie działa. Uruchom Docker Desktop i spróbuj ponownie."
}

ensure_env() {
  [[ -f .env ]] && return
  info "Tworzę .env z losowymi sekretami (tylko przy pierwszym uruchomieniu)"
  local line key
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^([A-Z0-9_]+)=CHANGE_ME ]]; then
      key="${BASH_REMATCH[1]}"
      printf '%s=%s\n' "$key" "$(rand_secret)"
    else
      printf '%s\n' "$line"
    fi
  done < .env.example > .env
}

wait_for_app() {
  local url="$1" i
  info "Czekam na backend (pierwszy start: composer install + migracje, może potrwać kilka minut)"
  for i in $(seq 1 120); do
    if curl -fsS -o /dev/null "$url/auth/health" 2>/dev/null; then return 0; fi
    sleep 5
  done
  fail "Backend nie odpowiada po 10 min. Sprawdź logi: ./dev.sh logs auth-php"
}

cmd_up() {
  ensure_docker
  ensure_env
  info "Buduję i uruchamiam kontenery"
  docker compose up -d --build
  local port url email pass
  port="$(env_get HTTP_PORT)"; port="${port:-80}"
  url="http://localhost$([[ "$port" == 80 ]] || printf ':%s' "$port")"
  wait_for_app "$url"
  email="$(env_get DEV_ADMIN_EMAIL)"; pass="$(env_get DEV_ADMIN_PASSWORD)"
  if [[ -n "$email" && -n "$pass" ]]; then
    info "Tworzę konto administratora $email"
    docker compose exec -T auth-php php bin/console app:create-test-user \
      --email="$email" --password="$pass" --firstName=Admin --lastName=Dev --upsert >/dev/null
    { printf "SET @email = '%s';\n" "$email"; cat docker/dev/seed-admin-instance.sql; } \
      | docker compose exec -T -e MYSQL_PWD="$(env_get MYSQL_ROOT_PASSWORD)" mysql mysql -uroot auth 2>/dev/null
  fi
  cat <<EOF

  Gotowe!
    Aplikacja:  $url
    RabbitMQ:   http://localhost:15672  (login i hasło: RABBITMQ_DEFAULT_* w .env)
    MySQL:      localhost:3306          (MYSQL_USER / MYSQL_PASSWORD w .env)
    Logowanie:  $email
    Hasło:      $pass

EOF
}

cmd_reset() {
  read -r -p "Usunąć kontenery ORAZ wszystkie dane (baza, vendor, klucze JWT)? [t/N] " a
  [[ "$a" =~ ^[tTyY]$ ]] || { echo "Anulowano."; exit 0; }
  docker compose down -v --remove-orphans
}

case "${1:-up}" in
  up)    cmd_up ;;
  down)  ensure_docker; docker compose down ;;
  logs)  ensure_docker; shift; docker compose logs -f --tail=200 "$@" ;;
  ps)    ensure_docker; docker compose ps ;;
  reset) ensure_docker; cmd_reset ;;
  *)     sed -n '2,8p' "$0"; exit 1 ;;
esac
