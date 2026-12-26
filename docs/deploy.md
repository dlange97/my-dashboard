# Runbook wdrożenia (produkcja)

Dotyczy wdrożenia na jednym hoście z Docker Compose (`docker-compose.yml` + `docker-compose.prod.yml`).
Przy innym orkiestratorze (ECS, Kubernetes) obowiązuje ta sama kolejność kroków; zmieniają się tylko polecenia.

Skrót używany niżej:

```bash
dc() { docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env.prod "$@"; }
```

## 1. Co jest w obrazach

| Obraz | Źródło | Uwagi |
|---|---|---|
| `mydashboard/<svc>-php:<tag>` (auth, dashboard, events, notification, translation) | `backend/docker/php/Dockerfile`, `target: prod`, kontekst `./backend` | `composer install --no-dev --classmap-authoritative`, shared-bundle w obrazie, OPcache `validate_timestamps=0` + preload, użytkownik `www-data`, bez xdebug/pcov/composer, healthcheck FastCGI `/<svc>/health` |
| `mydashboard/frontend:<tag>` | `frontend/Dockerfile`, `target: prod` | statyczny build Vite, nginx bez roota na `:8080`, CSP z hashem skryptu inline |

Tag obrazu to SHA commita (`IMAGE_TAG`), nigdy samo `latest`, bo rollback wymaga poprzedniego tagu.

Kontenery z obrazu PHP:
- `<svc>-php`: PHP-FPM (ruch HTTP przez nginx);
- `notification-worker`: `messenger:consume async scheduler_default user_events` (zdarzenia K5 + harmonogram notification + K33);
- `auth-scheduler`: `messenger:consume scheduler_default` (sprzątanie + co 30 s outbox `UserDeactivated`, 9.4);
- `dashboard-scheduler`, `events-scheduler`: `messenger:consume scheduler_default user_events`;
- `translation-worker` (L2-03): `messenger:consume user_events` (K33; jedyny kontener translation z dostępem do brokera);
- `live-publisher` (obraz notification): `messenger:consume live`, bez bazy i bez klucza JWT (L2-11);
- `<svc>-migrate` (profil `migrate`): jednorazowe migracje.

Harmonogram (Symfony Scheduler, `src/Schedule.php` w serwisach, codziennie, UTC):

| Serwis | Zadanie | Godzina |
|---|---|---|
| dashboard | `app:purge-trash --older-than=30d` | 03:15 |
| events | `app:purge-trash --older-than=30d` | 03:20 |
| auth | `app:purge-refresh-tokens --older-than="7 days"` | 03:30 |
| notification | `app:purge-processed-messages --older-than=90d` | 03:40 |

Podgląd: `dc exec <svc>-php php bin/console debug:scheduler`.

## 2. Przygotowanie (jednorazowo i przy zmianie sekretów)

### 2.1. `.env.prod` na hoście (poza repo)

Na bazie `.env.example`, wszystkie `CHANGE_ME` zastąpione losowymi wartościami (`openssl rand -hex 32`):
- `APP_ENV=prod`, `APP_PUBLIC_URL=https://…`, **`CORS_ALLOW_ORIGIN`** (wymagane, tylko https, bez wartości domyślnej, zob. 7.2);
- `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD`, **`AUTH_DB_PASSWORD`, `DASHBOARD_DB_PASSWORD`, `EVENTS_DB_PASSWORD`, `NOTIFICATION_DB_PASSWORD`, `TRANSLATION_DB_PASSWORD`** (W5: użytkownik MySQL per serwis);
- `RABBITMQ_DEFAULT_USER`, `RABBITMQ_DEFAULT_PASS`, `JWT_PASSPHRASE`, `*_APP_SECRET`;
- `IMAGE_TAG`, opcjonalnie `IMAGE_REGISTRY`, `JWT_PRIVATE_KEY_FILE`, `JWT_PUBLIC_KEY_FILE`, `AI_KEYS_KEY_FILE` (ścieżka, nie wartość), `TLS_CERT_DIR`.
- opcjonalnie (zob. 7): `NGINX_REAL_IP_CONF` (nginx za load balancerem; wtedy `BEHIND_LB=1` przy sprawdzeniu), `NGINX_READY_ALLOW_CONF` (dokładne adresy dla `/ready`), `PHP_MEM_LIMIT`/`PHP_PIDS_LIMIT`/`PHP_CPUS`, `NGINX_*`, `FRONTEND_*`, `MESSENGER_ACCEPT_LEGACY_PHP` (tylko na czas przełączenia serializera).

**Usuń `INTERNAL_NOTIFICATION_TOKEN`** z `.env.prod` i z magazynu sekretów (menedżer haseł, Secrets Manager, zmienne CI). Od W3 powiadomienia idą przez Messengera, a endpointy `/notification/internal/*` nie istnieją.

### 2.2. Klucze JWT

Klucz prywatny (i `JWT_PASSPHRASE`) ma **tylko kontener `auth-php`** (W6-07): `auth-scheduler` i `auth-migrate` nie podpisują tokenów i dostają wyłącznie `public.pem`, tak samo jak pozostałe serwisy (pilnuje tego `docker/ci/check-prod-hardening.sh`).

```bash
install -d -m 700 secrets/jwt
openssl genpkey -algorithm rsa -pkeyopt rsa_keygen_bits:4096 -aes256 \
  -pass env:JWT_PASSPHRASE -out secrets/jwt/private.pem
openssl pkey -in secrets/jwt/private.pem -passin env:JWT_PASSPHRASE -pubout -out secrets/jwt/public.pem
# Pliki są montowane jako compose secrets; PHP działa jako www-data (uid/gid 82 w Alpine).
chown 82:82 secrets/jwt/*.pem && chmod 0400 secrets/jwt/private.pem && chmod 0444 secrets/jwt/public.pem
```

Rotacja kluczy unieważnia wszystkie access tokeny. Refresh tokeny (losowe, w bazie auth) zostają ważne, więc klienci po prostu odświeżą sesję.

### 2.2a. Klucz szyfrujący integracji AI (W9)

Ustawienia → integracje AI przechowują klucze API dostawców (Gemini, OpenAI, Anthropic) **per instancja, wyłącznie jako szyfrogram** (XChaCha20-Poly1305, dane dodatkowe `instance_id|provider`, losowy nonce, prefiks wersji `v1:`). Klucz szyfrujący to **compose secret (plik)** `AI_KEYS_ENCRYPTION_KEY`, montowany **tylko w `dashboard-php`** (nie w `dashboard-scheduler` ani `dashboard-migrate`; pilnuje tego `docker/ci/check-prod-hardening.sh`). To nie jest zmienna środowiskowa i nie wywodzi się z `APP_SECRET`. Bez pliku API zapisu odpowiada 503 `ai_integrations_unavailable` i niczego nie zapisuje (usuwanie klucza działa).

```bash
install -d -m 700 secrets/ai
openssl rand -base64 32 | tr -d '\n' > secrets/ai/AI_KEYS_ENCRYPTION_KEY   # jeden klucz = wersja v1
chown 82:82 secrets/ai/AI_KEYS_ENCRYPTION_KEY && chmod 0400 secrets/ai/AI_KEYS_ENCRYPTION_KEY
# opcjonalnie inna ścieżka: AI_KEYS_KEY_FILE=/etc/mydashboard/ai/AI_KEYS_ENCRYPTION_KEY w .env.prod
```

Zasady: przechowuj ten plik **osobno od zrzutów baz (`mysqldump`) i od `.env.prod`** (kopia zapasowa bazy razem z kluczem odsłania wszystkie klucze API); zapisz w inwentarzu sekretów, kto i gdzie ma kopię; utrata pliku = utrata zapisanych kluczy API (trzeba je wpisać ponownie, dane użytkowników nie są dotknięte). W dev plik tworzy `dev.sh` / `dev.ps1` (`secrets/dev/AI_KEYS_ENCRYPTION_KEY`, katalog `secrets/` jest w `.gitignore`).

Format pliku: jedna linia base64 (32 bajty) albo keyring JSON `{"current":"v2","keys":{"v1":"<base64>","v2":"<base64>"}}`.

**Rotacja bez przestoju:**
1. Wygeneruj klucz `v2` i zapisz keyring `{"current":"v1","keys":{"v1":…,"v2":…}}` (zapisy dalej w `v1`, odczyt obu wersji).
2. Wdróż `dashboard-php` i sprawdź: `docker compose exec dashboard-php php bin/console app:ai-keys:status` (wszystkie repliki znają `v2`).
3. Przełącz `"current":"v2"` i wdróż ponownie.
4. `docker compose exec dashboard-php php bin/console app:ai-keys:reencrypt [--dry-run]` (idempotentne, aktualizacje warunkowe, raport liczby wierszy per wersja).
5. Gdy `app:ai-keys:status` pokazuje 0 wierszy `v1`, usuń `v1` z keyringu i wdróż.
6. Kopie zapasowe sprzed rotacji zawierają szyfrogram `v1`: zniszcz klucz `v1` dopiero po wygaśnięciu ostatniej takiej kopii (retencja kopii: zalecane do 30 dni). Przy podejrzeniu wycieku klucza odwołaj dodatkowo same klucze API u dostawców.

