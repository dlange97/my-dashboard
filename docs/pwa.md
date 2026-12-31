# PWA web: service worker, aktualizacje, wyłącznik awaryjny (F7a)

Dotyczy obrazu `mydashboard/frontend` (`frontend/Dockerfile`, `target: prod`). W trybie dev (Vite, HMR)
service worker nie jest budowany ani rejestrowany. Build desktopowy (`--mode desktop`) też go nie ma.

## 1. Co robi service worker

- Plik `/sw.js` (generuje `vite-plugin-pwa` 2.0.0, Workbox `generateSW`, konfiguracja `frontend/pwa.config.js`).
- Precache wyłącznie zasobów statycznych z builda: `assets/*`, `index.html`, ikony, `manifest.webmanifest`.
- Kod jest podzielony (`src/app/lazyChunk.js`): strony, powłoka po zalogowaniu, kalendarz pulpitu, edytor notatek i słowniki
  `src/i18n/fallback.*.json` to osobne pliki. Wszystkie są w precache, więc działają offline.
- Stara karta po wydaniu nowej wersji może nie znaleźć swojego pliku (404). `ChunkBoundary` pokazuje wtedy komunikat
  z przyciskiem „Odśwież”, nigdy nie przeładowuje sam: zapisuje szkice, pyta przy niezapisanych zmianach i wysyła kolejkę.
- **Brak `runtimeCaching`**: odpowiedzi API (`/auth`, `/dashboard`, `/events`, `/notification`, `/translation`)
  nigdy nie trafiają do Cache Storage. SW nie wysyła żadnych żądań do API, w tym refresh tokena (SR-C31).
- Nawigacje do `/auth`, `/dashboard`, `/notification`, `/translation`, `/api` nie dostają powłoki SPA
  (`navigateFallbackDenylist`). `/events/...` to także trasy SPA, więc nawigacja tam dostaje `index.html`;
  żądania `fetch` do API nie są nawigacjami i idą zawsze do sieci.
- `skipWaiting: false`, `clientsClaim: false`: nowa wersja czeka, aż użytkownik kliknie „Odśwież” w toaście
  (SR-C32, U2). Przy niezapisanych zmianach aplikacja pyta przed przeładowaniem.
- Rejestracja: `src/pwa/serviceWorker.js`, `register("/sw.js", { scope: "/", updateViaCache: "none" })`,
  sprawdzanie aktualizacji przy powrocie do karty i co godzinę.

Nagłówki (sprawdza `docker/nginx/test-prod-conf.sh`, faza 4):

| Ścieżka | Cache-Control | Content-Type |
|---|---|---|
| `/sw.js` | `no-cache` | `text/javascript` (brak pliku = 404, nigdy `index.html`) |
| `/manifest.webmanifest` | `no-cache` | `application/manifest+json` |
| `/assets/*` | `public, max-age=31536000, immutable` | wg typu |
| `/` i trasy SPA | `no-cache` | `text/html` |

CSP SPA (`frontend/docker/csp-hash.mjs`) ma `worker-src 'self'` i `manifest-src 'self'`.
`Service-Worker-Allowed` nie jest potrzebny (SW leży w katalogu głównym, zakres `/`).

## 2. Wyłącznik awaryjny (kill switch)

Gdy wydany SW jest wadliwy (np. serwuje złą wersję i użytkownicy nie mogą się zaktualizować):

```bash
APP_PWA_KILL_SWITCH=1 dc build frontend && dc up -d --no-deps frontend
```

Build z `APP_PWA_KILL_SWITCH=1` wyłącza Workbox (bez manifestu i precache) i publikuje własny `sw.js`
(`KILL_SWITCH_SW` w `frontend/pwa.config.js`). Przy aktywacji, w `event.waitUntil`, ten worker kolejno usuwa
wszystkie cache, wyrejestrowuje się i przeładowuje otwarte karty. To jedyny przypadek przeładowania bez pytania.
Strona w tym buildzie nie rejestruje SW, tylko usuwa istniejące rejestracje. Dzięki `no-cache`
i `updateViaCache: "none"` przeglądarki pobierają nowy `sw.js` przy następnej nawigacji lub sprawdzeniu aktualizacji.

Wyłącznik trzymaj włączony co najmniej kilka dni, potem wydaj normalny build z poprawką.

## 3. Minimalna wersja klienta

- Wersja klienta: `APP_VERSION` (argument builda) albo `version` z `frontend/package.json`.
  Format `MAJOR.MINOR.PATCH`.
