<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Tracking: EN/PL keys of the advanced view (overview, filters, comparison, notes, price changes). Additive;
 * existing values are never overwritten (INSERT IGNORE), `down` removes exactly these keys.
 */
final class Version20261229000001 extends AbstractMigration
{
    /** @var array<string, array{en: string, pl: string}> */
    private const KEYS = [
        'tracking.quota.day' => ['en' => 'today {used} of {limit} calls', 'pl' => 'dzisiaj {used} z {limit} wywołań'],
        'tracking.quota.month' => ['en' => 'this month {used} of {limit} calls', 'pl' => 'w tym miesiącu {used} z {limit} wywołań'],
        'tracking.annotate.saved' => ['en' => 'Saved. The result is among the saved ones.', 'pl' => 'Zapisano. Wynik jest wśród zapisanych.'],
        'tracking.note.conflict' => ['en' => 'Someone changed the note in the meantime. Your text is still in the field.', 'pl' => 'Ktoś w międzyczasie zmienił notatkę. Twój tekst został w polu.'],
        'tracking.annotate' => ['en' => 'Status and note', 'pl' => 'Status i notatka'],
        'tracking.note.current' => ['en' => 'Now saved: {status}, note: {note}', 'pl' => 'Teraz zapisane: {status}, notatka: {note}'],
        'tracking.status' => ['en' => 'Status', 'pl' => 'Status'],
        'tracking.note' => ['en' => 'Note (visible to the household)', 'pl' => 'Notatka (widzą ją domownicy)'],
        'tracking.note.privacy' => ['en' => 'The household sees it. Do not write down other people\'s data without need.', 'pl' => 'Widzą ją domownicy. Nie wpisuj danych innych osób bez potrzeby.'],
        'tracking.note.hint' => ['en' => 'Up to 1000 characters. Saving moves the result to Saved.', 'pl' => 'Do 1000 znaków. Zapis przeniesie wynik do Zapisanych.'],
        'tracking.compare.missing' => ['en' => 'no data', 'pl' => 'brak danych'],
        'tracking.compare.lowest' => ['en' => 'lowest', 'pl' => 'najniższa'],
        'tracking.col.price' => ['en' => 'Price', 'pl' => 'Cena'],
        'tracking.unknown' => ['en' => 'unknown', 'pl' => 'nieznana'],
        'tracking.col.ppm' => ['en' => 'Price per m²', 'pl' => 'Cena za m²'],
        'tracking.col.area' => ['en' => 'Area', 'pl' => 'Metraż'],
        'tracking.col.location' => ['en' => 'Location', 'pl' => 'Lokalizacja'],
        'tracking.price.change' => ['en' => 'Price change', 'pl' => 'Zmiana ceny'],
        'tracking.price.none' => ['en' => 'no change recorded', 'pl' => 'nie odnotowano zmiany'],
        'tracking.note.short' => ['en' => 'Note', 'pl' => 'Notatka'],
        'tracking.col.first' => ['en' => 'Found', 'pl' => 'Znaleziono'],
        'tracking.sourceLabel' => ['en' => 'Source', 'pl' => 'Źródło'],
        'tracking.compare.title' => ['en' => 'Comparison', 'pl' => 'Porównanie'],
        'tracking.compare.feature' => ['en' => 'Feature', 'pl' => 'Cecha'],
        'tracking.readByMachine' => ['en' => 'Data read automatically. Check it at the source.', 'pl' => 'Dane odczytane automatycznie. Sprawdź je u źródła.'],
        'tracking.off.viewer' => ['en' => 'Tracking is switched off now. An administrator can switch it on.', 'pl' => 'Śledzenie jest teraz wyłączone. Administrator może je włączyć.'],
        'tracking.off.topic' => ['en' => 'Nothing is being checked. The results below come from earlier checks.', 'pl' => 'Nic nie jest sprawdzane. Wyniki poniżej są z wcześniejszych sprawdzeń.'],
        'tracking.off.how' => ['en' => 'How to switch it on', 'pl' => 'Jak włączyć'],
        'tracking.limits.title' => ['en' => 'The limits are used up. Next chance: {when}.', 'pl' => 'Limity są wyczerpane. Najbliższa możliwość: {when}.'],
        'tracking.keys.summary' => ['en' => 'Keys and limits: {ready} ready, {spent} of {limit} USD spent', 'pl' => 'Klucze i limity: gotowe {ready}, wydano {spent} z {limit} USD'],
        'tracking.today' => ['en' => 'Checks today: yours by hand {mine} of {mineLimit}, household {all} of {allLimit}. The count starts again {when}.', 'pl' => 'Sprawdzenia dzisiaj: Twoje ręczne {mine} z {mineLimit}, cały dom {all} z {allLimit}. Licznik zaczyna od nowa: {when}.'],
        'tracking.keys.change' => ['en' => 'Change the order and the limit', 'pl' => 'Zmień kolejność i limit'],
        'tracking.plan.placeHint' => ['en' => 'The place comes from the listing. Change it to the exact address.', 'pl' => 'Podpowiedź z ogłoszenia, popraw na dokładny adres.'],
        'tracking.plan.todoSaved' => ['en' => 'Task added.', 'pl' => 'Dodano zadanie.'],
        'tracking.plan.todo' => ['en' => 'Add a task', 'pl' => 'Dodaj zadanie'],
        'tracking.plan.todoText' => ['en' => 'Task', 'pl' => 'Zadanie'],
        'tracking.plan.due' => ['en' => 'Due date', 'pl' => 'Termin'],
        'tracking.plan.private' => ['en' => 'Only you see it, until you share it.', 'pl' => 'Zobaczysz je tylko Ty, dopóki go nie udostępnisz.'],
        'tracking.price.history' => ['en' => 'Price history', 'pl' => 'Historia ceny'],
        'tracking.price.untrackable' => ['en' => 'Price changes cannot be tracked for this source.', 'pl' => 'Dla tego źródła nie da się śledzić zmian ceny.'],
        'tracking.price.history.hint' => ['en' => 'Prices read during checks, not the full history of the listing.', 'pl' => 'Ceny odczytane przy sprawdzeniach, nie pełna historia ogłoszenia.'],
        'tracking.lastSeen' => ['en' => 'last seen {when}', 'pl' => 'ostatnio widziane: {when}'],
        'tracking.outside' => ['en' => 'outside the criteria', 'pl' => 'poza kryteriami'],
        'tracking.price.down' => ['en' => '{amount} cheaper', 'pl' => 'taniej o {amount}'],
        'tracking.price.up' => ['en' => '{amount} more expensive', 'pl' => 'drożej o {amount}'],
        'tracking.price.suspicious' => ['en' => 'big difference, possibly misread', 'pl' => 'duża różnica, możliwy błąd odczytu'],
        'tracking.compare' => ['en' => 'Compare', 'pl' => 'Porównaj'],
        'tracking.plan.viewing' => ['en' => 'Plan a viewing', 'pl' => 'Umów oglądanie'],
        'tracking.plan.event' => ['en' => 'Add an event', 'pl' => 'Dodaj wydarzenie'],
        'tracking.more' => ['en' => 'More actions: {title}', 'pl' => 'Więcej działań: {title}'],
        'tracking.filters.site' => ['en' => 'Site', 'pl' => 'Serwis'],
        'tracking.filters.any' => ['en' => 'All', 'pl' => 'Wszystkie'],
        'tracking.filters.priced' => ['en' => 'Only with a price', 'pl' => 'Tylko z ceną'],
        'tracking.filters.criteria' => ['en' => 'Only matching the topic criteria', 'pl' => 'Tylko pasujące do kryteriów tematu'],
        'tracking.filters.changed' => ['en' => 'Only with a price change', 'pl' => 'Tylko ze zmianą ceny'],
        'tracking.filters.unknown' => ['en' => 'A result without a value stays on the list, because it may match.', 'pl' => 'Wynik bez podanej wartości zostaje na liście, bo może pasować.'],
        'tracking.table.scroll' => ['en' => 'Table of results, can be scrolled sideways', 'pl' => 'Tabela wyników, można ją przewijać w bok'],
        'tracking.col.title' => ['en' => 'Listing', 'pl' => 'Ogłoszenie'],
        'tracking.col.actions' => ['en' => 'Actions', 'pl' => 'Działania'],
        'tracking.sort.newest' => ['en' => 'Newest', 'pl' => 'Najnowsze'],
        'tracking.sort.priceAsc' => ['en' => 'Price, low to high', 'pl' => 'Cena rosnąco'],
        'tracking.sort.priceDesc' => ['en' => 'Price, high to low', 'pl' => 'Cena malejąco'],
        'tracking.sort.ppm' => ['en' => 'Price per m², low to high', 'pl' => 'Cena za m² rosnąco'],
        'tracking.sort.area' => ['en' => 'Area, large to small', 'pl' => 'Metraż malejąco'],
        'tracking.filters.shown' => ['en' => 'Showing {shown} of {total}', 'pl' => 'Pokazuję {shown} z {total}'],
        'tracking.filters.total' => ['en' => 'Results: {count}', 'pl' => 'Wyniki: {count}'],
        'tracking.search' => ['en' => 'Search the results', 'pl' => 'Szukaj w wynikach'],
        'tracking.filters.count' => ['en' => 'Filters ({count})', 'pl' => 'Filtry ({count})'],
        'tracking.filters' => ['en' => 'Filters', 'pl' => 'Filtry'],
        'tracking.sort' => ['en' => 'Sort', 'pl' => 'Sortowanie'],
        'tracking.sort.column' => ['en' => 'By column', 'pl' => 'Według kolumny'],
        'tracking.layout' => ['en' => 'Layout', 'pl' => 'Układ'],
        'tracking.layout.cards' => ['en' => 'Cards', 'pl' => 'Karty'],
        'tracking.layout.table' => ['en' => 'Table', 'pl' => 'Tabela'],
        'tracking.filters.clear' => ['en' => 'Clear filters', 'pl' => 'Wyczyść filtry'],
        'tracking.filters.show' => ['en' => 'Show results ({count})', 'pl' => 'Pokaż wyniki ({count})'],
        'tracking.cutoff' => ['en' => 'Showing the newest {shown} of {total}. Filters and sorting cover only these.', 'pl' => 'Pokazuję {shown} najnowszych z {total}. Filtry i sortowanie obejmują tylko je.'],
        'tracking.queued.long' => ['en' => 'The check has been waiting for over 2 minutes.', 'pl' => 'Sprawdzenie czeka w kolejce od ponad 2 minut.'],
        'tracking.queued.manage' => ['en' => 'See whether the tracking-worker container is running.', 'pl' => 'Sprawdź, czy działa kontener tracking-worker.'],
        'tracking.queued.viewer' => ['en' => 'Tell an administrator.', 'pl' => 'Powiedz o tym administratorowi.'],
        'tracking.queued.end' => ['en' => 'If nothing happens, it is marked as failed after 10 to 25 minutes.', 'pl' => 'Jeśli nic się nie stanie, po 10 do 25 minutach zostanie oznaczone jako nieudane.'],
        'tracking.runs.queued' => ['en' => 'waiting', 'pl' => 'czeka'],
        'tracking.runs.running' => ['en' => 'in progress', 'pl' => 'w trakcie'],
        'tracking.runs.succeeded' => ['en' => 'done', 'pl' => 'gotowe'],
        'tracking.runs.failed' => ['en' => 'failed', 'pl' => 'nieudane'],
        'tracking.runs.title' => ['en' => 'Check history', 'pl' => 'Historia sprawdzeń'],
        'tracking.runs.empty' => ['en' => 'No checks yet.', 'pl' => 'Nie było jeszcze sprawdzeń.'],
        'tracking.runs.manual' => ['en' => 'by hand', 'pl' => 'ręcznie'],
        'tracking.runs.scheduled' => ['en' => 'automatic', 'pl' => 'automatycznie'],
        'tracking.runs.counts' => ['en' => 'found: {found}, new: {new}, skipped: {skipped}', 'pl' => 'znaleziono: {found}, nowe: {new}, pominięte: {skipped}'],
        'tracking.runs.cost' => ['en' => 'cost: {cost} USD', 'pl' => 'koszt: {cost} USD'],
        'tracking.setup.here' => ['en' => 'This computer', 'pl' => 'Ten komputer'],
        'tracking.setup.prod' => ['en' => 'Production server', 'pl' => 'Serwer produkcyjny'],
        'tracking.setup.done' => ['en' => 'done', 'pl' => 'gotowe'],
        'tracking.setup.todo' => ['en' => 'to do', 'pl' => 'do zrobienia'],
        'tracking.setup.copied' => ['en' => 'Command copied.', 'pl' => 'Skopiowano polecenie.'],
        'tracking.setup.copyFailed' => ['en' => 'Couldn\'t copy. Select the command and copy it by hand.', 'pl' => 'Nie udało się skopiować. Zaznacz polecenie i skopiuj je ręcznie.'],
        'tracking.setup.title' => ['en' => 'Set up tracking', 'pl' => 'Uruchom śledzenie'],
        'tracking.setup.left' => ['en' => 'Nothing is being checked now. Steps left: {count}.', 'pl' => 'Teraz nic nie jest sprawdzane. Zostało kroków: {count}.'],
        'tracking.setup.server' => ['en' => 'Switch tracking on, on the server', 'pl' => 'Włącz śledzenie na serwerze'],
        'tracking.setup.server.body' => ['en' => 'This cannot be done in the app. On the computer that runs MyDashboard:', 'pl' => 'Tego nie da się zrobić w aplikacji. Na komputerze, na którym działa MyDashboard:'],
        'tracking.setup.server.env' => ['en' => 'In the file {file} set {value}', 'pl' => 'W pliku {file} ustaw {value}'],
        'tracking.setup.server.restart' => ['en' => 'Restart the containers:', 'pl' => 'Uruchom ponownie kontenery:'],
        'tracking.setup.copy' => ['en' => 'Copy command', 'pl' => 'Kopiuj polecenie'],
        'tracking.setup.recheck' => ['en' => 'Check again', 'pl' => 'Sprawdź ponownie'],
        'tracking.setup.key' => ['en' => 'Add a search key', 'pl' => 'Dodaj klucz do wyszukiwania'],
        'tracking.setup.key.body' => ['en' => 'You can do it now. One is enough, for example a free Tavily key.', 'pl' => 'Możesz to zrobić już teraz. Wystarczy jeden, np. darmowy Tavily.'],
        'tracking.setup.topic' => ['en' => 'Describe what you look for', 'pl' => 'Opisz, czego szukasz'],
        'tracking.lastFailed' => ['en' => 'The last check failed, {when}', 'pl' => 'Ostatnie sprawdzenie się nie udało, {when}'],
        'tracking.lastResult' => ['en' => 'Checked {when}: {found} found, {new} new', 'pl' => 'Sprawdzone {when}: znaleziono {found}, nowe {new}'],
        'tracking.priceChanges' => ['en' => 'Price changes: {count}', 'pl' => 'Zmiany cen: {count}'],
        'tracking.pausedBadge' => ['en' => 'Paused', 'pl' => 'Wstrzymane'],
        'tracking.waiting' => ['en' => 'The schedule waits until tracking is switched on', 'pl' => 'Harmonogram czeka na włączenie śledzenia'],
        'tracking.why.running' => ['en' => 'a check is in progress', 'pl' => 'sprawdzenie trwa'],
        'tracking.why.off' => ['en' => 'switched off on the server', 'pl' => 'wyłączone na serwerze'],
        'tracking.why.noKey' => ['en' => 'no key can be used now', 'pl' => 'żaden klucz nie jest teraz gotowy'],
        'tracking.why.daily' => ['en' => 'The daily limit of checks is used up. It starts again {when}.', 'pl' => 'Dzienny limit sprawdzeń jest wyczerpany. Licznik zaczyna od nowa: {when}.'],
        'tracking.topicMore' => ['en' => 'More: topic', 'pl' => 'Więcej: temat'],
        'tracking.criteria' => ['en' => 'Criteria', 'pl' => 'Kryteria'],
        'tracking.criteria.saved' => ['en' => 'Criteria saved. The results stayed.', 'pl' => 'Kryteria zapisane. Wyniki zostały.'],
        'tracking.criteria.conflict' => ['en' => 'Someone changed this topic in the meantime. Your values are still in the fields. Save again to keep them.', 'pl' => 'Ktoś w międzyczasie zmienił ten temat. Twoje wartości zostały w polach. Zapisz ponownie, aby je zachować.'],
        'tracking.criteria.keep' => ['en' => 'Changing the criteria does not remove results. Those that no longer match are marked “outside the criteria”. Saving does not start a check.', 'pl' => 'Zmiana kryteriów nie usuwa wyników. Te, które przestaną pasować, dostaną znacznik „poza kryteriami”. Zapis nie uruchamia sprawdzenia.'],
        'tracking.saveTopic' => ['en' => 'Save topic', 'pl' => 'Zapisz temat'],
        'tracking.saved.toast' => ['en' => 'Saved.', 'pl' => 'Zapisano.'],
        'tracking.restored.toast' => ['en' => 'Result restored.', 'pl' => 'Wynik przywrócony.'],
        'tracking.unsaved.toast' => ['en' => 'Removed from the saved ones.', 'pl' => 'Usunięto z zapisanych.'],
        'tracking.filters.none' => ['en' => 'No result matches the filters', 'pl' => 'Żaden wynik nie pasuje do filtrów'],
        'tracking.filters.none.body' => ['en' => 'Filters work only on the results found. They do not change the topic criteria.', 'pl' => 'Filtry działają tylko na znalezionych wynikach. Nie zmieniają kryteriów tematu.'],
        'tracking.noSaved' => ['en' => 'Nothing saved yet', 'pl' => 'Nic jeszcze nie zapisano'],
        'tracking.noSaved.body' => ['en' => 'Saved results are kept here. You can compare them.', 'pl' => 'Tu trafiają zapisane wyniki. Można je porównać.'],
        'tracking.results' => ['en' => 'Results', 'pl' => 'Wyniki'],
        'tracking.table.caption' => ['en' => 'Results of the topic {name}', 'pl' => 'Wyniki tematu {name}'],
        'tracking.compare.count' => ['en' => 'Selected: {count} (4 at most)', 'pl' => 'Wybrano: {count} (najwyżej 4)'],
        'tracking.compare.clear' => ['en' => 'Clear selection', 'pl' => 'Wyczyść wybór'],
        'tracking.setup.stillOff' => ['en' => 'Tracking is still switched off.', 'pl' => 'Śledzenie jest nadal wyłączone.'],
        'tracking.member' => ['en' => 'You can save and hide results, write notes, compare and plan. Topics and checks belong to an administrator.', 'pl' => 'Możesz zapisywać i ukrywać wyniki, pisać notatki, porównywać i planować. Tematami i sprawdzeniami zajmuje się administrator.'],
        'tracking.viewer' => ['en' => 'You can browse, compare and plan. Topics, checks and saving results belong to others.', 'pl' => 'Możesz przeglądać, porównywać i planować. Tematami, sprawdzeniami i zapisywaniem wyników zajmują się inni.'],
        'tracking.topics' => ['en' => 'Topics', 'pl' => 'Tematy'],
        'tracking.from' => ['en' => 'from {value}', 'pl' => 'od {value}'],
        'tracking.to' => ['en' => 'to {value}', 'pl' => 'do {value}'],
        'tracking.status.none' => ['en' => 'No status', 'pl' => 'Bez statusu'],
        'tracking.status.to_view' => ['en' => 'To view', 'pl' => 'Do obejrzenia'],
        'tracking.status.custom.to_view' => ['en' => 'To check', 'pl' => 'Do sprawdzenia'],
        'tracking.status.contacted' => ['en' => 'Contacted', 'pl' => 'Kontakt'],
        'tracking.status.viewed' => ['en' => 'Viewed', 'pl' => 'Obejrzane'],
        'tracking.status.custom.viewed' => ['en' => 'Checked', 'pl' => 'Sprawdzone'],
        'tracking.status.rejected' => ['en' => 'Rejected', 'pl' => 'Odrzucone'],
        'tracking.outcome.failed' => ['en' => 'did not work', 'pl' => 'nie udało się'],
        'tracking.error.interrupted' => ['en' => 'The check was interrupted. Try again.', 'pl' => 'Sprawdzenie zostało przerwane. Spróbuj ponownie.'],
        'tracking.error.internal' => ['en' => 'An application error stopped the check.', 'pl' => 'Sprawdzenie przerwał błąd aplikacji.'],
        'tracking.error.noProvider' => ['en' => 'No key was available for the check.', 'pl' => 'Żaden klucz nie był dostępny do sprawdzenia.'],
        'tracking.error.allFailed' => ['en' => 'None of the keys gave a usable answer.', 'pl' => 'Żaden z kluczy nie dał użytecznej odpowiedzi.'],
        'tracking.error.hidden' => ['en' => 'Someone hid this result. Restore it first.', 'pl' => 'Ktoś ukrył ten wynik. Najpierw go przywróć.'],
        'tracking.plan.redirect' => ['en' => 'Source according to the search: {domain} (not confirmed), link through a Google redirect', 'pl' => 'Źródło według wyszukiwarki: {domain} (niepotwierdzone), link przez przekierowanie Google'],
        'tracking.plan.price' => ['en' => 'Price when saved: {price}', 'pl' => 'Cena w chwili zapisu: {price}'],
        'tracking.plan.check' => ['en' => 'Data from a web search, check it at the source.', 'pl' => 'Dane z wyszukiwania w sieci, sprawdź je u źródła.'],
        'tracking.plan.viewingTitle' => ['en' => 'Viewing: {title}', 'pl' => 'Oglądanie: {title}'],
        'tracking.plan.call' => ['en' => 'Call: {title}', 'pl' => 'Zadzwoń: {title}'],
        'tracking.plan.check.title' => ['en' => 'Check: {title}', 'pl' => 'Sprawdź: {title}'],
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
