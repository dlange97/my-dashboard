# MyDashboard: release notes (2026-12-26)

Duże wydanie: nowe funkcje (checklisty, aplikacja desktopowa, tryb offline, zmiany na żywo, integracje AI), przebudowany interfejs i utwardzone bezpieczeństwo.

## Przed aktualizacją

- **Wszyscy muszą zalogować się ponownie** (nowy mechanizm sesji).
- Są nowe zmienne w `.env`, nowe usługi w compose (hub Mercure, Photon) i nowe migracje. Kolejność i kroki: [deploy.md](deploy.md).
- Przy pierwszym wdrożeniu trzeba uzupełnić instancje w istniejących danych (deploy.md, 3.3).
- Zrób kopię baz przed migracjami.

## Nowości

- **Checklisty:** szablony wielokrotnego użytku, przebiegi z historią, udostępnianie. Web, desktop i mobile, także offline z synchronizacją.
- **Aplikacja desktopowa** (Windows, Tauri 2): [desktop.md](desktop.md). Instalator nie jest podpisany, więc SmartScreen pokaże ostrzeżenie.
- **PWA i offline w przeglądarce:** instalacja aplikacji i jawna zgoda na zapis danych na urządzeniu (strona „To urządzenie”): [pwa.md](pwa.md).
- **Zmiany na żywo:** zmiany innych osób i urządzeń pojawiają się bez odświeżania (web, desktop, mobile). Przy edycji tego samego elementu pojawia się pasek „Zmienione przez X: wczytaj”.
- **Lista zakupów:** automatyczne dopasowanie kategorii, grupowanie i zmiana kolejności kategorii.
- **Kosz:** usunięte notatki, zadania, listy zakupów i wydarzenia można przywrócić przez 30 dni.
- **Mapa:** osobna pozycja w menu, na cały ekran.
- **Wyszukiwanie adresów** przez własny serwer (Photon), bez wysyłania zapytań użytkowników do zewnętrznych usług.
- **Integracje AI:** w ustawieniach można dodać klucze Gemini, ChatGPT i Claude. Funkcje AI jeszcze z nich nie korzystają.
- **Mobile:** edytor notatek z formatowaniem, kosz z „Cofnij”, odhaczanie produktów, wybór instancji.

## Zmiany

- Nowy układ aplikacji web: pasek boczny, przełącznik instancji, powiadomienia, motyw jasny, ciemny i systemowy.
- Nowe uprawnienia: `notes.view`, `notes.manage`, `wish.view`, `integrations.manage`, `platform.manage` i uprawnienia checklist.
- Odhaczanie produktów wystarczy z `shopping.view`.
- Wniosek o dostęp trafia do instancji z subdomeny.
- Mapa w aplikacji Android używa OpenStreetMap zamiast Google Maps.
- API: błędy w formacie RFC 7807, opcjonalna paginacja, specyfikacja w `docs/openapi`.
- Symfony 7.4 LTS we wszystkich serwisach.

## Bezpieczeństwo

- Krótki token dostępu (15 min) i rotowany refresh token.
- Dane rozdzielone między instancjami.
- Dezaktywacja konta wylogowuje wszystkie urządzenia.
- Poprawki po audycie (limity żądań za proxy, CORS, hartowanie kontenerów, kolejka bez `unserialize`, szyfrowanie kluczy AI).
- Sanityzacja HTML notatek po stronie serwera.

## Znane ograniczenia

- Nie testowano ręcznie na telefonach (iOS, Android) ani w pełnym przeglądzie w przeglądarce i aplikacji desktopowej.
- iOS: odbieranie zmian na żywo nie jest sprawdzone.
- Mobile: notatki z blokiem kodu lub linią poziomą są tylko do odczytu.
- Mobile: brak pozycji użytkownika na mapie.
- Przed produkcją trzeba wykonać warunki wstępne z [deploy.md](deploy.md), w tym skonfigurować prawdziwego dostawcę e-mail.

## Wdrożenie w chmurze

Porównanie AWS i GCP z kosztami: [wdrozenie-aws-gcp.md](wdrozenie-aws-gcp.md).
