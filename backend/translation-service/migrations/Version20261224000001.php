<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * C-backend (C0 6.5): EN/PL keys of the checklists (navigation, states, statuses, sync, sharing, trash, result codes
 * of the sync API). Additive; existing values are never overwritten (INSERT IGNORE), `down` removes exactly these keys.
 */
final class Version20261224000001 extends AbstractMigration
{
    /** @var array<string, array{en: string, pl: string}> */
    private const KEYS = [
        'nav.checklists' => ['en' => 'Checklists', 'pl' => 'Checklisty'],
        'checklists.title' => ['en' => 'Checklists', 'pl' => 'Checklisty'],
        'checklists.template.new' => ['en' => 'New checklist', 'pl' => 'Nowa checklista'],
        'checklists.template.title' => ['en' => 'Title', 'pl' => 'Tytuł'],
        'checklists.template.description' => ['en' => 'Description', 'pl' => 'Opis'],
        'checklists.template.section' => ['en' => 'Section', 'pl' => 'Sekcja'],
        'checklists.template.defaultSection' => ['en' => 'Other', 'pl' => 'Pozostałe'],
        'checklists.template.addItem' => ['en' => 'Add item', 'pl' => 'Dodaj punkt'],
        'checklists.template.required' => ['en' => 'Required', 'pl' => 'Wymagany'],
        'checklists.template.optional' => ['en' => 'Optional', 'pl' => 'Opcjonalny'],
        'checklists.template.changedSinceStart' => ['en' => 'The checklist has changed since this run started', 'pl' => 'Szablon zmienił się od startu'],
        'checklists.template.inTrash' => ['en' => 'This checklist is in the trash', 'pl' => 'Szablon jest w koszu'],
        'checklists.run.start' => ['en' => 'Start', 'pl' => 'Rozpocznij'],
        'checklists.run.complete' => ['en' => 'Complete', 'pl' => 'Zakończ'],
        'checklists.run.abandon' => ['en' => 'Abandon', 'pl' => 'Porzuć'],
        'checklists.run.reopen' => ['en' => 'Resume', 'pl' => 'Wznów'],
        'checklists.run.history' => ['en' => 'History', 'pl' => 'Historia'],
        'checklists.run.missingRequired' => ['en' => '{count} required items are not done', 'pl' => 'Brakuje {count} wymaganych punktów'],
        'checklists.run.allDone' => ['en' => 'All done', 'pl' => 'Wszystko gotowe'],
        'checklists.item.addAlsoToTemplate' => ['en' => 'Also add to the checklist', 'pl' => 'Dodaj również do szablonu'],
        'checklists.state.unchecked' => ['en' => 'Not done', 'pl' => 'Nieodhaczony'],
        'checklists.state.checked' => ['en' => 'Done', 'pl' => 'Odhaczony'],
        'checklists.state.skipped' => ['en' => 'Skipped', 'pl' => 'Pominięty'],
        'checklists.status.in_progress' => ['en' => 'In progress', 'pl' => 'W toku'],
        'checklists.status.completed' => ['en' => 'Completed', 'pl' => 'Zakończony'],
        'checklists.status.abandoned' => ['en' => 'Abandoned', 'pl' => 'Porzucony'],
        'checklists.sync.synced' => ['en' => 'Synced', 'pl' => 'Zsynchronizowano'],
        'checklists.sync.pending' => ['en' => 'Offline: {count} changes waiting', 'pl' => 'Offline: {count} zmian czeka'],
        'checklists.sync.syncing' => ['en' => 'Syncing…', 'pl' => 'Synchronizacja…'],
        'checklists.sync.retrying' => ['en' => 'Error: retrying', 'pl' => 'Błąd: ponawiam'],
        'checklists.sync.requiresConnection' => ['en' => 'Requires a connection', 'pl' => 'Wymaga połączenia'],
        'checklists.sync.notSaved' => ['en' => 'Some changes were not saved', 'pl' => 'Części zmian nie zapisano'],
        'checklists.sync.useMine' => ['en' => 'Use my version', 'pl' => 'Użyj mojej'],
        'checklists.sync.accessLost' => ['en' => 'You no longer have access to this checklist. {count} changes were not saved.', 'pl' => 'Nie masz już dostępu do tej checklisty. Nie zapisano {count} zmian.'],
        'checklists.sync.clientOutdated' => ['en' => 'This version of the app is out of date. Update it to keep syncing.', 'pl' => 'Ta wersja aplikacji jest nieaktualna. Zaktualizuj ją, aby synchronizować.'],
        'checklists.share.title' => ['en' => 'Share', 'pl' => 'Udostępnij'],
        'checklists.share.sharedBy' => ['en' => 'Shared by {name}', 'pl' => 'Udostępnione przez {name}'],
        'checklists.share.remove' => ['en' => 'Stop sharing', 'pl' => 'Przestań udostępniać'],
        'checklists.trash.title' => ['en' => 'Trash', 'pl' => 'Kosz'],
        'checklists.trash.restore' => ['en' => 'Restore', 'pl' => 'Przywróć'],
        'checklists.trash.fromTemplate' => ['en' => 'from {title}', 'pl' => 'z szablonu {title}'],
        'checklists.unknownUser' => ['en' => 'Unknown user', 'pl' => 'Nieznany użytkownik'],
        'checklists.errors.unsupported_op' => ['en' => 'This change is not supported.', 'pl' => 'Ta zmiana nie jest obsługiwana.'],
        'checklists.errors.instance_mismatch' => ['en' => 'This change belongs to another workspace.', 'pl' => 'Ta zmiana należy do innej instancji.'],
        'checklists.errors.validation_failed' => ['en' => 'The value is not valid.', 'pl' => 'Nieprawidłowa wartość.'],
        'checklists.errors.not_found' => ['en' => 'Not found.', 'pl' => 'Nie znaleziono.'],
        'checklists.errors.access_revoked' => ['en' => 'You no longer have access.', 'pl' => 'Nie masz już dostępu.'],
        'checklists.errors.forbidden' => ['en' => 'You are not allowed to do this.', 'pl' => 'Nie masz uprawnień do tej zmiany.'],
        'checklists.errors.deleted' => ['en' => 'It was deleted in the meantime.', 'pl' => 'W międzyczasie zostało usunięte.'],
        'checklists.errors.conflict_id' => ['en' => 'This record could not be created.', 'pl' => 'Nie udało się utworzyć rekordu.'],
        'checklists.errors.op_id_reused' => ['en' => 'This change could not be saved.', 'pl' => 'Nie udało się zapisać zmiany.'],
        'checklists.errors.dependency_failed' => ['en' => 'Not saved because an earlier change failed.', 'pl' => 'Nie zapisano, bo wcześniejsza zmiana się nie powiodła.'],
        'checklists.errors.limit_exceeded' => ['en' => 'A limit was reached.', 'pl' => 'Osiągnięto limit.'],
        'checklists.errors.run_not_in_progress' => ['en' => 'The run has ended. Resume it to make changes.', 'pl' => 'Przebieg został zakończony. Wznów, aby zmienić.'],
        'checklists.errors.not_ad_hoc' => ['en' => 'Only items added during the run can be changed here.', 'pl' => 'Tu można zmieniać tylko punkty dodane w trakcie przebiegu.'],
        'checklists.errors.conflict' => ['en' => 'Someone changed this in the meantime.', 'pl' => 'Ktoś zmienił to w międzyczasie.'],
        'checklists.limits.templates' => ['en' => 'At most 500 checklists.', 'pl' => 'Maksymalnie 500 checklist.'],
        'checklists.limits.sections' => ['en' => 'At most 30 sections.', 'pl' => 'Maksymalnie 30 sekcji.'],
        'checklists.limits.items' => ['en' => 'At most 500 items.', 'pl' => 'Maksymalnie 500 punktów.'],
        'checklists.limits.activeRuns' => ['en' => 'At most 20 runs in progress.', 'pl' => 'Maksymalnie 20 trwających przebiegów.'],
        'checklists.limits.runHistory' => ['en' => 'At most 1000 runs: delete old runs.', 'pl' => 'Maksymalnie 1000 przebiegów: usuń stare przebiegi.'],
        'checklists.limits.dailyStarts' => ['en' => 'At most 200 runs per day.', 'pl' => 'Maksymalnie 200 przebiegów na dobę.'],
        'checklists.limits.adHoc' => ['en' => 'At most 100 added items per run.', 'pl' => 'Maksymalnie 100 dodanych punktów w przebiegu.'],
        'checklists.limits.runItems' => ['en' => 'At most 600 items per run.', 'pl' => 'Maksymalnie 600 punktów w przebiegu.'],
        'checklists.limits.recipients' => ['en' => 'At most 50 people.', 'pl' => 'Maksymalnie 50 osób.'],
    ];

    public function getDescription(): string
    {
        return 'Add EN/PL translations of the checklists (C0 6.5)';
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
