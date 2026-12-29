<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Tracking: EN/PL name of a key that cannot be used, for people who are not told why. Additive;
 * existing values are never overwritten (INSERT IGNORE), `down` removes exactly these keys.
 */
final class Version20261229000002 extends AbstractMigration
{
    /** @var array<string, array{en: string, pl: string}> */
    private const KEYS = [
        'tracking.key.notReady' => ['en' => 'Not ready', 'pl' => 'Niegotowy'],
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
