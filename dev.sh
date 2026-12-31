#!/usr/bin/env bash
# MyDashboard: lokalne środowisko jednym poleceniem (Linux / macOS / Git Bash).
#   ./dev.sh            uruchom wszystko (to samo co: ./dev.sh up)
#   ./dev.sh down       zatrzymaj
#   ./dev.sh logs [svc] logi (np. ./dev.sh logs auth-php)
#   ./dev.sh ps         status kontenerów
#   ./dev.sh reset      usuń kontenery i dane (baza, vendor), wymaga potwierdzenia
#   ./dev.sh mobile [phone|emulator]  Metro (Expo) w Dockerze (telefon z Expo Go lub emulator); ./dev.sh mobile-stop zatrzymuje
#   ./dev.sh fixtures        dane przykładowe NA ŻĄDANIE (prefiks "[demo] ", tylko dodaje); ./dev.sh fixtures-clean usuwa tylko je (kosz)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# Git Bash (Windows): nie przepisuj ścieżek kontenera (np. /docker-entrypoint-initdb.d/...).
export MSYS_NO_PATHCONV=1

info() { printf '\033[36m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[31mBłąd:\033[0m %s\n' "$*" >&2; exit 1; }
warn() { printf '\033[33m%s\033[0m\n' "$*" >&2; }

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
  if [[ -f .env ]]; then ensure_env_keys; return; fi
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

