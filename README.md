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
frontend/                React 19 + Vite 8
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

Obrazy PHP mają jeden wspólny `backend/docker/php/Dockerfile` (etapy `dev` i `prod`). Migracje uruchamia entrypoint dev, a błąd migracji zatrzymuje kontener (`dev logs <serwis>-php`). Każdy serwis ma `/<serwis>/health` (liveness) i `/<serwis>/ready` (baza + RabbitMQ), a każda odpowiedź ma nagłówek `X-Request-Id`, który trafia też do logów serwisu i workera.

Wdrożenie produkcyjne: [docs/deploy.md](docs/deploy.md) (`docker-compose.prod.yml`, migracje jako osobny krok, kolejność serwisów, rollback).

### Mobile

```bash
cd mobile
npm install
# adres backendu widoczny z telefonu lub emulatora (Android emulator: http://10.0.2.2)
echo EXPO_PUBLIC_API_URL=http://<IP-komputera> > .env
npx expo start
```

Bez Node na komputerze (Metro w Dockerze) i z emulatorem Androida, do lokalnych testów:

```powershell
.\dev.cmd mobile                           # Metro dla telefonu z Expo Go (ta sama sieć Wi-Fi)
.\dev.cmd emulator-setup -AcceptLicenses   # jednorazowo: JDK + Android SDK + emulator (4-5 GB, bez admina)
.\dev.cmd emulator                         # emulator + Metro + Expo Go + aplikacja (-Shot: zrzut ekranu)
.\dev.cmd mobile-stop                      # zatrzymaj Metro
```

Linux/macOS: `./dev.sh mobile [phone|emulator]` (sam Metro; emulator z Android Studio, API pod `http://10.0.2.2`).
Szczegóły i uwagi:

- Kod `mobile/` jest montowany do kontenera tylko do odczytu, a zależności leżą w wolumenie `mydashboard_mobile_nm` (`mobile/node_modules` na dysku nie jest zmieniany). Po zmianie kodu uruchom komendę ponownie.
- Tryb telefonu wystawia nieuwierzytelniony serwer Metro w sieci lokalnej: używaj tylko w zaufanej sieci. Tryb emulatora nasłuchuje tylko na `localhost`.
- Lokalizacja Androida: zmienna `ANDROID_ROOT`, istniejący `<dysk>:\Android` albo (przy instalacji) dysk z największą ilością wolnego miejsca. Licencje Android SDK akceptujesz przełącznikiem `-AcceptLicenses`.
- Emulator wymaga włączonej funkcji Windows „Platforma hypervisora Windows” (WHPX). Expo Go musi być w wersji 58 (Expo SDK 58, Android 7.0 lub nowszy); `.\dev.cmd emulator` sam ją instaluje albo aktualizuje. Wersje bibliotek natywnych w `mobile/package.json` wyznacza SDK (`npx expo install --check`).

### Dane przykładowe (na żądanie)

Aplikacja startuje z pustą bazą i nic nie dodaje sama. Dane demo ładujesz wyłącznie na własne żądanie:

```bash
.\dev.cmd fixtures         # ./dev.sh fixtures: dodaje rekordy z prefiksem "[demo] "
.\dev.cmd fixtures-clean   # przenosi do kosza tylko rekordy z prefiksem "[demo] "
```

- Dane powstają przez publiczne API jako konto `DEV_ADMIN_*` z `.env`: zadania, listy zakupów, notatki (w tym z blokiem kodu) i wydarzenia z lokalizacją oraz bez niej. Hasła, konta, role i instancje nie są zmieniane.
- Polecenie jest idempotentne (drugi raz niczego nie dubluje), a `fixtures-clean` ustawia rekordy w koszu na 30 dni, więc da się je przywrócić. Rekordów bez prefiksu `[demo] ` nie rusza.
- Loader działa tylko wobec `localhost`, `127.0.0.1` i `nginx`; inny adres odrzuca.
- Starsze `backend/helper-scripts/create-fixtures.sh`, `seed-sample-data.sh` i `app:load-fixtures --clear` są przestarzałe i ryzykowne (słabe hasła, kasowanie istniejących danych): nie używaj ich na bazie z cennymi danymi.

## CI

`.github/workflows/ci.yml` uruchamia tylko joby dla zmienionych części (backend, frontend, mobile, infra).
`smoke.yml` stawia cały stack przez `./dev.sh` i uruchamia testy E2E.

## Integracje AI (Ustawienia)

Klucze API dostawców AI (Gemini, OpenAI, Anthropic) zapisane z poziomu ustawień (`/dashboard/settings/ai-integrations`) są szyfrowane w bazie kluczem z **pliku** (compose secret `AI_KEYS_ENCRYPTION_KEY`, tylko kontener `dashboard-php`). `dev.sh` / `dev.ps1` tworzą go przy pierwszym uruchomieniu (`secrets/dev/AI_KEYS_ENCRYPTION_KEY`, poza gitem; ręcznie: `openssl rand -base64 32 > secrets/dev/AI_KEYS_ENCRYPTION_KEY`). Produkcja, rotacja i kopie zapasowe: `docs/deploy.md`, sekcja 2.2a.
