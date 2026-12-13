# MyDashboard

Monorepo całej aplikacji: backend (mikroserwisy Symfony), frontend (React), aplikacja mobilna (Expo) i infrastruktura (Docker).

## Szybki start

Potrzebny jest tylko **[Docker Desktop](https://www.docker.com/products/docker-desktop/)**. PHP, Composer ani Node nie muszą być zainstalowane lokalnie.

```powershell
# Windows: w PowerShellu, cmd albo podwójnym kliknięciem
.\dev.cmd
```

```bash
# Linux / macOS / Git Bash
./dev.sh
```

Przy pierwszym uruchomieniu skrypt:
1. tworzy `.env` z losowymi sekretami,
2. buduje i uruchamia wszystkie kontenery,
3. czeka, aż backend wstanie (composer install i migracje; pierwszy start zajmuje kilka minut),
4. tworzy konto administratora i wypisuje adres aplikacji, login i hasło.

| Co | Adres |
|---|---|
| Aplikacja (przez nginx) | http://localhost |
| Frontend bezpośrednio (Vite, HMR) | http://localhost:3000 |
| RabbitMQ panel | http://localhost:15672 |
| MySQL | `localhost:3306` |

Inne polecenia: `dev ps`, `dev logs [serwis]`, `dev down`, `dev reset` (usuwa również dane).
Jeśli port 80 jest zajęty, ustaw `HTTP_PORT=8080` w `.env`.

## Struktura

```
backend/
  auth-service/          logowanie, użytkownicy, JWT, role
  dashboard-service/     notatki, to-do, listy zakupów, wyszukiwanie AI
  events-service/        wydarzenia, trasy, punkty na mapie
  notification-service/  powiadomienia e-mail/push (+ worker Messenger)
  translation-service/   tłumaczenia
  shared-bundle/         wspólny kod (composer path repository)
  helper-scripts/        smoke testy, quality gates, seed danych
frontend/                React 18 + Vite
mobile/                  React Native + Expo
docker/                  konfiguracja nginx (API gateway) i MySQL
docker-compose.yml       cały stack lokalny
```

Routing w nginx: `/auth`, `/dashboard`, `/events`, `/notification` i `/translation` trafiają do odpowiednich serwisów, a wszystko inne do frontendu.

## Praca na co dzień

```bash
docker compose exec auth-php composer run quality     # PHPCS + PHPStan + testy dla serwisu
docker compose exec auth-php php bin/console ...      # konsola Symfony
bash backend/helper-scripts/smoke.sh                  # E2E smoke (wymaga BASE_URL, ADMIN_* z .env)
bash backend/helper-scripts/seed-sample-data.sh       # przykładowe dane
```

Kod serwisów i frontendu jest montowany do kontenerów, więc zmiany widać od razu bez przebudowy.
Xdebug włączysz przez `XDEBUG_MODE=debug` w `.env`.

### Mobile

```bash
cd mobile
npm install
# adres backendu widoczny z telefonu lub emulatora (Android emulator: http://10.0.2.2)
echo EXPO_PUBLIC_API_URL=http://<IP-komputera> > .env
npx expo start
```

## CI

`.github/workflows/ci.yml` uruchamia tylko joby dla zmienionych części (backend, frontend, mobile, infra).
`smoke.yml` stawia cały stack przez `./dev.sh` i uruchamia testy E2E.