# Dopisuje na końcu .env brakujące sekrety (KEY=CHANGE_ME... w .env.example), np. po aktualizacji repo.
# Istniejących wartości nie zmienia.
ensure_env_keys() {
  local line key added=()
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^([A-Z0-9_]+)=CHANGE_ME ]]; then
      key="${BASH_REMATCH[1]}"
      grep -qE "^${key}=" .env && continue
      [[ -n "$(tail -c1 .env)" ]] && printf '\n' >> .env
      printf '%s=%s\n' "$key" "$(rand_secret)" >> .env
      added+=("$key")
    fi
  done < .env.example
  if (( ${#added[@]} )); then info "Dopisano do .env nowe sekrety: ${added[*]}"; fi
}

# W9: klucz szyfrujący kluczy API integracji AI (compose secret FILE, poza gitem: ./secrets/ jest w .gitignore).
# Tworzony raz; istniejącego nie nadpisujemy (utrata klucza = utrata zapisanych kluczy API, nie danych użytkownika).
ensure_ai_key() {
  local file=secrets/dev/AI_KEYS_ENCRYPTION_KEY
  [[ -f "$file" ]] && return
  info "Generuję klucz szyfrujący integracji AI ($file)"
  mkdir -p secrets/dev
  if command -v openssl >/dev/null 2>&1; then openssl rand -base64 32 | tr -d '\n' > "$file"
  else head -c 32 /dev/urandom | base64 | tr -d '\n' > "$file"; fi
  chmod 0444 "$file" # w kontenerze czyta go www-data (uid 82); plik jest lokalny i poza repo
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
  ensure_ai_key
  # Użytkownicy MySQL per serwis: na istniejącym wolumenie skrypty init się nie uruchamiają (idempotentne).
  info "Uruchamiam MySQL i aktualizuję użytkowników per serwis"
  docker compose up -d --wait mysql
  docker compose exec -T mysql bash /docker-entrypoint-initdb.d/20-service-users.sh >/dev/null
  info "Buduję i uruchamiam kontenery"
  docker compose up -d --build
  local port url email pass
  port="$(env_get HTTP_PORT)"; port="${port:-80}"
  url="http://localhost$([[ "$port" == 80 ]] || printf ':%s' "$port")"
  wait_for_app "$url"
  email="$(env_get DEV_ADMIN_EMAIL)"; pass="$(env_get DEV_ADMIN_PASSWORD)"
  if [[ -n "$email" && -n "$pass" ]]; then
    info "Tworzę konto administratora i operatora platformy (tylko dev) $email"
    docker compose exec -T auth-php php bin/console app:create-test-user \
      --email="$email" --password="$pass" --firstName=Admin --lastName=Dev --platform --upsert >/dev/null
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

# Metro (Expo) w Dockerze: ./dev.sh mobile [phone|emulator]. Na hoście nie trzeba Node.
# Kod mobile montowany tylko do odczytu; zależności w wolumenie mydashboard_mobile_nm.
# Po zmianie kodu uruchom ponownie (Metro w kontenerze nie widzi zmian plików z dysku Windows).
# Tryb phone wystawia nieuwierzytelniony serwer deweloperski w sieci lokalnej: tylko zaufana sieć.
cmd_mobile() {
  ensure_docker
  local target="${1:-phone}" ip publish api port probe=""
  port="$(env_get HTTP_PORT 2>/dev/null || true)"; port="${port:-80}"
  if [[ "$target" == emulator ]]; then
    ip=10.0.2.2; publish=127.0.0.1:8081:8081; probe=127.0.0.1
  else
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
    [[ -n "$ip" ]] || ip="$(ipconfig getifaddr en0 2>/dev/null || true)"
    [[ -n "$ip" ]] || fail "Nie wykryto adresu LAN komputera."
    publish="${ip}:8081:8081"
    warn "UWAGA: Metro nie ma uwierzytelniania i jest dostępny w Twojej sieci pod ${ip}:8081, a logowanie do API idzie przez http. Używaj tylko w zaufanej sieci i zatrzymaj po testach: ./dev.sh mobile-stop."
  fi
  api="http://$ip"; [[ "$port" == 80 ]] || api="http://$ip:$port"
  docker rm -f mydashboard-metro >/dev/null 2>&1 || true
  info "Tryb: $target | API: $api | Metro: exp://$ip:8081"
  docker run --name mydashboard-metro -d -p "$publish" \
    --cap-drop ALL --security-opt no-new-privileges \
    -v "$PWD/mobile:/src:ro" -v "$PWD/packages/sync-core:/packages/sync-core:ro" -v mydashboard_mobile_nm:/app/node_modules -w /app \
    -e CI=1 -e EXPO_NO_TELEMETRY=1 -e "EXPO_PUBLIC_API_URL=$api" -e "REACT_NATIVE_PACKAGER_HOSTNAME=$ip" \
    node:26 sh -lc 'set -e; cd /src; tar --exclude=./node_modules --exclude=./.expo --exclude=./.shots -cf - . | tar -xf - -C /app; cd /app; cmp -s package-lock.json node_modules/.lock-copy || { npm ci --no-audit --no-fund; cp package-lock.json node_modules/.lock-copy; }; exec npx expo start --port 8081 --lan' >/dev/null
  info "Czekam na Metro (pierwszy start: instalacja zależności, 1-2 min)"
  local i
  for i in $(seq 1 90); do
    [[ "$(curl -s -m 3 "http://${probe:-$ip}:8081/status" || true)" == "packager-status:running" ]] && { info "Gotowe. Expo Go -> Enter URL manually -> exp://$ip:8081 (logi: docker logs -f mydashboard-metro)"; return 0; }
    sleep 5
  done
  fail "Metro nie wystartował. Logi: docker logs mydashboard-metro"
}

# Dane przykładowe NA ŻĄDANIE: ./dev.sh fixtures | ./dev.sh fixtures-clean. Nie uruchamia się automatycznie (nie jest częścią `up`).
# Tylko dodaje rekordy z prefiksem "[demo] " przez API jako konto DEV_ADMIN_* z .env; clean usuwa tylko je (kosz, do przywrócenia).
cmd_fixtures() {
  ensure_docker
  local mode="${1:-load}" email pass
  email="$(env_get DEV_ADMIN_EMAIL || true)"; pass="$(env_get DEV_ADMIN_PASSWORD || true)"
  [[ -n "$email" && -n "$pass" ]] || fail "Brak DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD w .env."
  local port; port="$(env_get HTTP_PORT || true)"; port="${port:-80}"
  curl -fsS "http://localhost:${port}/auth/health" >/dev/null || fail "Stos nie działa. Uruchom: ./dev.sh up"
  FIXTURE_EMAIL="$email" FIXTURE_PASSWORD="$pass" \
    docker compose run --rm --no-deps -v "$PWD/docker/dev/fixtures:/fixtures:ro" \
    -e FIXTURE_EMAIL -e FIXTURE_PASSWORD -e "FIXTURE_MODE=$mode" frontend node /fixtures/load.mjs 2>&1 | grep -v '^ Container'
}

case "${1:-up}" in
  up)    cmd_up ;;
  down)  ensure_docker; docker compose down ;;
  logs)  ensure_docker; shift; docker compose logs -f --tail=200 "$@" ;;
  ps)    ensure_docker; docker compose ps ;;
  reset) ensure_docker; cmd_reset ;;
  mobile) shift; cmd_mobile "${1:-phone}" ;;
  fixtures) cmd_fixtures load ;;
  fixtures-clean) cmd_fixtures clean ;;
  mobile-stop) ensure_docker; docker rm -f mydashboard-metro >/dev/null 2>&1 || true ;;
  *)     sed -n '2,10p' "$0"; exit 1 ;;
esac