- Klient wysyła `X-Client-Version` w żądaniach synchronizacji checklist.
- Serwer może zwracać w **dowolnej** odpowiedzi API nagłówek `X-Min-Client-Version: MAJOR.MINOR.PATCH`.
  Jeśli wersja klienta jest niższa, aplikacja pokazuje stały baner „Odśwież” (bez automatycznego przeładowania),
  wymusza sprawdzenie aktualizacji SW i wstrzymuje synchronizację checklist. Wartość tylko rośnie w obrębie
  karty; nieprawidłowa jest ignorowana.
- Endpointy synchronizacji mogą odrzucić zbyt starego klienta kodem `426` z problemem
  `{"code": "client_outdated", "minClientVersion": "1.4.0"}`. Kolejka lokalna jest zachowana.
- Desktop (inny origin): backend musi dodać `X-Min-Client-Version` do `Access-Control-Expose-Headers`.

## 4. Lokalny magazyn offline

Dane checklist offline: `src/offline/` (IndexedDB szyfrowane AES-GCM, klucz `CryptoKey` non-extractable per
użytkownik i instancję). Zapis trwały tylko po opcji „to moje urządzenie”. Wylogowanie usuwa klucze, a potem dane.
Kod logiki synchronizacji: `packages/sync-core` (patrz jego README).

Kolejność i zabezpieczenia wymazywania (przegląd F7a, 2026-12-24):
- Każde wymazanie (wylogowanie, wymuszone wylogowanie, 403 instancji, wyłączenie „to moje urządzenie”) najpierw
  zapisuje synchronicznie znacznik `dashboard_offline_wipe_pending` w `localStorage`, potem zatrzymuje silniki
  synchronizacji (`attachSync`, czekanie na trwający cykl najwyżej 2 s), a dopiero potem usuwa dane.
  Przerwane wymazanie kończy się przy następnym starcie (`completePendingWipe`, przed `/auth/me`).
  Dopóki znacznik jest ustawiony, magazyn działa tylko w pamięci.
- Po wymazaniu magazyn jest „zamknięty”: nie tworzy kluczy i odrzuca zapisy (`ScopeClosedError`) aż do nowej
  sesji, którą otwiera tylko logowanie (`EncryptedIdbStorage.openSession` w `offlineData.onSignedIn`). Silnik
  synchronizacji niczego nie otwiera ponownie (N7). Zapis, który trwał w chwili wymazania, jest odrzucany przez
  kontrolę generacji tuż przed transakcją.
- Między kartami (N1, F7b): każde wymazanie podbija synchronicznie wspólną epokę `dashboard_offline_wipe_epoch`
  (`{c, all, scopes}`). Magazyn każdej karty sprawdza ją przed każdym zapisem i przed utworzeniem klucza, więc
  wymazanie w karcie A zamyka kartę B od razu, bez czekania na BroadcastChannel. Zdarzenie `storage` (epoka,
  znacznik wymazania, flaga „to moje urządzenie”) zatrzymuje silniki karty B. `versionchange` (inna karta usuwa
  bazy) zamyka połączenie i sesję celowo (N6). Sesja silnika (`webSession`) zwraca `null`, gdy w `localStorage`
  nie ma `dashboard_user`.
- Znacznik wymazania ma limit (N3): najwyżej 32 zadania i 4 KB, duplikaty są scalane, a przekroczenie zamienia go
  w jedno „usuń wszystko”. Start aplikacji ma stały koszt.
- „To moje urządzenie” (S05): włączenie i wyłączenie tylko ze strony „To urządzenie” (`/device`, menu konta).
  Domyślnie wyłączone. Zgoda to rekord obok kluczy w `mydashboard-offline-keys`, zapisywany wyłącznie przez
  `enableTrustedDevice`; flaga w `localStorage` bez rekordu (albo rekord bez flagi) oznacza niezgodność:
  wszystko trwałe jest usuwane, karta działa w pamięci. Wyłączenie to crypto-shredding (klucz, dane, zgoda) z
  liczbą utraconych zmian. Wylogowanie i wymuszone wymazanie (`wipe_all`) usuwają też zgodę.
- Wylogowanie usuwa bazy `mydashboard-offline*` niezależnie od znacznika `dashboard_offline_store`
  (`indexedDB.databases()` albo stała lista nazw).
- `refresh_missing` zachowuje zaszyfrowaną kolejkę tylko wtedy, gdy ciasteczko zniknęło w chwili swojego
  wygaśnięcia: `now >= refreshExpiresAt - 1 h`. `refreshExpiresAt` pochodzi z odpowiedzi logowania i refresh.
  Brak pola oznacza wymazanie. Klienci tokenowi (mobile, desktop) przy `refresh_missing` zawsze wymazują.