Dziennik zmian integracji: tabela `ai_integration_audit` (kto, instancja, dostawca, akcja, czas, IP; bez wartości klucza), retencja 12 miesięcy (`app:ai-audit:purge`, w schedulerze codziennie 03:30) i kanał logów `audit`. Likwidacja instancji: `php bin/console app:ai-integrations:purge-instance <instanceId>`. Dane osobowe w audycie (identyfikator użytkownika, IP) ujmij w rejestrze czynności; prompty wysyłane do dostawców AI (transfer poza EOG) opisze DPO przy podłączaniu funkcji AI (SR-23).

**Ustawienia PHP w obrazie prod (W9R-03, SR-8).** `backend/docker/php/conf.d/prod-hardening.ini` (instalowany tylko w stage `prod` jako `zz-prod-hardening.ini`): `display_errors=Off`, `display_startup_errors=Off`, `log_errors=On` (log na stderr), `zend.exception_ignore_args=On`, `expose_php=Off`. Wspólny `app.ini` (każdy stage, także dev) ma `log_errors=On` i `zend.exception_ignore_args=On`: ślad wyjątku nie niesie wartości argumentów, więc klucz API ani treść żądania nie trafią do logu przez `getTraceAsString()`. W dev `display_errors` zostaje włączone. Ini jest wbudowane w obraz: kontener dev przejmie je po `docker compose build dashboard-php` (weryfikacja bez przebudowy: `docker run --rm --entrypoint php -v <app.ini>:/usr/local/etc/php/conf.d/zz-app.ini:ro -v <prod-hardening.ini>:/usr/local/etc/php/conf.d/zz-prod-hardening.ini:ro mydashboard/dashboard-php:dev -i`). `docker/ci/check-prod-hardening.sh` pilnuje pliku i jego instalacji w stage `prod`.

**Adres IP w audycie (W9R-07).** Kolumna `ip` w `ai_integration_audit` to `Request::getClientIp()`. Dopóki w Symfony nie są skonfigurowane `framework.trusted_proxies` i `trusted_headers`, jest to adres bezpośredniego klienta PHP-FPM, czyli kontenera nginx (w dev np. `172.18.0.x`), a nie użytkownika; `X-Forwarded-For` nie jest zaufany i nie da się go podszyć. Wartość dowodową kolumna zyskuje dopiero po ustawieniu zaufanych proxy (sieć nginx / adresy load balancera, spójnie z `real_ip` z sekcji 7.1). IP to dane osobowe: ujmij w rejestrze czynności, retencja jak audytu (12 miesięcy).

### 2.3. Certyfikat TLS

`docker/nginx/prod.conf` oczekuje `fullchain.pem` i `privkey.pem` w `${TLS_CERT_DIR:-./secrets/tls}`. Jeśli TLS kończy się na load balancerze, zastosuj wariant opisany w nagłówku `prod.conf` (nasłuch `:80` bez przekierowania, HSTS zostaje).

### 2.4. Użytkownicy MySQL per serwis

Nowy wolumen: tworzy ich `docker/mysql/service-users.sh` przy pierwszym starcie MySQL.
Istniejąca baza (idempotentnie, także po zmianie haseł):

```bash
dc up -d --wait mysql
dc exec -T mysql bash /docker-entrypoint-initdb.d/20-service-users.sh
```

Zarządzana baza (RDS itp.): wykonaj odpowiednik SQL z `service-users.sh` (CREATE USER, REVOKE ALL, GRANT tylko na `<db>` i `<db>_test`).

## 3. Wdrożenie wydania

### 3.1. Przed wdrożeniem

```bash
export IMAGE_TAG=$(git rev-parse --short=12 HEAD)
# Wersja klienta web (MAJOR.MINOR.PATCH, porównywana z X-Min-Client-Version, docs/pwa.md): tag vX.Y.Z wydania,
# bez tagu wersja z frontend/package.json. Podbijaj ją przy każdej zmianie, która wymaga aktualizacji klienta.
export APP_VERSION=$(git describe --tags --exact-match 2>/dev/null | sed -n "s/^v\([0-9]*\.[0-9]*\.[0-9]*\)$/\1/p")
dc build                                         # obrazy target: prod (CI buduje je przy każdym PR)
dc exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction \
  --routines --databases auth dashboard events notifications translations' > backup-$(date +%F-%H%M).sql
dc exec notification-php php bin/console messenger:failed:show   # kolejka failed ma być pusta albo wyjaśniona
```

### 3.2. Kolejność: notification → auth, dashboard, events (+ translation) → nginx (+ frontend)

Konsument zdarzeń (notification) idzie pierwszy, żeby obsłużył każde zdarzenie, które opublikują nowi producenci.
Dla każdego serwisu: **najpierw migracje (jednorazowy kontener), potem przełączenie ruchu.**
Migracje są addytywne, zgodne z rolling deploy (stara wersja działa na nowym schemacie), więc stare kontenery obsługują ruch do momentu podmiany.

```bash
deploy_service() {   # $1 = auth|dashboard|events|notification|translation, dalej: kontenery pomocnicze
  local svc=$1; shift
  dc --profile migrate run --rm "${svc}-migrate"            # błąd migracji = STOP (nic nie zostało przełączone)
  dc up -d --no-deps --wait "${svc}-php" "$@"                # czeka na healthcheck (FastCGI /<svc>/health)
  dc exec "${svc}-php" php-fpm-healthcheck "/${svc}/ready"   # DB (+ AMQP) osiągalne
}

deploy_service notification notification-worker live-publisher
dc up -d --no-deps --wait mercure                           # L2: hub (MERCURE_IMAGE = digest z CI), zob. 9
deploy_service auth auth-scheduler
deploy_service dashboard dashboard-scheduler
deploy_service events events-scheduler
deploy_service translation translation-worker
dc up -d --no-deps --wait frontend nginx
```

### 3.3. Backfill instancji (K4, jednorazowo przy pierwszym wdrożeniu W2+)

Auth eksportuje mapę `userId → instanceId`, a każdy serwis uzupełnia wiersze z `instance_id IS NULL`. Nie ma zapytań między bazami.

```bash
dc exec auth-php php bin/console app:export-user-instances --output=/tmp/user-instances.json
dc cp auth-php:/tmp/user-instances.json ./user-instances.json
for svc in dashboard events notification; do
  dc cp ./user-instances.json "${svc}-php:/tmp/user-instances.json"
  dc exec "${svc}-php" php bin/console app:backfill-instance-id /tmp/user-instances.json --dry-run   # sprawdź liczby
  dc exec "${svc}-php" php bin/console app:backfill-instance-id /tmp/user-instances.json
  dc exec "${svc}-php" rm /tmp/user-instances.json
done
dc exec auth-php rm /tmp/user-instances.json && rm ./user-instances.json
```

`NOT NULL` na `instance_id` to osobna, późniejsza migracja, dopiero po backfillu na produkcji.

### 3.4. Po wdrożeniu W2 (sesje): ponowne logowanie wszystkich

Po W2 access token żyje 900 s i niesie claim `instances`, a sesję podtrzymuje refresh token. Stare tokeny (sprzed W2) nie mają refresh tokena ani claimu `instances`, więc **wszyscy użytkownicy (web i mobile) muszą zalogować się ponownie**. Zapowiedz to wcześniej. Po wygaśnięciu starego tokena klient sam przekieruje na logowanie z komunikatem „Sesja wygasła”.

### 3.5. Weryfikacja po wdrożeniu

```bash
for s in auth dashboard events notification translation; do
  curl -fsS -o /dev/null -w "$s health %{http_code}\n" "https://<domena>/$s/health"
  dc exec "$s-php" php-fpm-healthcheck "/$s/ready" && echo "$s ready OK"
done
curl -sI "https://<domena>/auth/health" | grep -i -E 'x-request-id|strict-transport-security'
dc ps                                                            # wszystkie kontenery healthy
dc exec notification-php php bin/console messenger:failed:show   # pusto
```

Smoke: logowanie w web i w mobile, utworzenie i udostępnienie notatki (powiadomienie w skrzynce odbiorcy).

**Obowiązkowa lista kontrolna (każde wdrożenie, także za load balancerem; szczegóły i ryzyko w 7.1):**

- [ ] **Test z internetu** (maszyna spoza sieci hosta i spoza sieci LB, np. telefon w LTE): `for s in auth dashboard events notification translation; do curl -sk -o /dev/null -w "$s ready %{http_code}\n" "https://<domena>/$s/ready"; done` daje **403** dla każdego serwisu (200 oznacza, że ACL jest otwarty: wstrzymaj ruch i popraw `NGINX_REAL_IP_CONF` / `NGINX_READY_ALLOW_CONF`).
- [ ] **Limiter nie dzieli jednego koszyka:** z dwóch różnych adresów publicznych wyślij po kilka błędnych logowań (`POST /auth/login`, limiter 5/min/IP); drugi adres nie może dostać 429 przez próby pierwszego, a w logu nginx (`remote_addr`) widać adresy klientów, nie adres LB. Za LB: `BEHIND_LB=1 NGINX_REAL_IP_CONF=<plik> bash docker/ci/check-prod-hardening.sh` musi przejść przed `up`.
- [ ] `dc ps`: wszystkie kontenery healthy; `messenger:failed:show` pusto.

### 3.6. Operator platformy: uprawnienie `platform.manage` (SEC-02)

