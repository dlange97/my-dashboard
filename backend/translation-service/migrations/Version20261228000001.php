<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Tracking: EN/PL keys of the screens and of the key order in the AI integrations. Additive; existing values are never
 * overwritten (INSERT IGNORE), `down` removes exactly these keys.
 */
final class Version20261228000001 extends AbstractMigration
{
    /** @var array<string, array{en: string, pl: string}> */
    private const KEYS = [
        'nav.tracking' => ['en' => 'Tracking', 'pl' => 'Śledzenie'],
        'aiIntegrations.intro.tracking' => ['en' => 'The keys stored here are used by Tracking to search the web. There is no connection test: the first check of a topic shows whether a key works.', 'pl' => 'Zapisanych tu kluczy używa Śledzenie do przeszukiwania sieci. Nie ma testu połączenia: pierwsze sprawdzenie tematu pokaże, czy klucz działa.'],
        'tracking.title' => ['en' => 'Tracking', 'pl' => 'Śledzenie'],
        'tracking.newTopic' => ['en' => 'New topic', 'pl' => 'Nowy temat'],
        'tracking.readOnly' => ['en' => 'You can browse. Adding topics and starting checks is done by an administrator.', 'pl' => 'Możesz przeglądać. Tematy dodaje i sprawdzenia uruchamia administrator.'],
        'tracking.empty' => ['en' => 'You are not tracking anything yet', 'pl' => 'Nic jeszcze nie śledzisz'],
        'tracking.empty.body' => ['en' => 'Describe once what you look for, for example a flat or a grant, and get links to new finds every week.', 'pl' => 'Opisz raz, czego szukasz, np. mieszkania albo dotacji, a co tydzień dostaniesz linki do nowych znalezisk.'],
        'tracking.newCount' => ['en' => '{count} new', 'pl' => 'Nowe: {count}'],
        'tracking.searching' => ['en' => 'Searching…', 'pl' => 'Szukam…'],
        'tracking.lastRun' => ['en' => 'Last checked: {when}', 'pl' => 'Ostatnie sprawdzenie: {when}'],
        'tracking.nextRun' => ['en' => 'next: {when}', 'pl' => 'następne: {when}'],
        'tracking.backToList' => ['en' => 'All topics', 'pl' => 'Wszystkie tematy'],
        'tracking.run' => ['en' => 'Check now', 'pl' => 'Sprawdź teraz'],
        'tracking.running' => ['en' => 'Searching the web… You can leave, the result will be saved.', 'pl' => 'Przeszukuję sieć… Możesz wyjść, wynik się zapisze.'],
        'tracking.nextKey.paid' => ['en' => 'Will use the paid key: {name}', 'pl' => 'Użyję płatnego klucza: {name}'],
        'tracking.nextKey.free' => ['en' => 'Will use the free key: {name}', 'pl' => 'Użyję darmowego klucza: {name}'],
        'tracking.paused' => ['en' => 'Automatic checks are paused after errors. Edit the topic and save to resume.', 'pl' => 'Automatyczne sprawdzanie wstrzymane po błędach. Edytuj temat i zapisz, aby wznowić.'],
        'tracking.runFailed' => ['en' => 'The last check failed. Earlier results are unchanged.', 'pl' => 'Ostatnie sprawdzenie się nie udało. Wcześniejsze wyniki są bez zmian.'],
        'tracking.exhausted' => ['en' => 'All keys have reached their limits or are unavailable.', 'pl' => 'Limity wszystkich kluczy się skończyły albo klucze są niedostępne.'],
        'tracking.retryAt' => ['en' => 'try again {when}', 'pl' => 'spróbuj ponownie {when}'],
        'tracking.openKeys' => ['en' => 'Open AI integrations', 'pl' => 'Otwórz integracje AI'],
        'tracking.noKeys' => ['en' => 'No search key yet. An administrator can add Gemini, Tavily, Exa, Brave, ChatGPT or Claude.', 'pl' => 'Brak klucza do wyszukiwania. Administrator może dodać Gemini, Tavily, Exa, Brave, ChatGPT lub Claude.'],
        'tracking.view' => ['en' => 'Which results', 'pl' => 'Które wyniki'],
        'tracking.tab.new' => ['en' => 'New', 'pl' => 'Nowe'],
        'tracking.tab.all' => ['en' => 'All', 'pl' => 'Wszystkie'],
        'tracking.tab.saved' => ['en' => 'Saved', 'pl' => 'Zapisane'],
        'tracking.tab.hidden' => ['en' => 'Hidden', 'pl' => 'Ukryte'],
        'tracking.disclaimer' => ['en' => 'Hints read automatically. Check price and availability at the source. The list is not complete. Never pay a deposit without verifying the offer.', 'pl' => 'To podpowiedzi odczytane automatycznie. Sprawdź cenę i dostępność u źródła. Lista nie jest kompletna. Nie wpłacaj zadatku bez weryfikacji oferty.'],
        'tracking.noNew' => ['en' => 'Nothing new since last time', 'pl' => 'Nic nowego od ostatniego razu'],
        'tracking.noResults' => ['en' => 'No results here yet', 'pl' => 'Nie ma tu jeszcze wyników'],
        'tracking.rejected' => ['en' => 'Skipped {count} without a trustworthy source or outside the filters.', 'pl' => 'Pominięto {count} bez wiarygodnego źródła lub poza filtrami.'],
        'tracking.listPages' => ['en' => 'Pages with many offers ({count})', 'pl' => 'Strony z listami ofert ({count})'],
        'tracking.google' => ['en' => 'Results found with Google Search. Related searches:', 'pl' => 'Wyniki znalezione przez wyszukiwarkę Google. Powiązane wyszukiwania:'],
        'tracking.google.frame' => ['en' => 'Google Search suggestions', 'pl' => 'Sugestie wyszukiwarki Google'],
        'tracking.delete.title' => ['en' => 'Delete this topic?', 'pl' => 'Usunąć ten temat?'],
        'tracking.delete.body' => ['en' => 'Its results disappear for everyone.', 'pl' => 'Jego wyniki znikną dla wszystkich.'],
        'tracking.hidden.toast' => ['en' => 'Result hidden.', 'pl' => 'Wynik ukryty.'],
        'tracking.new.badge' => ['en' => 'New', 'pl' => 'Nowe'],
        'tracking.priceUnknown' => ['en' => 'price unknown', 'pl' => 'cena nieznana'],
        'tracking.roomsShort' => ['en' => '{count} rooms', 'pl' => 'pokoje: {count}'],
        'tracking.firstSeen' => ['en' => 'first seen {when}', 'pl' => 'pierwszy raz: {when}'],
        'tracking.source' => ['en' => 'Source: {domain}', 'pl' => 'Źródło: {domain}'],
        'tracking.opensNewTab' => ['en' => '(opens in a new tab)', 'pl' => '(otwiera nową kartę)'],
        'tracking.unknownSite' => ['en' => 'unknown site', 'pl' => 'nieznany serwis'],
        'tracking.save' => ['en' => '☆ Save', 'pl' => '☆ Zapisz'],
        'tracking.saved' => ['en' => '★ Saved', 'pl' => '★ Zapisane'],
        'tracking.hide' => ['en' => 'Hide', 'pl' => 'Ukryj'],
        'tracking.restore' => ['en' => 'Restore', 'pl' => 'Przywróć'],
        'tracking.pickType' => ['en' => 'What do you want to track?', 'pl' => 'Co chcesz śledzić?'],
        'tracking.type.real_estate' => ['en' => 'Real estate', 'pl' => 'Nieruchomości'],
        'tracking.type.real_estate.hint' => ['en' => 'buy or rent: city, price, area, rooms', 'pl' => 'kupno lub wynajem: miasto, cena, metraż, pokoje'],
        'tracking.type.custom' => ['en' => 'Own topic', 'pl' => 'Własny temat'],
        'tracking.type.custom.hint' => ['en' => 'describe in your words what to look for', 'pl' => 'opisz własnymi słowami, czego szukać'],
        'tracking.soon' => ['en' => 'coming soon', 'pl' => 'wkrótce'],
        'tracking.soon.cars' => ['en' => 'Used cars', 'pl' => 'Samochody używane'],
        'tracking.soon.cars.hint' => ['en' => 'make, year, mileage, price', 'pl' => 'marka, rocznik, przebieg, cena'],
        'tracking.soon.jobs' => ['en' => 'Job offers', 'pl' => 'Oferty pracy'],
        'tracking.soon.jobs.hint' => ['en' => 'position, place, salary', 'pl' => 'stanowisko, miejsce, widełki'],
        'tracking.soon.prices' => ['en' => 'Product price', 'pl' => 'Cena produktu'],
        'tracking.soon.prices.hint' => ['en' => 'target price, shops', 'pl' => 'cena docelowa, sklepy'],
        'tracking.soon.flights' => ['en' => 'Flights', 'pl' => 'Loty'],
        'tracking.soon.flights.hint' => ['en' => 'route, dates, price', 'pl' => 'trasa, terminy, cena'],
        'tracking.soon.tickets' => ['en' => 'Tickets and events', 'pl' => 'Bilety i wydarzenia'],
        'tracking.soon.tickets.hint' => ['en' => 'artist, city, date', 'pl' => 'artysta, miasto, termin'],
        'tracking.templates' => ['en' => 'Ideas for an own topic', 'pl' => 'Pomysły na własny temat'],
        'tracking.template.grants' => ['en' => 'Grants and subsidies', 'pl' => 'Dotacje i dofinansowania'],
        'tracking.template.grants.query' => ['en' => 'New calls for home energy storage subsidies in Lower Silesia', 'pl' => 'Nowe nabory dotacji na magazyny energii w domu na Dolnym Śląsku'],
        'tracking.template.tenders' => ['en' => 'Public tenders', 'pl' => 'Przetargi publiczne'],
        'tracking.template.tenders.query' => ['en' => 'New public tenders for small IT services in Poland', 'pl' => 'Nowe przetargi publiczne na drobne usługi IT w Polsce'],
        'tracking.template.plots' => ['en' => 'Plots near a forest', 'pl' => 'Działki pod las'],
        'tracking.template.plots.query' => ['en' => 'Plots for sale next to a forest within 40 km of Wrocław', 'pl' => 'Działki na sprzedaż przy lesie do 40 km od Wrocławia'],
        'tracking.template.releases' => ['en' => 'Releases and premieres', 'pl' => 'Premiery sprzętu'],
        'tracking.template.releases.query' => ['en' => 'Release dates of new e-book readers', 'pl' => 'Daty premier nowych czytników e-booków'],
        'tracking.required' => ['en' => 'This field is required.', 'pl' => 'To pole jest wymagane.'],
        'tracking.field.name' => ['en' => 'Name', 'pl' => 'Nazwa'],
        'tracking.field.deal' => ['en' => 'Deal', 'pl' => 'Transakcja'],
        'tracking.deal.sale' => ['en' => 'Buy', 'pl' => 'Kupno'],
        'tracking.deal.rent' => ['en' => 'Rent', 'pl' => 'Wynajem'],
        'tracking.field.propertyType' => ['en' => 'Property', 'pl' => 'Rodzaj'],
        'tracking.property.flat' => ['en' => 'Flat', 'pl' => 'Mieszkanie'],
        'tracking.property.house' => ['en' => 'House', 'pl' => 'Dom'],
        'tracking.property.plot' => ['en' => 'Plot', 'pl' => 'Działka'],
        'tracking.field.city' => ['en' => 'City', 'pl' => 'Miasto'],
        'tracking.field.district' => ['en' => 'District', 'pl' => 'Dzielnica'],
        'tracking.field.priceMin' => ['en' => 'Price from (PLN)', 'pl' => 'Cena od (PLN)'],
        'tracking.field.priceMax' => ['en' => 'Price to (PLN)', 'pl' => 'Cena do (PLN)'],
        'tracking.field.areaMin' => ['en' => 'Area from (m²)', 'pl' => 'Metraż od (m²)'],
        'tracking.field.areaMax' => ['en' => 'Area to (m²)', 'pl' => 'Metraż do (m²)'],
        'tracking.field.rooms' => ['en' => 'Rooms', 'pl' => 'Liczba pokoi'],
        'tracking.moreFilters' => ['en' => 'More filters (best effort)', 'pl' => 'Więcej filtrów (w miarę możliwości)'],
        'tracking.field.market' => ['en' => 'Market', 'pl' => 'Rynek'],
        'tracking.any' => ['en' => 'Any', 'pl' => 'Dowolnie'],
        'tracking.market.primary' => ['en' => 'New build', 'pl' => 'Pierwotny'],
        'tracking.market.secondary' => ['en' => 'Resale', 'pl' => 'Wtórny'],
        'tracking.field.seller' => ['en' => 'Seller', 'pl' => 'Ogłoszeniodawca'],
        'tracking.seller.private' => ['en' => 'Private', 'pl' => 'Prywatny'],
        'tracking.seller.agency' => ['en' => 'Agency', 'pl' => 'Agencja'],
        'tracking.field.floorMin' => ['en' => 'Floor from', 'pl' => 'Piętro od'],
        'tracking.field.floorMax' => ['en' => 'Floor to', 'pl' => 'Piętro do'],
        'tracking.field.yearMin' => ['en' => 'Built after', 'pl' => 'Rok budowy od'],
        'tracking.field.amenities' => ['en' => 'Amenities', 'pl' => 'Udogodnienia'],
        'tracking.amenity.balcony' => ['en' => 'Balcony', 'pl' => 'Balkon'],
        'tracking.amenity.elevator' => ['en' => 'Lift', 'pl' => 'Winda'],
        'tracking.amenity.garage' => ['en' => 'Garage', 'pl' => 'Garaż'],
        'tracking.amenity.garden' => ['en' => 'Garden', 'pl' => 'Ogródek'],
        'tracking.field.excludeWords' => ['en' => 'Skip words', 'pl' => 'Pomijaj słowa'],
        'tracking.commas' => ['en' => 'Separate with commas, at most 10.', 'pl' => 'Rozdziel przecinkami, najwyżej 10.'],
        'tracking.field.query' => ['en' => 'What to look for', 'pl' => 'Czego szukać'],
        'tracking.field.mustInclude' => ['en' => 'Must mention', 'pl' => 'Musi zawierać'],
        'tracking.field.maxAge' => ['en' => 'Not older than', 'pl' => 'Nie starsze niż'],
        'tracking.age.7' => ['en' => '7 days', 'pl' => '7 dni'],
        'tracking.age.30' => ['en' => '30 days', 'pl' => '30 dni'],
        'tracking.age.90' => ['en' => '90 days', 'pl' => '90 dni'],
        'tracking.field.language' => ['en' => 'Language', 'pl' => 'Język'],
        'tracking.field.domains' => ['en' => 'Only these sites', 'pl' => 'Tylko te serwisy'],
        'tracking.domains.hint' => ['en' => 'Empty = the whole web. Known sites protect best against fake offers.', 'pl' => 'Puste = cała sieć. Znane serwisy najlepiej chronią przed fałszywymi ofertami.'],
        'tracking.domains.known' => ['en' => 'Use known property portals', 'pl' => 'Użyj znanych portali nieruchomości'],
        'tracking.field.schedule' => ['en' => 'How often', 'pl' => 'Jak często'],
        'tracking.schedule.weekly' => ['en' => 'Once a week', 'pl' => 'Co tydzień'],
        'tracking.schedule.daily' => ['en' => 'Every day', 'pl' => 'Codziennie'],
        'tracking.schedule.manual' => ['en' => 'Only by hand', 'pl' => 'Tylko ręcznie'],
        'tracking.privacy' => ['en' => 'The criteria are sent to external search and AI providers (outside the EU). Do not enter personal data.', 'pl' => 'Kryteria trafiają do zewnętrznych dostawców wyszukiwania i AI (poza UE). Nie wpisuj danych osobowych.'],
        'tracking.saveAndSearch' => ['en' => 'Save and search', 'pl' => 'Zapisz i wyszukaj'],
        'tracking.error.save' => ['en' => 'Not saved. Check the fields and try again.', 'pl' => 'Nie zapisano. Sprawdź pola i spróbuj ponownie.'],
        'tracking.error.generic' => ['en' => 'That did not work. Try again.', 'pl' => 'Nie udało się. Spróbuj ponownie.'],
        'tracking.error.disabled' => ['en' => 'Tracking is switched off on the server.', 'pl' => 'Śledzenie jest wyłączone na serwerze.'],
        'tracking.error.noKey' => ['en' => 'No usable key. Add one in the AI integrations.', 'pl' => 'Brak działającego klucza. Dodaj go w integracjach AI.'],
        'tracking.error.inProgress' => ['en' => 'This topic is already being checked.', 'pl' => 'Ten temat jest właśnie sprawdzany.'],
        'tracking.error.budget' => ['en' => 'The monthly money limit is used up.', 'pl' => 'Miesięczny limit kosztów jest wyczerpany.'],
        'tracking.error.daily' => ['en' => 'The daily limit of checks was reached.', 'pl' => 'Osiągnięto dzienny limit sprawdzeń.'],
        'tracking.error.exhausted' => ['en' => 'All keys have reached their limits for now.', 'pl' => 'Na razie wszystkie klucze wyczerpały limity.'],
        'tracking.error.topicLimit' => ['en' => 'You can track at most 10 topics.', 'pl' => 'Można śledzić najwyżej 10 tematów.'],
        'tracking.error.conflict' => ['en' => 'Someone changed this topic in the meantime. Reload and try again.', 'pl' => 'Ktoś w międzyczasie zmienił ten temat. Odśwież i spróbuj ponownie.'],
        'tracking.key.ready' => ['en' => 'Ready', 'pl' => 'Gotowy'],
        'tracking.key.noKey' => ['en' => 'No key', 'pl' => 'Brak klucza'],
        'tracking.key.disabled' => ['en' => 'Switched off', 'pl' => 'Wyłączony'],
        'tracking.key.model' => ['en' => 'Model not on the allowed list', 'pl' => 'Model spoza dozwolonej listy'],
        'tracking.key.blocked' => ['en' => 'Paused after an error', 'pl' => 'Wstrzymany po błędzie'],
        'tracking.key.quota' => ['en' => 'Limit used up', 'pl' => 'Limit wyczerpany'],
        'tracking.key.budget' => ['en' => 'Monthly money limit used up', 'pl' => 'Miesięczny limit kosztów wyczerpany'],
        'tracking.outcome.ok' => ['en' => 'answered', 'pl' => 'odpowiedział'],
        'tracking.outcome.auth' => ['en' => 'key rejected', 'pl' => 'klucz odrzucony'],
        'tracking.outcome.quota' => ['en' => 'limit used up', 'pl' => 'limit wyczerpany'],
        'tracking.outcome.rateLimited' => ['en' => 'too many requests', 'pl' => 'za dużo zapytań'],
        'tracking.outcome.blocked' => ['en' => 'paused after an earlier error', 'pl' => 'wstrzymany po wcześniejszym błędzie'],
        'tracking.outcome.unavailable' => ['en' => 'service unavailable', 'pl' => 'usługa niedostępna'],
        'tracking.outcome.timeout' => ['en' => 'no answer in time', 'pl' => 'brak odpowiedzi w czasie'],
        'tracking.outcome.rejected' => ['en' => 'request refused (model or account)', 'pl' => 'zapytanie odrzucone (model lub konto)'],
        'tracking.outcome.noResult' => ['en' => 'no usable answer', 'pl' => 'brak użytecznej odpowiedzi'],
        'tracking.outcome.budget' => ['en' => 'monthly money limit used up', 'pl' => 'miesięczny limit kosztów wyczerpany'],
        'tracking.outcome.model' => ['en' => 'model not allowed', 'pl' => 'model niedozwolony'],
        'tracking.order.title' => ['en' => 'Order of the keys', 'pl' => 'Kolejność użycia'],
        'tracking.order.intro' => ['en' => 'Tracking tries the keys from the top. When one does not answer or its limit is used up, the next one is used.', 'pl' => 'Śledzenie próbuje kluczy od góry. Gdy któryś nie odpowiada albo skończył się limit, używany jest następny.'],
        'tracking.order.moved' => ['en' => '{name} is now number {n}.', 'pl' => '{name} jest teraz na pozycji {n}.'],
        'tracking.order.failed' => ['en' => 'Not saved. Try again.', 'pl' => 'Nie zapisano. Spróbuj ponownie.'],
        'tracking.order.use' => ['en' => 'Use {name}', 'pl' => 'Używaj: {name}'],
        'tracking.order.up' => ['en' => 'Move {name} up', 'pl' => 'Przesuń {name} wyżej'],
        'tracking.order.down' => ['en' => 'Move {name} down', 'pl' => 'Przesuń {name} niżej'],
        'tracking.order.limit' => ['en' => 'Monthly limit for paid keys (USD)', 'pl' => 'Miesięczny limit płatnych kluczy (USD)'],
        'tracking.order.spent' => ['en' => 'Used this month: {spent} USD (estimate). Set a limit at the provider too.', 'pl' => 'Wykorzystano w tym miesiącu: {spent} USD (szacunek). Ustaw też limit u dostawcy.'],
        'tracking.order.saveLimit' => ['en' => 'Save limit', 'pl' => 'Zapisz limit'],
        'tracking.paid' => ['en' => 'paid', 'pl' => 'płatny'],
        'tracking.free' => ['en' => 'free', 'pl' => 'darmowy'],
        'tracking.until' => ['en' => 'until {when}', 'pl' => 'do {when}'],
    ];

    public function getDescription(): string
    {
        return 'Tracking translations';
    }

    public function up(Schema $schema): void
    {
        $now = date('Y-m-d H:i:s');
        foreach (self::KEYS as $key => $values) {
            $this->addSql('INSERT IGNORE INTO translation_group (translation_key, created_at, updated_at) VALUES (?, ?, ?)', [$key, $now, $now]);
            foreach ($values as $locale => $value) {
                $this->addSql(
                    'INSERT IGNORE INTO translation (translation_group_id, locale, translation_value, created_at, updated_at) '
                    . 'SELECT tg.id, ?, ?, ?, ? FROM translation_group tg WHERE tg.translation_key = ?',
                    [$locale, $value, $now, $now, $key],
                );
            }
        }
    }

    public function down(Schema $schema): void
    {
        foreach (array_keys(self::KEYS) as $key) {
            $this->addSql('DELETE FROM translation WHERE translation_group_id IN (SELECT id FROM translation_group WHERE translation_key = ?)', [$key]);
            $this->addSql('DELETE FROM translation_group WHERE translation_key = ?', [$key]);
        }
    }
}