Poprawki po przeglądzie F7b/F8 (krok 2, 2026-12-24):
- Epoka wymazań (F1) nie ma integralności (ten sam origin może ją zmienić), więc każda wątpliwość zamyka sesję:
  brak klucza, wartość nieparsowalna, dłuższa niż 4 KB, `c < 1`, `all` poza `[0, c]`, ponad 64 zakresy albo `c`
  dalej niż dobę w przyszłości (STRICT). Sesja otwiera się tylko przy niezerowej epoce i zamyka, gdy `c < at`
  albo `all > at`. Logowanie przy brakującej lub STRICT epoce zapisuje nową z `all = c`, więc nie otwiera
  ponownie sesji innych kart. Epoka jest parsowana raz na zmianę wartości (cache po surowym tekście). Gdy zapis
  epoki albo znacznika do `localStorage` się nie uda (np. quota), karta przechodzi w tryb „degraded”: zamyka
  sesję trwałą, wysyła `offline-wipe` przez BroadcastChannel `mydashboard-offline`, a kolejne wymazania
  eskalują do „usuń wszystko”. `idb.js` reaguje też na `onclose`.
- `maintenance(fn)` (F2) daje funkcji uchwyt z uprawnieniem (capability): odczyty, usuwanie, `setMeta` tylko dla
  istniejących kluczy, sprawdzenie i usunięcie zgody. `putOperations`/`putRecords` są odrzucane, klucze nie są
  tworzone. Uprawnienie wygasa po zakończeniu `fn`.
- `enableTrustedDevice` (F3) wymaga: `onSignedIn` w tej karcie dla tego samego użytkownika, `dashboard_user`
  równego `userId` i braku wymazania od zalogowania (sprawdzane przed, w trakcie i po zapisie zgody). Alias
  `setTrustedDevice` usunięty. Włączenie przenosi kolejkę z pamięci do zaszyfrowanego magazynu jedną transakcją
  (`importScope`, O-2); błąd cofa zgodę i dane trwałe, pamięć zostaje nietknięta.
- Ograniczenia ochrony zgody (I-1): S05 chroni przed cichym włączeniem trybu trwałego bez interfejsu
  (np. błąd lub inna karta), nie przed XSS. Skrypt w tym samym originie może wywołać `enableTrustedDevice` jak
  użytkownik; przed XSS chroni CSP i sanityzacja.
- Crypto-shredding jest logiczny, nie forensyczny (I-3): usuwamy rekord z kluczem i bazy, ale przeglądarka
  przechowuje IndexedDB w LevelDB (Chromium) lub SQLite (Firefox, Safari) i fizycznie nadpisuje strony dopiero
  przy kompakcji. Klucz non-extractable nie jest dostępny dla JS, ale jego zserializowana postać może przez pewien
  czas zostać na dysku razem z szyfrogramem. Przed analizą dysku urządzenia chroni szyfrowanie dysku systemu,
  nie aplikacja. Mówią to wskazówki na `/device` (`device.trusted.tips.body`, G6).
- Interfejs U3: `/device` (ostrzeżenie nad przełącznikiem, `aria-disabled`, stały region `role="status"`, dialogi
  włączenia i wyłączenia z postępem `sent/total` z `SyncRegistry.flush`, sekcja „Aplikacja”, komunikat o zgodzie
  zmienionej w innej karcie). `storage.persist()` jest wołane w kliknięciu; `false` daje ostrzeżenie. Przy
  niewysłanych zmianach w pamięci `beforeunload` pyta przed zamknięciem karty. Wpis „To urządzenie” i sekcja
  „Aplikacja” są ukryte przy `VITE_PLATFORM=desktop`. Karta `OfflineWorkCard` (indeks checklist) jest gotowa, ale
  jeszcze niezamontowana.

Poprawki po ponownym przeglądzie (krok 3, 2026-12-24):
- G1: sygnał `offline-wipe` z kanału oznacza kartę jako nieaktualną (`signedInAt = null`, `degraded`) i czyści jej
  pamięć. Zgody nie da się włączyć do ponownego logowania w tej karcie. Podrobiony sygnał kosztuje więc tylko
  ponowne logowanie w tej karcie, dane trwałe zostają.
- G2: `sessionStillValid` porównuje `dashboard_user.id` z `userId`; nieczytelny wpis = odmowa.
- G3: w trakcie niedokończonego wymazania użytkownik ze zgodą dostaje port zamknięty: odczyty puste, zapisy
  `ScopeClosedError`. Bez zgody zapisy dalej trafiają do pamięci.
- G5: przepełnienie epoki (64 zakresy lub 4 KB) usuwa NAJSTARSZE wpisy i podnosi `all` do najnowszego usuniętego.
  Zamykają się tylko sesje otwarte przed tym wymazaniem. Karta, która wymazuje, widziała wszystkie te wymazania:
  przenosi swoją sesję na nowe `c` i zamyka u siebie dotknięte zakresy (`rebaseSession`). Kompromis: inna karta
  otwarta przed usuniętym wpisem zamyka się w całości (fail closed), nawet jeśli dotyczył innej instancji.