Zasoby GLOBALNE (współdzielone przez wszystkich klientów) może zapisywać tylko operator platformy z uprawnieniem `platform.manage`: definicje ról (`POST/PUT/DELETE /auth/roles`), ustawienia sesji JWT (zapisy), tłumaczenia (`/translation/admin/*`: zapisy), szablony powiadomień (zapisy), dziennik bezpieczeństwa wszystkich serwisów (odczyt i `clear`). Administrator instancji (`ROLE_ADMIN` z checkoutu) tego uprawnienia nie ma i nie może go nadać: rolę `ROLE_PLATFORM` nie da się przypisać przez API, zaproszenie ani edytor ról.

Nadanie i odebranie (jedyna ścieżka, w kontenerze auth, konto musi istnieć i być aktywne):

```bash
dc exec auth-php php bin/console app:platform:grant  operator@twoja-domena.pl
dc exec auth-php php bin/console app:platform:revoke operator@twoja-domena.pl   # kończy też sesje konta
```

- W produkcji nikt nie dostaje tej roli automatycznie. Po pierwszym wdrożeniu W6a nadaj ją jednemu zaufanemu kontu operatora (bez tego nikt nie zmieni ról, tłumaczeń, szablonów ani ustawień sesji).
- Token dostępowy zawiera uprawnienie do 15 minut od nadania lub odebrania (ponowne logowanie zastosuje zmianę od razu; `revoke` unieważnia refresh tokeny).
- Zalecenie: osobne konto operatora (nie konto klienta), silne hasło, bez współdzielenia. Każde nadanie i odebranie zostawia wpis `warning` w logu auth (`Platform role granted/revoked`, `userId`).
- Dev: `./dev.sh up` nadaje `platform.manage` kontu `DEV_ADMIN_EMAIL` (komenda `app:create-test-user --platform`, istnieje tylko w `APP_ENV=dev|test`, w obrazie prod jej nie ma).
- Nowe uprawnienie `integrations.manage` (zarządzanie integracjami AI instancji) ma domyślnie tylko rola Administrator; migracja `Version20261216000001` dopisuje je do zapisanej definicji `ROLE_ADMIN` (down usuwa).

## 4. Monitoring

- **Logi:** JSON na stderr, w każdym rekordzie `extra.request_id`. To samo ID jest w nagłówku odpowiedzi `X-Request-Id`, w access logu nginx (`request_id`) i w logach konsumenta (`notification-worker`). Śledzenie: `dc logs --since 1h | grep <request_id>`.
- **Messenger:** `dc exec notification-php php bin/console messenger:failed:show` (alarm, gdy niepusta), ponowienie `messenger:failed:retry`, statystyki `messenger:stats`. Wiadomości z `failed` ponawiaj przed upływem 90 dni, bo po tym czasie znacznik idempotencji (`processed_message`) jest już usunięty.
- **Healthchecki:** `/<svc>/health` to liveness (bez zależności), a `/<svc>/ready` to readiness (DB + AMQP, 503 przy awarii). Z zewnątrz `/ready` jest niedostępny (403; tylko loopback i adresy z `NGINX_READY_ALLOW_CONF`, zob. 7.1).
- **Harmonogram:** w logach `*-scheduler` i `notification-worker` widać wpisy „handled successfully” dla `RunCommandMessage`.

## 5. Rollback

1. Obrazy: wróć do poprzedniego tagu w odwrotnej kolejności (nginx/frontend → events, dashboard, auth → notification):
   ```bash
   IMAGE_TAG=<poprzedni> dc up -d --no-deps --wait <svc>-php <kontenery pomocnicze>
   ```
2. Migracje są addytywne, więc poprzednia wersja działa na nowym schemacie i **zwykle nie cofa się migracji**. Gdy jest to konieczne, cofnij tylko migracje danego wydania, z poprzedniego obrazu:
   ```bash
   dc --profile migrate run --rm <svc>-migrate php bin/console doctrine:migrations:migrate prev --no-interaction
   ```
3. Ostateczność: odtworzenie bazy z kopii z kroku 3.1. Dane zapisane po wdrożeniu przepadają.
4. Zdarzenia opublikowane przez nową wersję, których stary konsument nie rozumie, trafią do `failed`. Po ponownym wdrożeniu użyj `messenger:failed:retry`.

## 6. Lokalnie

Stos deweloperski: `./dev.sh` / `.\dev.cmd` (obrazy `target: dev`, migracje w entrypoincie, a błąd migracji zatrzymuje kontener).
Obraz prod można sprawdzić lokalnie:

```bash
docker build -f backend/docker/php/Dockerfile --build-arg SERVICE=dashboard --target prod -t mydashboard/dashboard-php:local backend
docker run --rm mydashboard/dashboard-php:local php -m     # bez xdebug/pcov
```

## 7. Zabezpieczenia infrastruktury (W6b)

### 7.1. Adres klienta: nginx `real_ip` i limity (SEC-08)

Limiter w PHP (`RateLimitSubscriber`, klucz = `Request::getClientIp()`) musi widzieć adres **klienta**, a nie bramki. Reguły:

- Jedynym miejscem zaufania jest nginx. PHP dostaje `REMOTE_ADDR = $remote_addr` i `X-Forwarded-For` / `X-Real-IP` **nadpisane** tą samą wartością; `Forwarded` i `X-Forwarded-Host/Port/Proto` są usuwane (`docker/nginx/snippets/fastcgi-symfony.conf`). Nagłówek wysłany przez klienta nigdy nie dociera do aplikacji i nie jest doklejany do łańcucha, więc fałszywy `X-Forwarded-For` nie daje nowego koszyka limitera ani nie zapełnia cudzego.
- `SYMFONY_TRUSTED_PROXIES` zostaje **nieustawione** (świadomie): FastCGI nie przekazuje adresu nginx, tylko adres klienta, więc żadna lista zaufanych proxy po stronie PHP nie miałaby czego dopasować, a każda szeroka lista tylko otwierałaby obejście. Nie ustawiaj go na `*` ani `0.0.0.0/0`.
- Nginx bezpośrednio w internecie: nic do konfiguracji (`docker/nginx/real-ip.off.conf`, pusty plik, jest domyślny). W logu i w limiterze jest adres TCP klienta.
- Nginx za load balancerem (LB):
  1. `cp docker/nginx/real-ip.example.conf secrets/nginx-real-ip.conf` i wpisz **tylko adresy LB** w `set_real_ip_from` (tak, jak widzi je nginx w `$remote_addr`; nie `0.0.0.0/0`, nie cała sieć prywatna, której nie kontrolujesz);
  2. `NGINX_REAL_IP_CONF=./secrets/nginx-real-ip.conf` w `.env.prod`;
  3. LB musi dopisywać adres klienta do `X-Forwarded-For` (nie przekazywać wartości klienta bez zmian); `real_ip_recursive on` bierze skrajnie prawy wpis spoza zaufanych adresów;
  4. `dc up -d --no-deps nginx`. Sprawdzenie: `curl -sk https://<domena>/auth/ready` z internetu daje 403 (obowiązkowy punkt listy w 3.5); `BEHIND_LB=1 bash docker/ci/check-prod-hardening.sh` wymusza niepusty `set_real_ip_from`.
- `/<svc>/ready` ma lokacje dokładne (`location = /auth/ready` itd.) z ACL z `docker/nginx/snippets/ready-acl.conf`: domyślnie **tylko loopback** (`127.0.0.1`, `::1`), reszta 403 (W6-03); ACL działa na adresie po `real_ip`. Dodatkowe adresy (monitoring, sonda LB) wpisujesz jako **dokładne adresy** w pliku z `NGINX_READY_ALLOW_CONF` (wzór `docker/nginx/ready-allow.default.conf`), nigdy jako całe sieci prywatne ani podsieć mostu Dockera. Wewnętrzne sprawdzenia gotowości idą bez nginx: `dc exec <svc>-php php-fpm-healthcheck /<svc>/ready`. W starej wersji regex był przesłonięty przez `location ^~ /auth` i ACL nie działało.
- **Ryzyko NAT / load balancer (W6-03):** gdy nginx nie widzi prawdziwego adresu klienta, każdy klient z internetu wygląda jak jeden adres prywatny (adres LB albo adres bramy mostu Docker przy userland-proxy, Docker Desktop, rootless). Skutki: (a) ACL z szerokimi zakresami prywatnymi byłby otwarty dla całego internetu (dlatego go nie ma), (b) wszyscy użytkownicy dzielą **jeden koszyk limitera** (np. login 5/min dla całej aplikacji: jeden skrypt odcina logowanie wszystkim). Aplikacja działa, więc błąd jest cichy, dlatego jest obowiązkowy test z internetu (3.5) i bramka `BEHIND_LB=1` w `check-prod-hardening.sh`. `SYMFONY_TRUSTED_PROXIES` zostaje nieustawione (patrz wyżej): adres klienta ustala wyłącznie nginx przez `real_ip`, więc LB musi być wymieniony w `set_real_ip_from` i dopisywać `X-Forwarded-For`. Gdy TLS kończy się na LB, PHP widzi schemat `http` (`X-Forwarded-Proto` jest czyszczone): nowa funkcja zależna od `Request::isSecure()` lub bezwzględnych URL-i wymaga osobnej decyzji.
- Test: `bash docker/nginx/test-prod-conf.sh` (CI, job `infra`) uruchamia prawdziwy `prod.conf` przed atrapą PHP-FPM i sprawdza m.in. fałszywy `X-Forwarded-For`, `real_ip` tylko dla wskazanego LB, 403 na `/ready` z adresu prywatnego (bez `real_ip`) i publicznego, 200 tylko z loopbacku i z adresu z pliku allow, osobne klucze limitera klientów za LB oraz limit 1 MiB.
- Inne limity gateway: `client_max_body_size 1m` (API przyjmuje wyłącznie małe JSON-y, uploadów nie ma), `client_body_timeout`/`client_header_timeout` 15 s, `server_tokens off`.

