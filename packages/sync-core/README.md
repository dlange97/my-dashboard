# @mydashboard/sync-core

Wspólny rdzeń synchronizacji offline checklist (kontrakt C0) dla web, mobile i desktopu.
Czysty TypeScript: bez DOM, React i zależności npm. Platformę podłącza się przez porty z `src/types.ts`:
`StoragePort`, `TransportPort`, `ClockPort`, `RandomPort`, `LockPort`, `ConnectivityPort`, `SessionPort`.

Zawartość:
- `queue.ts`: kolejka operacji (UUID v7, `deviceId`, `seq`, `expected` per pole), scalanie wg C0 4.2, limit 5000.
- `batch.ts`: paczki do 200 operacji i 256 KiB.
- `engine.ts`: `SyncEngine` dla jednej pary użytkownik + instancja: single-flight, blokada między kartami,
  sprawdzenie sesji i `disposed` po każdym `await` (nic nie jest zapisywane po wylogowaniu), `stop()` przed wymazaniem,
  backoff (2, 4, 8, 16, 30 s, `retryAfter`), kursor zmian, `resetRequired`, łączność tylko jako wskazówka.
- `registry.ts`: osobny silnik i kolejka na każdą instancję; przełączenie instancji niczego nie kasuje.
- `policy.ts`, `lifecycle.ts`: polityka końca sesji (P5/D8, zależna od typu klienta `web`/`token`) i lokalny okres
  ważności `min(30 dni, TTL sesji)`. Magazyn może zamykać wymazane zakresy (`ScopeClosedError`); ponownie otwiera je tylko platforma przy logowaniu (web: `openSession`), nigdy silnik (N7). Wygaśnięcie zachowanej kolejki liczy się od `min(najstarsza operacja, queueKeptSince)` z monotonicznym `clockHighWater`, więc cofnięty zegar go nie przedłuża (N2). Zegar całkowicie zatrzymany na urządzeniu offline to znane ograniczenie (brak innego źródła czasu).
- `memoryStorage.ts`: magazyn w pamięci (bez zgody „to moje urządzenie” i w testach).

## Jak jest podłączony do weba

Bez npm workspaces (front ma własny `package-lock.json`):
- `frontend/vite.config.js`: alias `@mydashboard/sync-core` → `../packages/sync-core/src/index.ts`,
  `server.fs.allow` obejmuje ten katalog, Vitest uruchamia też `src/**/*.test.ts` stąd.
- Dev: `docker-compose.yml` montuje `./packages` w kontenerze frontend jako `/packages` (tylko do odczytu).
- Prod: `frontend/Dockerfile` kopiuje katalog z nazwanego kontekstu `packages`
  (`additional_contexts` w `docker-compose.prod.yml`, `build-contexts` w CI).
- Typy: `npm run typecheck:sync-core` (w katalogu `frontend/`, krok w CI).

Implementacje portów dla weba: `frontend/src/offline/` (`encryptedStorage.js`, `syncTransport.js`, `webSync.js`).