- G6: teksty: usunięcie po 30 dniach bez synchronizacji przy następnym otwarciu (`min(30 dni, TTL sesji)`), po
  wygaśnięciu sesji niewysłane zmiany zostają do 30 dni, usunięcie jest logiczne (dane mogą chwilę zostać na dysku).
- G7 / D1-07: w aplikacji desktopowej (`IS_DESKTOP` albo `VITE_PLATFORM=desktop`) `offlineData` działa jako klient
  tokenowy (`clientType: "token"`): bez IndexedDB (`durableSupported = false`), `enableTrustedDevice` zwraca
  `false`, `refresh_missing` zawsze wymazuje. `/device` przekierowuje na pulpit. Magazyn trwały desktopu będzie w
  Rust (D2).
- Dialog: nagłówek okna to `<div>`, nie `<header>` (podwójny landmark `banner`).
- Testy: `configure({ asyncUtilTimeout: 5000 })` w `src/test/setup.js`.

## 5. Sprawdzenie zbudowanego service workera

`npm run check:sw` (po `npm run build`, krok w CI) uruchamia `dist/sw.js` w piaskownicy Node i sprawdza:
precache bez ścieżek API, komunikat `CACHE_URLS` z adresami API (obsługa Workboxa, nie da się jej wyłączyć
w `generateSW`) niczego nie zapisuje, `fetch` i nawigacje do API idą do sieci, trasy SPA dostają powłokę
z precache, a worker nie wywołuje refresh i nie wysyła `credentials: include`. Od F7b (N4) sprawdza też, że
`pwa.config.js` nie ma reguł `runtimeCaching`, a wygenerowane adresy API, pliki spoza precache i żądania do innych
domen nie dostają odpowiedzi od workera. Sprawdza też, że każdy plik JS i CSS builda jest w precache, a kod startowy
nie zawiera słowników ani edytora notatek. Nie zastępuje to testu
w prawdziwych przeglądarkach.

## 6. Checklisty na webie (C-web, 2026-12-24)
- `ChecklistsProvider` (w `AppShell`) tworzy jeden `SyncRegistry` na zalogowanego użytkownika (`createChecklistSync`) i silnik na aktywną instancję. Przełączenie instancji nie kasuje kolejek (C37).
- Widok to rekordy serwera z `StoragePort` plus kolejka nałożona na wierzch (`checklists/model.js`). Odrzucona lub konfliktowa operacja wypada z kolejki, a widok sam wraca do stanu serwera.
- Konflikty i odrzucenia trafiają na lokalną listę „Wymaga uwagi” w meta zakresu (najwyżej 50 wpisów, do 30 dni). Nie wracają do kolejki.
- „Cofnij” (8 s) zabiera z kolejki operację, która jeszcze nie wyszła. Wysłane operacje cofa się operacją odwrotną.
- Polling co 60 s działa tylko przy otwartym ekranie checklist i widocznej karcie.
- Wszystkie teksty to zwykły tekst (C30), bez HTML.

### Poprawki po przeglądzie C-web (krok 4, 2026-12-24)
- **C37:** silnik, dane i lista „Wymaga uwagi” są związane z zakresem. Zaraz po przełączeniu instancji widok jest pusty, a zapisy zwracają `null`, dopóki silnik nowej instancji nie jest gotowy.
- **„Wymaga uwagi”:** lista przechowuje tylko pola potrzebne do tekstu (`currentState` i `currentStatus`, bez kopii rekordu z serwera).
  - `keep_queue` usuwa ją razem z kopią danych (`APP_SCOPE_META`, `applySessionEnd(..., { dropMeta })`).
  - `access_revoked` czyści ją w każdej instancji, także nieaktywnej.
- **`current`:** to koperta serwera `{entityType, entityId, version, data, rootId}`. Rekord zapisuje się pod `rootId` z serwera, nigdy z operacji klienta.
- **`deferred`:**
  - backoff 1, 2, 4… s, najwyżej 60 s, z jitterem;
  - następna paczka ma najwyżej tyle operacji, ile serwer ostatnio przetworzył;
  - po 20 takich rundach z rzędu silnik czeka na kolejne żądanie, a status ma `reason: "deferred"`.
- **Pull:** jeden cykl czyta najwyżej 20 stron. Reszta przychodzi w następnym cyklu.
- **„Cofnij”:** działa przez `SyncEngine.withdraw()`, które odmawia, gdy operacja jest w paczce w drodze. Wtedy aplikacja wysyła operację odwrotną (dla kosza szablonu: przywrócenie przez REST po synchronizacji).
- **REST checklist i `users/options` z okna udostępniania:** jawnie przekazują `scope.instanceId` (`requireInstance` plus kontrola zgodności, tak jak w F6b).