### 7.2. CORS w produkcji (SEC-22)

`CORS_ALLOW_ORIGIN` jest **wymagane** w `.env.prod` (`docker-compose.prod.yml` nie ma wartości domyślnej, brak zmiennej = błąd `config`/`up`). Tylko `https`, zakotwiczone, np. `^https://(app\.)?twoja-domena\.com$`. Domyślny regex deweloperski (http, localhost) obowiązuje wyłącznie w stosie dev.

Aplikacja desktop (Tauri, D1): jeśli ją wydajemy, dopisz originy webview `https://tauri.localhost` (Windows, `useHttpsScheme: true`) i `tauri://localhost` (macOS, Linux), np. `^(https://(app\.)?twoja-domena\.com|https://tauri\.localhost|tauri://localhost)$`. `allow_credentials` pozostaje wyłączone. Desktop loguje się z warstwy Rust z `X-Client-Type: desktop`: tokeny idą w body, bez ciasteczek. Ta sama lista originów rozstrzyga, czy żądanie wylogowania i odświeżenia pochodzi z naszego frontu: tylko wtedy odpowiedź czyści ciasteczka i wysyła `Clear-Site-Data` (C-SEC-01, ochrona przed wylogowaniem przez CSRF).

### 7.3. Hartowanie kontenerów (SEC-09)

Kontenery PHP (fpm, worker, schedulery, `*-migrate`), nginx i frontend działają z:

| Ustawienie | Wartość | Uwagi |
|---|---|---|
| `cap_drop` | `ALL` | nginx dodaje tylko `NET_BIND_SERVICE`, `CHOWN`, `SETUID`, `SETGID` |
| `security_opt` | `no-new-privileges:true` | także `mysql` i `rabbitmq` (bez `cap_drop`: obrazy wymagają `chown`/`gosu`) |
| `read_only` | `true` | kod i rozgrzany cache Symfony (z plikiem preload OPcache) są tylko do odczytu |
| `tmpfs` | PHP: `/tmp` (64 MB), `/app/var/log` (32 MB), `/app/var/cache` (128 MB, rozgrzany cache kopiowany przez entrypoint); nginx: `/tmp`, `/var/cache/nginx`, `/var/run`; wszystkie `noexec,nosuid` | pamięć RAM, czyszczona przy restarcie; `var/cache/prod/pools` to filesystemowy cache (m.in. stan limitera), więc po restarcie kontenera liczniki limitów startują od zera |
| limity | PHP `PHP_MEM_LIMIT=512m` (swap wyłączony), `PHP_PIDS_LIMIT=256`, `PHP_CPUS=1.0`; nginx `NGINX_*` (256m, 128, 1.0); frontend `FRONTEND_*` (128m, 64, 0.5) | zmienne w `.env.prod`; przy `pm.max_children=10` 512 MB wystarcza na typowe żądania, a przy większym `memory_limit` PHP podnieś `PHP_MEM_LIMIT` |
| `init` | `true` | poprawna obsługa sygnałów i zombie |

Wymagania dla operatora:
- Klucz TLS (`privkey.pem`) musi być czytelny dla roota w kontenerze **bez** `DAC_OVERRIDE`: właściciel root albo tryb `0644`/`0640` z grupą roota; plik należący do innego UID z trybem `0600` nie zadziała. Klucze JWT (compose secrets) jak dotąd `chown 82:82`.
- Nie montuj zapisywalnych katalogów do `/app` (obraz jest niezmienny); logi idą na stderr.
- Weryfikacja na hoście: `docker inspect <kontener> --format '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}}'` daje `true [ALL] [no-new-privileges:true]`. W CI: `bash docker/ci/check-prod-hardening.sh`.
- Nowa funkcja zapisująca na dysk (upload, plik tymczasowy poza `/tmp`) wymaga jawnego `tmpfs` albo wolumenu; read-only root jest celowym ograniczeniem.

### 7.4. Messenger: serializer JSON zamiast `unserialize` (SEC-10)

Wszystkie transporty (`async` w auth/dashboard/events/notification i `failed` w notification) używają `MyDashboard\Shared\Messenger\AllowListedMessageSerializer`:
- wiadomości są JSON-em (nagłówek `type` = klasa wiadomości, stemple retry/failure jako nagłówki JSON); `unserialize()` nie jest wołane;
- klasa wiadomości musi być na liście dozwolonych danego serwisu (`messenger.yaml`: `AccessRequested`, `ResourceShared`, `UserInvited`), nieznane stemple są odrzucane, a wiadomość z nieznaną klasą lub treścią w formacie PHP (`O:...`) jest odrzucana (`MessageDecodingFailedException`; broker kasuje taką wiadomość, a komenda `messenger:consume` kończy się i kontener startuje ponownie dzięki `restart: unless-stopped`). Alarmuj na powtarzające się restarty `notification-worker`;
- **Broker i utrata wiadomości (W6-05):** wiadomość odrzucona przez serializer jest kasowana w RabbitMQ (reject bez requeue, brak kolejki martwych listów) i kończy proces konsumenta. Zagrożenie dotyczy tylko kogoś z poświadczeniami brokera (port niepublikowany w prod): może wielokrotnie restartować `notification-worker` (DoS powiadomień) i gubi zdarzenia. Wymagania operacyjne: dane RabbitMQ tylko w `.env.prod` i tylko dla serwisów, alert na powtarzające się restarty `notification-worker`, a ewentualny dead-letter exchange dla kolejki `messages` to osobne zadanie (backlog).
- `framework.messenger.serializer.default_serializer` też jest JSON-owy, więc nowy transport bez jawnego serializera nie wróci do PHP.

Procedura przełączenia (wiadomości w kolejce z poprzedniego wydania są serializowane PHP-em):
1. **Przed wdrożeniem**: `dc exec notification-php php bin/console messenger:failed:show` oraz liczba wiadomości w kolejce `messages` (`dc exec rabbitmq rabbitmqctl list_queues name messages`). Zalecane: wdrożenie w oknie małego ruchu; poczekaj, aż kolejka `messages` będzie pusta, a `failed` pusta lub ponowiona (`messenger:failed:retry`), i wdróż normalnie z `MESSENGER_ACCEPT_LEGACY_PHP=0` (domyślnie). Na dev i na świeżej instalacji kolejka jest pusta, więc krok 2 nie jest potrzebny.
2. **Gdy kolejki nie da się opróżnić** (rolling deploy z ruchem): ustaw w `.env.prod` `MESSENGER_ACCEPT_LEGACY_PHP=1` i wdróż najpierw **notification** (konsument czyta JSON oraz stare wiadomości PHP, przy czym `unserialize` ma `allowed_classes` ograniczone do koperty, znanych wiadomości i stempli, a wynik z dowolną inną klasą jest odrzucany), potem pozostałe serwisy (nowi producenci piszą już JSON-em).
3. Gdy `rabbitmqctl list_queues` pokazuje 0 w `messages` i `messenger:failed:show` nie ma starych wpisów (retry lub usunięcie), wróć do `MESSENGER_ACCEPT_LEGACY_PHP=0` (usuń zmienną) i `dc up -d --no-deps notification-php notification-worker`. Po tym kroku wiadomości w formacie PHP są odrzucane.
4. Rollback do wydania ze starym serializerem: stare kontenery nie czytają JSON-u, więc przed cofnięciem opróżnij kolejkę (lub zaakceptuj utratę zdarzeń powiadomień, które nie zdążą być obsłużone).

Test kontraktowy: `notification-service/tests/Messenger/AllowListedMessageSerializerTest.php` (round-trip trzech zdarzeń, stemple, odrzucenie klasy spoza listy, treści `O:` i gadżetu w trybie legacy); `tests/Messenger/MessengerSerializerConfigTest.php` w każdym serwisie pilnuje, by każdy transport miał ten serializer.

### 7.5. Pula PHP-FPM a synchronizacja checklist (C-backend-fix2, N1)

**Stan w obrazie prod** (`backend/docker/php/conf.d/fpm-prod.conf`, wspólny dla 5 serwisów PHP; Photon ma własny obraz): `pm = dynamic`, `pm.max_children = 10`, `start 4 / spare 2–6`, `pm.max_requests = 1000`, `request_terminate_timeout = 60s` (nowe). Dev używa domyślnego `www.conf` obrazu (`max_children = 5`), więc pomiary z dev są pesymistyczne.

**Limity `/dashboard/checklists/sync`** (w kodzie, nie w FPM):
- jedna synchronizacja naraz na użytkownika (Symfony Lock, nieblokujący), druga dostaje 429 `sync_in_progress`;
- operacje per użytkownik, łącznie we wszystkich instancjach: burst 1000, potem 10/s (600/min) oraz 20 000 na dobę;
- budżet czasu jednej paczki 10 s (reszta operacji wraca w `deferred`).

