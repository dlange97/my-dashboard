# MyDashboard: release notes (2026-12-26)

Aplikacja jest przeznaczona dla małej grupy (2–5 osób). Duże wydanie: nowe funkcje (checklisty, aplikacja desktopowa, tryb offline, zmiany na żywo, integracje AI), przebudowany interfejs i utwardzone bezpieczeństwo.

## Przed aktualizacją

- **Wszyscy muszą zalogować się ponownie** (nowy mechanizm sesji).
- Są nowe zmienne w `.env`, nowe usługi w compose (hub Mercure) i nowe migracje.
- **Ustaw `GEOCODING_OPERATOR_CONTACT`** (e-mail albo URL operatora; trafia do User-Agent zapytań do Nominatim). Kolejność i kroki: [deploy.md](deploy.md).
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
- **Wyszukiwanie adresów** po Enter albo przycisku, przez nasze proxy do publicznego Nominatim (OpenStreetMap). Treść zapytania trafia do OSM z adresem serwera.
- **Integracje AI:** w ustawieniach można dodać klucze Gemini, ChatGPT i Claude. Funkcje AI jeszcze z nich nie korzystają.
- **Mobile:** edytor notatek z formatowaniem, kosz z „Cofnij”, odhaczanie produktów, wybór instancji.

## Usunięte

- Zaproszenia zakupowe (`/checkout/:hash`, `app:generate-checkout-link`). Pierwszą instancję tworzy `app:create-instance`. Zaproszenia użytkowników zostają.
- Publiczny wniosek o dostęp (`/auth/request-access`), licznik i panel wniosków, szablon „Prośba o dostęp”.
- Wish Search (uprawnienie `wish.view`, zmienne `AI_PROVIDER`, `ANTHROPIC_*`, `AWS_BEDROCK_*`). Integracje AI w ustawieniach zostają.
- Własny geokoder Photon (kontenery, obrazy, sieci `geo`, job CI).
- Tabele `access_request` i `checkout_invite` wraz z danymi zostają w bazie `auth`; aplikacja ich nie używa. `access_request` zawiera dane osób bez kont i nie jest już czyszczona automatycznie.

## Poprawki

- Produkt wpisany w trakcie zapisu poprzedniego nie ginie.
- Godziny wydarzeń nie przesuwają się o strefę. **Wydarzenia zapisane wcześniej** mają czas lokalny oznaczony jako UTC i nadal będą przesunięte (+1/+2 h); popraw je ręcznie.
- Nazwa miejsca bez współrzędnych jest zapisywana także w mobile.
- Częste przeładowania nie wyczerpują już limitu tokenów połączenia na żywo.
- Mobile: limit synchronizacji checklist nie wstrzymuje innych zmian na żywo.
- Dialog usuwania notatki mówi o koszu.

## Zmiany

- Nowy układ aplikacji web: pasek boczny, przełącznik instancji, powiadomienia, motyw jasny, ciemny i systemowy.
- Nowe uprawnienia: `notes.view`, `notes.manage`, `integrations.manage`, `platform.manage` i uprawnienia checklist.
- Odhaczanie produktów wystarczy z `shopping.view`.
- Przy jednej instancji przełącznik instancji jest ukryty.
- Mapa w aplikacji Android używa OpenStreetMap zamiast Google Maps.
- API: błędy w formacie RFC 7807, opcjonalna paginacja, specyfikacja w `docs/openapi`.
- Symfony 8.2 we wszystkich serwisach.
- Web: React 19, React Router 8, Vite 8. Aplikacja pobiera na starcie tylko wybrany język, a edytor notatek i kalendarz dopiero, gdy są potrzebne. Gdy po wydaniu nowej wersji w starej karcie brakuje pliku, pojawia się prośba o odświeżenie. Minimalne przeglądarki: Chrome i Edge 111, Firefox 114, Safari 16.4.
- Mobile: Expo SDK 58 (React Native 0.88, React 19). **Zaktualizuj Expo Go do wersji 58** (Google Play, Android 7.0 lub nowszy); starsze Expo Go nie otworzy aplikacji. Przed aktualizacją połącz się z siecią i poczekaj, aż checklisty pokażą „Zsynchronizowane”.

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
