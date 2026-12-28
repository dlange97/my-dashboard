<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Tracking: EN/PL keys of the billed-account switch of the key order. Additive; existing values are never
 * overwritten (INSERT IGNORE), `down` removes exactly these keys.
 */
final class Version20261228000002 extends AbstractMigration
{
    /** @var array<string, array{en: string, pl: string}> */
    private const KEYS = [
        'tracking.order.billed' => ['en' => '{name}: the account has billing on (count calls against the limit)', 'pl' => '{name}: konto ma włączone płatności (licz wywołania do limitu)'],
        'tracking.order.billing' => ['en' => 'Keys marked free must belong to accounts without billing. If an account can charge you, mark it, so that its calls count against the monthly limit. Brave always needs a payment card, so it always counts.', 'pl' => 'Klucze oznaczone jako darmowe muszą należeć do kont bez płatności. Jeśli konto może naliczyć opłatę, zaznacz to, a wywołania będą liczone do miesięcznego limitu. Brave zawsze wymaga karty, więc liczy się zawsze.'],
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