Jeden użytkownik zajmuje więc najwyżej jeden worker naraz i przy pomiarze z dev (~23 ms na operację) około 14 s pracy workera na minutę, czyli ok. 2% puli 10 workerów. Zajęcie całej puli wymaga 10 równoległych kont.

**Proponowane wartości** (zmiana w `fpm-prod.conf` dotyczy wszystkich serwisów PHP; obraz przebuduj i wdróż jak zwykle):

| Host / kontener | `PHP_MEM_LIMIT` | `PHP_CPUS` | `pm.max_children` | Uwagi |
|---|---|---|---|---|
| mały (domyślny) | 512m | 1.0 | 10 | obecna wartość; szacunek ~40 MB RSS na worker, razem z OPcache ok. 450 MB (zmierz przed zmianą) |
| średni, dashboard z checklistami | 1g | 2.0 | 20 | podnieś też `pm.start_servers = 6`, `pm.max_spare_servers = 10` |
| reguła | — | — | `(PHP_MEM_LIMIT − 64 MB) / RSS workera` | RSS zmierz: `dc exec dashboard-php ps -o rss,comm` pod ruchem |

Workery czekają głównie na MySQL, więc `max_children` może przekraczać liczbę rdzeni, ale przy 1 CPU zysk szybko maleje: po zmianie porównaj p95 i zużycie CPU. Przy wzroście `max_children` sprawdź `max_connections` MySQL (w repo nieustawione, domyślnie 151; ≥ suma `max_children` wszystkich serwisów + workery Messengera + zapas).

**Uwagi operacyjne:**
- `LOCK_DSN=flock` i limitery w filesystemowym cache są lokalne dla kontenera. Przy kilku replikach `dashboard-php` lock „jedna sync naraz” i kubełki limitów działają per replika: ustaw wspólny `LOCK_DSN` (np. Redis) i pulę cache limitera na Redisie, zanim dodasz drugą replikę.
- Po restarcie kontenera liczniki limitów startują od zera (tmpfs, zob. 7.3), dobowa kwota również.
- Monitoring: odsetek 429 `sync_in_progress` i `rate_limited` w logach nginx/aplikacji. Stały wysoki odsetek `sync_in_progress` u jednego użytkownika oznacza klienta, który nie czeka na `Retry-After`.

## 8. Geokodowanie: własny Photon (G1)

Proxy `GET /events/geocode/search` (podpowiedzi) i `GET /events/geocode/reverse` w events-service odpytuje **własną** instancję [Photon](https://github.com/komoot/photon) 1.3.0 z danymi OpenStreetMap dla Polski. Adresy i współrzędne nie opuszczają naszych serwerów. Model zagrożeń: `worker/2026-12-24-model-zagrozen-photon-addendum.md` (GEO-P01…P34).

### 8.1. Architektura i izolacja

| Element | Ustawienie |
|---|---|
| Sieci `geo` i `geo_client` | obie `internal: true` (brak wyjścia do internetu). `geo`: tylko `photon` i `photon-gateway`; `geo_client`: tylko `events-php` i `photon-gateway` (tam bramka ma alias `photon`, więc `GEOCODING_URL=http://photon:2322` się nie zmienia). Photon nie dzieli sieci z events-php, więc nie dosięgnie FastCGI `events-php:9000` (G1-S04). Inne kontenery (nginx, frontend, pozostałe `*-php`, MySQL, RabbitMQ) nie widzą Photona |
| `photon-gateway` | jedyne wejście do Photona: przekaźnik TCP (nginx `stream`, bez bloku `http`, bez access logu, `error_log crit`, `docker/photon/gateway.conf`); `nginxinc/nginx-unprivileged:1.27-alpine` przypięty digestem, UID 101, `read_only`, `cap_drop: ALL`, `no-new-privileges`, 64 MiB, `cpus 0.25`, `pids_limit 32`; healthcheck idzie przez bramkę do `/status` Photona |
| `photon` | obraz `docker/photon/Dockerfile` (Temurin 21 JRE przypięty digestem, JAR przypięty SHA-256, bez plików SUID/SGID), UID 10001, `read_only`, `tmpfs /tmp`, `cap_drop: ALL`, `no-new-privileges`, `mem_limit 3g`, `-Xmx2g`, `cpus 1.5`, `pids_limit 512`, logi `json-file` 10m×3; **bez `ports:`**; `serve` bez CORS, bez `/nominatim-update`, bez metryk, `-max-results 5`, `-query-timeout 1` (miękki limit wyszukiwania w OpenSearch, zob. 8.5); osadzony OpenSearch (9201, 9300) tylko na loopbacku; logi `WARN` (bez treści zapytań, `docker/photon/log4j2.xml`). Healthcheck z rozgrzewką: po starcie `healthy` dopiero po 5 zapytaniach kontrolnych (G1-S01, G1-R01), potem co 5 min rozgrzewka okresowa (4 zapytania) |
| `photon-import` | zadanie jednorazowe (profil `geo-import`, nigdy przez `up`), jedyny kontener Photona z wyjściem do internetu (sieć `photon_egress`) |
| Dane | wolumen nazwany `photon_data`: `/data/releases/<release>`, `/data/current` → serwowany katalog, `/data/download` (zrzut, usuwany przez `prune`). Bez bind mounta ścieżek Windows |
| events-php | **bez** `depends_on: photon`; `/events/ready` nie sprawdza Photona; Photon niedostępny = 503 `geocoding_unavailable` tylko na dwóch trasach |
| Logi | proxy loguje endpoint, hit/miss, długość zapytania, wynik, czas; nigdy treści zapytania ani współrzędnych; nginx zastępuje query `/events/geocode/*` przez `[redacted]` (`snippets/geocode-log.conf`, także pisownie niekanoniczne jak `/events//geocode/...`), a w lokalizacji `/events/geocode/` `error_log` ma poziom `crit` (błąd upstreamu nie zapisze linii żądania z `q`, G1-S06). 503 `geocoding_disabled` to `info`, 503 `geocoding_unavailable` to `warning` (`geocoding.request`), a nie CRITICAL na każde żądanie |

Dev: profil `geo` (`photon` + `photon-gateway`) jest domyślnie wyłączony i `GEOCODING_ENABLED=false` (503 `geocoding_disabled`). Prod: `photon` i `photon-gateway` działają stale (ten sam host, D-P3), `GEOCODING_ENABLED` domyślnie `true` (wyłącznik awaryjny: `false`). Obraz Photona z rejestru przypnij digestem: `PHOTON_IMAGE=<rejestr>/photon@sha256:...` (domyślnie `${IMAGE_REGISTRY}/photon:1.3.0`).

**Ryzyko przyjęte (G1-S04, W10-03):** pozostałe kontenery w sieci `mydashboard` nadal mogą otworzyć FastCGI dowolnego `*-php:9000`. Photon jest od tego odcięty bramką. Pełne rozwiązanie (osobna sieć backend dla FPM albo `listen.allowed_clients` przy stałych adresach IPAM) należy do W10-03.

### 8.2. Pierwsze uruchomienie

Wymagania: min. **20 GB** wolnego miejsca w miejscu wolumenów Dockera (skrypt sprawdza to przed importem), ok. 5,5 GB RAM dla zadania importu (zmierzone 4 GB) i 3 GB dla `photon`; import nie równolegle z ciężkim I/O (8.6). `vm.max_map_count` nie jest wymagane (osadzony OpenSearch działa jako węzeł lokalny, a Docker Desktop i tak ma 262144).

```bash
# Dev (prod: dc = docker compose -f docker-compose.yml -f docker-compose.prod.yml)
docker compose --profile geo-import build photon-import
docker compose --profile geo-import run --rm photon-import        # pobranie, weryfikacja, import, test dymny, przełączenie
docker compose --profile geo up -d photon photon-gateway           # prod: dc up -d photon photon-gateway
# .env: GEOCODING_ENABLED=true (dev), GEOCODING_DATASET_VERSION=release-YYMMDD, potem:
docker compose up -d events-php
docker compose --profile geo-import run --rm photon-import status
```

Skrypt `docker/photon/import.sh` (w obrazie jako `photon-import`):
1. czyta `docker/photon/dataset.lock` (parsowany, nigdy `source`): przypięty snapshot `photon-dump-poland-release-YYMMDD` (nigdy `latest` ani `master-*`);
2. sprawdza wolne miejsce (≥ 20 GB);
3. pobiera `https://download1.graphhopper.com/public/europe/poland/<snapshot>.jsonl.zst` (`curl --proto '=https' --tlsv1.2`);
4. weryfikuje: MD5 z pliku `.md5` serwera (błąd transmisji), **SHA-256 z `dataset.lock`** (pusty = trust on first use: zapisuje hash, rozmiar i datę do `dataset.lock`; przegląd i commit pliku), rozmiar ±10% poprzedniego snapshotu, `zstd -t`;
5. importuje do **nowego** katalogu `/data/releases/<release>` (`-languages pl,en -country-codes pl`);
6. test dymny prywatnym Photonem na `127.0.0.1`: `/status`, „Kraków”, „Warszawa”, reverse w Warszawie, `limit=50` daje ≤ 5 wyników;
7. dopiero wtedy przełącza `/data/current` (atomowa zmiana dowiązania). Działający `photon` serwuje stary katalog do restartu.

### 8.3. Aktualizacja danych co miesiąc (D-P2)

Snapshoty GraphHopper są tygodniowe; aktualizujemy raz w miesiącu (lub wcześniej przy zgłoszeniach braków).

1. Sprawdź listę: `https://download1.graphhopper.com/public/europe/poland/` i wybierz najnowszy `photon-dump-poland-release-YYMMDD.jsonl.zst` (linia `0.7.x - 1.x`, zgodna z Photonem 1.x).
2. W `docker/photon/dataset.lock`: `PHOTON_DATASET=photon-dump-poland-release-YYMMDD`, **wyczyść** `PHOTON_DATASET_SHA256=` (zostaw `PHOTON_DATASET_SIZE` poprzedniego snapshotu: kontrola ±10%).
3. `dc --profile geo-import run --rm photon-import` (działający `photon` obsługuje ruch dalej). Przy braku RAM na hoście najpierw `dc stop photon` (geokodowanie odpowiada wtedy 503, reszta aplikacji działa).
4. Przejrzyj zmieniony `dataset.lock` (nowy SHA-256, data) i zacommituj go.
5. `dc up -d --force-recreate photon`, poczekaj na `healthy` (`dc ps photon`). Healthcheck sam rozgrzewa indeks (5 zapytań kontrolnych: Kraków, Warszawa, reverse i dwa długie zapytania po 12 słów, które rozgrzewają ścieżkę fuzzy) i dopiero wtedy zgłasza `healthy`. Potem co 5 min (znacznik `/tmp/.photon-warm` starszy niż 300 s) wykonuje rozgrzewkę okresową: oba długie zapytania i 2 z 8 rotacyjnych. Jej niepowodzenie nie zmienia stanu `healthy`, następny healthcheck próbuje ponownie (G1-R01: po ok. 11 h bezczynności pierwsze zapytania znów były wolne). Bez rozgrzewki pierwsze zapytania po starcie przekraczają limit czasu (G1-S01). Do tego czasu proxy odpowiada 503 `geocoding_unavailable`, a timeouty od kilku użytkowników mogą na 30 s otworzyć bezpiecznik.
6. `.env.prod`: `GEOCODING_DATASET_VERSION=release-YYMMDD`, potem `dc up -d --no-deps events-php` (nowa wersja w kluczu cache = stare wyniki nie są już używane; `app:geocoding:prune-cache` usuwa je codziennie).
7. Kontrola: `/events/geocode/search?q=Kraków` z tokenem `events.manage` daje 200 i `datasetVersion` = nowy release.
8. `dc --profile geo-import run --rm photon-import prune` usuwa stare katalogi i pobrany zrzut.

Wersja Photona lub obraz bazowy: PR zmieniający `PHOTON_VERSION` **i** `PHOTON_SHA256` w Dockerfile (hash z GitHub Releases, wydania nie są niezmienne), Dependabot podbija digest Temurin 21. Job CI `photon` buduje obraz, odrzuca błędny SHA-256 i skanuje obraz z JAR-em (Trivy, blokuje krytyczne z poprawką). Ten sam skan działa co tydzień niezależnie od zmian (`.github/workflows/photon-scan.yml`, poniedziałek 05:17 UTC), więc nowe CVE i wygasły wyjątek wychodzą w ciągu tygodnia. Wyjątki są tylko w `docker/photon/trivyignore.yaml`: każdy z uzasadnieniem dla naszej topologii i z `expired_at` najwyżej 30 dni, a przy comiesięcznej aktualizacji trzeba je przejrzeć. Stan na 2026-12-24: 2 krytyczne podatności TLS w JAR-ze (netty-handler CVE-2026-75595, httpclient5 CVE-2026-71290), zaakceptowane przez security-engineer do 2027-01-23. Warunki: netty i klient httpclient5 obsługują tylko loopback osadzonego OpenSearch bez TLS (9201 i 9300 tylko na `127.0.0.1`, sprawdza to `docker/photon/test-isolation.sh`), Photon jest tylko w `geo`, skan działa co tydzień. Wyjątki tracą ważność, jeśli Photon dostanie TLS lub mTLS albo zostanie przeniesiony na inny host. Do tego 14 wysokich w bibliotekach i 2 wysokie w systemie (tylko raport). Nowa wersja Photona może wymagać nowego importu (zgodność zrzutu sprawdza test dymny).

### 8.4. Atrybucja i licencje

- Dane: **© OpenStreetMap contributors, ODbL 1.0** (`https://www.openstreetmap.org/copyright`). API zwraca `attribution` i `attributionUrl` przy każdym wyniku, a klient pokazuje je przy liście podpowiedzi; atrybucja jest też na stronie „O aplikacji” i w polityce prywatności (G2/G3). Indeksu ani zrzutu **nie** udostępniamy publicznie (share-alike dotyczyłby redystrybucji bazy); pojedyncze współrzędne zapisane w wydarzeniach to użycie wyników.
- Photon: Apache-2.0 (`/opt/photon/NOTICE` w obrazie).

### 8.5. Limity, cache i monitoring

| Mechanizm | Wartość (zmienna) |
|---|---|
| Limit na użytkownika w instancji, liczony przed cache (trafienia też) | search 60/min i 2000/dobę, reverse 30/min i 500/dobę (`GEOCODING_SEARCH_*`, `GEOCODING_REVERSE_*`). Kolejność od najwęższego: IP → użytkownik/min → użytkownik/dobę → instancja/dobę, a pierwsza odmowa przerywa sprawdzanie, więc żądanie odrzucone dla użytkownika nie zużywa budżetu instancji (G1-S02) |
| Koszt zapytania | `q` maks. 100 znaków, 10 słów (od G1-R01, wcześniej 12), 40 znaków na słowo; więcej daje 400 `query_too_long`. Koszt w Photonie rośnie z długością i liczbą słów (G1-S01). Pomiar G1-R01 (2026-12-25, rozgrzany indeks, pojedyncze zapytania po kolei przez bramkę, 320 zapytań w 24 kształtach): p50 312 ms, p95 624 ms, p99 708 ms, maks. 775 ms. Najgorszy kształt (powtarzane rzadkie słowa z diakrytykami): 8 słów do 804 ms, 10 do 859 ms, 12 do 1077 ms; tuż po starcie 1,2–1,4 s, stąd 10 słów i mocniejsza rozgrzewka |
| Na instancję / na IP | 20 000/dobę (`GEOCODING_INSTANCE_PER_DAY`), 90/min (`GEOCODING_IP_PER_MINUTE`; poniżej ogólnego limitera `api` 100/min na IP, więc samo geokodowanie nie zużyje całego budżetu API adresu) |
| Do Photona (tylko missy) | token bucket 20/s (`GEOCODING_UPSTREAM_RATE_PER_SECOND`), maks. 4 w locie (`GEOCODING_MAX_CONCURRENCY`), timeout klienta 1,5 s bezczynności / 2 s łącznie. `-query-timeout 1` w Photonie to **miękki** limit fazy wyszukiwania OpenSearch: po jego przekroczeniu OpenSearch zwraca wyniki częściowe z HTTP 200, a nie przerywa zapytania. Limit nie obejmuje przepisania zapytania fuzzy, fazy fetch, rerankingu ani drugiego, łagodniejszego zapytania, które Photon wysyła przy 0 trafieniach, więc całe żądanie może trwać dłużej (zmierzone 3880 ms przy 200 po długiej bezczynności). Twardą granicą jest timeout klienta, odpowiedź ≤ 32 KiB, bez przekierowań |
| Bezpiecznik | 5 kolejnych błędów twardych (transport, 5xx, zła odpowiedź) → 30 s bez wywołań. Timeouty liczone osobno: ≥ 10 w 30 s od **co najmniej 2 różnych instancji**, więc jedna instancja nie wyłączy geokodowania innym (G1-S01, G1-R01). Jeden wywołujący (instancja + użytkownik) dokłada najwyżej 3 timeouty w oknie; przy trzecim dostaje karę 60 s (429 `rate_limited` z `Retry-After`, bez wywołania Photona, log `outcome=timeout_penalty`). Zamknięcie obwodu czyści listę timeoutów. Log `geocoding.circuit_open` z `cause` (ostrzeżenie) |
| Cache wyników | tabela `geocode_cache` (events DB), klucz HMAC-SHA256 bez danych użytkownika (`GEOCODING_CACHE_KEY_SECRET`, min. 32 znaki: ustawiony krótszy to błąd konfiguracji, czyli 503 i log `geocoding.misconfigured` (G1-S10); pusty oznacza klucz wyprowadzony z `APP_SECRET`), wspólny dla instancji, TTL 7 dni / 1 h dla pustych, wpis ≤ 4 KiB; `app:geocoding:prune-cache` codziennie 03:40, górna granica `GEOCODING_CACHE_MAX_ENTRIES` (200 000; przekroczenie = log `geocoding.cache_limit_reached`) |

Stan limiterów, bezpiecznika i semafora jest per kontener (cache plikowy w tmpfs, `flock`): przy więcej niż jednej replice events-php potrzebny jest współdzielony store (Redis/DBAL), inaczej limity mnożą się przez liczbę replik.

Monitoring: zajętość wolumenu `photon_data` (alarm 80%, TP7), restarty kontenera `photon` (OOM: `-XX:+ExitOnOutOfMemoryError`), logi `geocoding.circuit_open`, `geocoding.misconfigured`, `geocoding.cache_limit_reached`.

### 8.6. Pomiary pierwszego importu (dev, 2026-12-24)

Środowisko: Docker Desktop (WSL2), 8 CPU, 7,6 GiB RAM dla VM, dysk danych Dockera na zewnętrznym SSD USB. Photon 1.3.0, snapshot `photon-dump-poland-release-261220` (856 076 927 B, 10 339 296 dokumentów).

| Pomiar | Wynik |
|---|---|
| Pobranie zrzutu | ok. 5,5 min (0,86 GB); MD5 serwera i SHA-256 z `dataset.lock` zgodne, `zstd -t` OK |
| Czas importu (`-j 1`, sterta 3g) | **2045 s (34 min)**, ok. 5100 dok./s |
| Szczyt RAM kontenera importu | **3,97 GiB** (limit 5,5 GiB) |
| Rozmiar indeksu | **2,9 GB** (`/data/releases/release-261220`) + 0,82 GB zrzutu do `prune` |
| Zgodność snapshotu z Photonem 1.3.0 | tak: import bez błędów mapowania, test dymny OK |
| Start `photon` do `healthy` | ok. 18 s; RAM w spoczynku ok. 0,4 GiB (limit 3 GiB, `-Xmx2g`) |
| `lang=pl` | działa: „Polska”, „województwo małopolskie” |
| Logowanie zapytań przez Photona (GEO-P24) | **nie**: `log4j2.xml` (root WARN), sprawdzone sentinelem w `docker/photon/test-isolation.sh` |
| `vm.max_map_count` (WSL2) | 262144, bez zmian na hoście |

Uwagi z importu:
- Photon ma wpisany na stałe **timeout 30 s** na żądanie bulk do osadzonego OpenSearch, a ponawia tylko odpowiedzi 429. Trzy pierwsze próby (sterta 2g/3g, `-j 2`/`-j 1`) przerwały się na `SocketTimeoutException` przy 1,7–7,25 mln dokumentów, kiedy inne prace jednocześnie mocno obciążały ten sam dysk USB (np. MySQL z testami). Czwarta próba przy spokojnym dysku przeszła. Wniosek: import uruchamiaj na spokojnym hoście, nie równolegle z testami ani buildami. Jeśli przerwie się na `SocketTimeoutException`, po prostu go powtórz: katalog wydania czyści się sam, a `current` się nie zmienia.
- Domyślne parametry importu to `PHOTON_IMPORT_HEAP=3g`, `PHOTON_IMPORT_THREADS=1` i `PHOTON_IMPORT_MEM_LIMIT=5632m`.
- JNA nie ładuje biblioteki natywnej, bo `/tmp` jest zamontowany jako `noexec`. To ostrzeżenie jest celowe i nieszkodliwe.

### 8.7. Przed pierwszym wdrożeniem prod: dane lokalizacji wydarzeń (G1-S12)

`EventLocationInputNormalizer` odrzuca od teraz kodem 422 nazwę miejsca dłuższą niż 255 znaków lub ze znakami sterującymi (w tym nowymi liniami) oraz współrzędne spoza zakresu, gdy żądanie zawiera `location`. Stare rekordy z takimi wartościami nie dałyby się edytować w kliencie, który zawsze wysyła `location`. Przed wdrożeniem uruchom w bazie `events`:

```sql
SELECT COUNT(*) AS events,
       SUM(CHAR_LENGTH(location_name) > 255)                     AS too_long,
       SUM(location_name REGEXP '[[:cntrl:]]')                   AS control_chars,
       SUM(ABS(location_lat) > 90 OR ABS(location_lon) > 180)    AS bad_coordinates
FROM event;
```

Wszystkie trzy liczniki muszą być równe 0. Jeśli tak nie jest, popraw dane jednorazowo przed wdrożeniem: przytnij nazwę do 255 znaków, zamień znaki sterujące na spacje, a złe współrzędne wyzeruj razem z nazwą. Zrób to po kopii zapasowej (krok 3.1, `mysqldump`). Na dev (2026-12-24) wszystkie liczniki są równe 0.

## 9. Aktualizacje na żywo: hub Mercure (L2)

### 9.1. Architektura i izolacja

- **Hub** (`mercure`, obraz `docker/mercure`, Mercure 1.1.10 na Caddy, AGPL-3.0 bez zmian w kodzie, K36): tylko sieci `live_edge` (z nginx) i `live_pub` (z `live-publisher`), obie `internal`, bez `ports:`. Uid 65534, `read_only`, `cap_drop: ALL`, transport `local`. Klienci łączą się wyłącznie przez nginx: `GET /.well-known/mercure?match=<temat>` (SSE).
- **Publikujący** (`live-publisher`, obraz notification, `messenger:consume live`): jedyny kontener z kluczem publikującego. Serwisy wysyłają koperty `LiveChange` przez AMQP (exchange `live`) dopiero po commicie; błąd publikacji nie psuje zapisu.
- **Token subskrybenta:** `POST /auth/live/token` (auth-php, jedyny kontener z kluczem subskrybenta). Web dostaje ciasteczko `__Host-mercure_access_token` (HttpOnly, Secure, SameSite=Strict, Path=/, 600 s), desktop i mobile (`X-Client-Type`) dostają token w body. Maks. 8 ważnych tokenów na użytkownika (D-L14), 10/min.
- **nginx** (`snippets/mercure-location.conf`): allowlista query (tylko `match=`, ≤ 16, jedyny escape `%2F`), allowlista nagłówków (do huba trafia tylko ciasteczko huba, nigdy `jwt_token`/`refresh_token`), bez buforowania, `limit_conn` 40 na IP i `live_total` 1600, `limit_req` 60/min na IP. Ciasteczko huba jest usuwane z żądań do PHP i SPA.
- **Budżet połączeń:** `worker_processes 2` × `worker_connections 4096`; strumień SSE zajmuje 2 połączenia nginx, więc 1600 strumieni to ok. 40% budżetu. Hub: `subscription_limits 1600 5 40` (łącznie, na token, na źródło).
- Pilnują tego: `docker/ci/check-prod-hardening.sh` (skład sieci, klucze, brak portów), `docker/mercure/check-config.sh` (zakazane dyrektywy, różnica prod/dev tylko w nazwie ciasteczka i w deweloperskim originie CORS `http://localhost:3000` dla `tauri dev`, którego prod nie może mieć), `docker/mercure/test-image.sh` (obraz), `docker/nginx/test-prod-conf.sh` (lokalizacja huba).

### 9.2. Obraz huba: digest z CI

`docker/mercure/Dockerfile` = upstream przypięty digestem + `apk upgrade`. Wynik zależy od daty budowania, więc ponowny build to inny obraz. Dlatego **produkcja uruchamia wyłącznie obraz przeskanowany, przypięty digestem** (L2-05):

1. **Z CI (domyślnie):** na `main` job `mercure` buduje obraz, sprawdza go (`check-config.sh`, `test-image.sh`, Trivy) i przekazuje jako artefakt. Job `mercure-publish` (jedyny z `packages: write`, nigdy dla PR) sprawdza, że to ten sam image id, wypycha go do `ghcr.io/<owner>/mydashboard-mercure:<sha>`, skanuje Trivy jeszcze raz **po digeście w rejestrze** i zapisuje w podsumowaniu `MERCURE_IMAGE=ghcr.io/…@sha256:…`. Tę wartość wpisujesz do `.env.prod`.
2. **Obraz spoza CI** (np. zbudowany na hoście, inny rejestr) albo digest z CI po czerwonym skanie tygodniowym: przed `up` uruchom na hoście `docker/mercure/verify-image.sh "$MERCURE_IMAGE"`. Skrypt odrzuca referencję bez `@sha256:`, uruchamia `test-image.sh` (prod Caddyfile) i Trivy z tym samym progiem co CI. Bez `RESULT: … verified` nie wdrażaj.

```bash
# .env.prod
MERCURE_IMAGE=ghcr.io/<owner>/mydashboard-mercure@sha256:<digest z podsumowania mercure-publish>
docker/mercure/verify-image.sh "$MERCURE_IMAGE"   # obowiązkowo dla obrazu spoza CI, zalecane zawsze
```

Pakiet GHCR jest domyślnie prywatny: host wdrożeniowy potrzebuje tokenu tylko do odczytu (`read:packages`), trzymanego jak inne sekrety.

Co tydzień `.github/workflows/mercure-scan.yml` przebudowuje obraz i skanuje go Trivy (blokuje na naprawialnych CRITICAL/HIGH). Czerwony skan = przebuduj obraz w CI, wdroż nowy digest albo podnieś bazę w Dockerfile. Docelowo (L1P-05): obraz `scratch`/distroless z samą statyczną binarką `caddy`, healthcheck poza kontenerem.

### 9.3. Klucze (D-L5 b)

Dwie osobne pary EC P-256 (ES256), nigdy klucz access-JWT:

```bash
install -d -m 700 secrets/mercure
for k in subscriber publisher; do
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "secrets/mercure/$k.key"
  openssl pkey -in "secrets/mercure/$k.key" -pubout -out "secrets/mercure/$k.pub"
done
# Prywatne czyta PHP (www-data, uid 82), publiczne hub (uid 65534).
chown 82:82 secrets/mercure/*.key && chmod 0400 secrets/mercure/*.key
chmod 0444 secrets/mercure/*.pub
```

- `subscriber.key` tylko w `auth-php`, `publisher.key` tylko w `live-publisher`, hub dostaje wyłącznie `*.pub` (sekrety `mercure_*`, ścieżki `MERCURE_*_FILE` w `.env.example`).
- `MERCURE_ISSUER` (np. `https://auth.example.com`) i `MERCURE_RESOURCE_IDENTIFIER` (`https://<app>/.well-known/mercure`) nie mają wartości domyślnych w prod. Muszą być takie same w auth, publikującym i hubie.
- Dev: klucze generuje `backend/docker/php/entrypoint-dev.sh` (`MERCURE_KEY_ROLE`) we własnych wolumenach. L2-07: każdy klucz publiczny ma osobny wolumen (`mercure_subscriber_public` zapisuje tylko auth-php, `mercure_publisher_public` tylko live-publisher), hub montuje oba tylko do odczytu jako pojedyncze pliki (`volume.subpath`), więc żaden z właścicieli nie podmieni klucza drugiego. Stary wspólny wolumen `mercure_public` nie jest używany. Hub czyta plik przy starcie, więc po regeneracji klucza w dev odtwórz `mercure`.

**Rotacja klucza subskrybenta (planowa), przez drugi `issuer`:**
1. Wygeneruj nową parę i zamontuj nowy klucz publiczny w hubie jako drugi sekret.
2. Dodaj w `docker/mercure/Caddyfile` drugi blok `issuer https://auth.example.com/k2 { … subscriber { jwt {file./run/secrets/mercure_subscriber_pub_k2} ES256 } }` (ten sam `publisher`) i przebuduj lub zrestartuj hub. Otwarte strumienie się zerwą, klienci połączą się ponownie (catch-up przez API).
3. Przełącz auth na nowy klucz i `MERCURE_ISSUER=https://auth.example.com/k2`.
4. Odczekaj ≥ 600 s (TTL tokenu) + 60 s, usuń stary blok i stary sekret, zrestartuj hub.

**Kompromitacja klucza:** usuń blok `issuer` z tym kluczem (albo podmień klucz) i **zrestartuj hub**. Hub nie ma listy odwołań. Restart zamyka wszystkie strumienie i od razu unieważnia tokeny podpisane starym kluczem. Klucz publikującego rotuje się tak samo, ale bez okna: publikujący odnawia token co ≤ 60 s.

> Wariant z dwoma blokami `issuer` nie był uruchomiony w PoC (P6 testował JWKS). Przed pierwszą rotacją przećwicz go na dev.

### 9.4. K33: dezaktywacja konta (SR-L19)

- `DELETE /auth/users/{id}` unieważnia refresh tokeny i w **tej samej transakcji** zapisuje wiersz outboxa `user_deactivation_outbox` (L2-04). Zaraz po commicie auth publikuje `UserDeactivated{userId, at}` (exchange fanout `user_events`) i usuwa wiersz. `at` = chwila dezaktywacji + 2 s (L2-14: refresh, który sprawdził status przed commitem, nie wyda tokenu z `iat > at`).
- **Broker niedostępny:** dezaktywacja i tak przechodzi (refresh i logowanie już odrzucone). Wiersz zostaje, a `auth-scheduler` co 30 s (`app:relay-user-deactivations`) ponawia wysyłkę z backoffem 10 s → 300 s, zawsze z pierwotnym `at` (ponowienie po reaktywacji nie unieważni nowej sesji). Każda nieudana próba to ERROR `user_deactivated_publish_failed`, wysyłka po opóźnieniu to WARNING `user_deactivated_published_late`. Ręcznie: `dc exec auth-scheduler php bin/console app:relay-user-deactivations` wypisuje `sent= failed= pending= oldest_age_s=`. Dopóki wiersz czeka, stary access JWT działa w pozostałych serwisach najdłużej do `JWT_TOKEN_TTL`.
- Auth deklaruje kolejki wszystkich konsumentów (`user_events.dashboard|events|notification|translation`), więc nic nie ginie przed pierwszym startem workera.
- dashboard, events, notification i **translation** (L2-03) zapisują użytkownika w tabeli `revoked_user` (worker: `dashboard-scheduler`, `events-scheduler`, `notification-worker`, `translation-worker`) i odrzucają (401) każdy jego access JWT z `iat ≤ at`. W translation dotyczy to także zapisów `/translation/admin/translations` i dziennika `/translation/admin/security-log` (`platform.manage`). Pomiar na dev: 401 po ok. 2 s. Auth odrzuca nieaktywne konto sam (`UserChecker`).
- Konsumenci odrzucają `at` dalej niż 300 s w przyszłości (L2-02, ERROR `user_deactivated_rejected` z `reason: future_at`): taki komunikat zablokowałby konto na zawsze. Przy takim wpisie sprawdź zegar hosta auth i to, kto ma dostęp do brokera.
- **Fail closed:** bez tabeli `revoked_user` każde uwierzytelnione żądanie serwisu kończy się 500 (L2-14). Dlatego migracje przed kodem (3.2, `deploy_service`), także dla translation.
- Kanał live: token huba wydany przed dezaktywacją działa do `exp` (≤ 600 s, L2-08). Niesie tylko metadane bez treści, a nowego tokenu auth już nie wyda (401).

### 9.4a. RabbitMQ: osobni użytkownicy per serwis (plan, L2-02)

Dziś wszystkie serwisy łączą się jednym użytkownikiem (`RABBITMQ_DEFAULT_USER`, tag `administrator`), więc każdy przejęty kontener PHP może nadać `UserDeactivated` albo `LiveChange`. Skutki ogranicza walidacja po stronie konsumenta (górna granica `at`, allowlista klas i koperty), ale docelowo uprawnienia brokera mają wynikać z roli:

| Użytkownik (kontenery) | Publikuje (write) | Czyta (read) |
|---|---|---|
| `auth` (auth-php, auth-scheduler) | exchange `user_events`, `messages`, `live` | nic |
| `dashboard`, `events` (php + scheduler) | `messages`, `live` | kolejka `user_events.<svc>` |
| `notification` (php + worker) | `live` | `messages`, `user_events.notification` |
| `translation` (translation-worker) | nic | `user_events.translation` |
| `live` (live-publisher) | nic | kolejka exchange `live` |

Publikować `UserDeactivated` może więc tylko auth, a czytać `live` tylko live-publisher. Bez tagu `administrator` (osobny użytkownik do zarządzania), `configure` tylko na własne kolejki. Wdrożenie: plik `definitions.json` (`load_definitions`) z hasłami w sekretach, osobne DSN per kontener w `.env.prod` i dev, potem odtworzenie wszystkich kontenerów z brokerem. Nie zrobione w L2-fix, bo wymaga nowych sekretów w `.env` każdego dewelopera i odtworzenia całego stosu; zadanie w backlogu przed pierwszym wdrożeniem L2 na produkcję.

### 9.5. Wdrożenie i weryfikacja

- Kolejność (3.2): notification + `notification-worker` + `live-publisher`, potem `mercure`, dalej pozostałe serwisy i na końcu nginx. Migracje L2 są addytywne: kolumny `version` (dashboard, events), tabela `revoked_user` (dashboard, events, notification, translation) i `user_deactivation_outbox` (auth).
- Po wdrożeniu:
  - `GET https://<app>/.well-known/mercure?match=%2Fu%2Fx` bez tokenu zwraca 401, a `?topic=x` zwraca 400;
  - `POST https://<app>/auth/live/token` z sesją web zwraca 200 i `Set-Cookie: __Host-mercure_access_token`;
  - `rabbitmqctl list_queues` pokazuje kolejki `live` i `user_events.*`, a obie mają 0 zaległych wiadomości.
- Dev: `docker/mercure-poc/tools/dev-smoke.sh` (prawdziwy stos: tokeny, dostarczenie, heartbeat, limity, allowlista query).

### 9.6. Monitoring i limity

- Alarmy:
  - nginx `worker_connections are not enough`;
  - 429 z `limit_conn live_total` (zajętość > 80%);
  - błędy upstreamu `mercure` w logu nginx;
  - `live_publish_dropped`/`live_publish_rejected` w `live-publisher` i `live_change_dispatch_failed` w serwisach;
  - `user_deactivated_publish_failed` w auth (broker niedostępny przy dezaktywacji; outbox ponawia, 9.4) oraz `pending > 0` z `oldest_age_s > 60` w `app:relay-user-deactivations`;
  - `user_deactivated_rejected` z `reason: future_at` w dowolnym serwisie (L2-02).
- Logi huba są na poziomie WARN, bo na INFO hub loguje każdego subskrybenta z tematami. Nawet WARN/ERROR mogą zawierać pseudonimowe identyfikatory (L1P-07), więc retencja jak logi gatewaya, bez wysyłki na zewnątrz bez maskowania.
- `trusted_proxies` ufa podsieci `live_edge` (`LIVE_EDGE_SUBNET`, domyślnie `/29`). `/30` nie wystarcza, bo Docker zajmuje adres bramy. Skład sieci pilnuje CI. Za load balancerem limit na źródło jest tak dobry jak konfiguracja `real_ip` (7.1).
- `Last-Event-ID` nie dociera do huba (D-L4, L2-09): nginx go nie przekazuje, a `last_event_id=` w query to 400. Historii nie ma, klient po każdym połączeniu robi catch-up przez API i deduplikuje po `eventId`/`version`.
- Access log nginx redaguje query huba i geokodera także przy zakodowanej ścieżce (L2-01: `$uri` po normalizacji, `snippets/geocode-log.conf`).
