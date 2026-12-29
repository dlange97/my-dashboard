<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K1 / backlog F1 #4: message shown after a failed token refresh (web and mobile).
 */
final class Version20261214000001 extends AbstractMigration
{
    private const KEY = 'auth.sessionExpired';

    /** @var list<array{string, string}> locale, value */
    private const VALUES = [
        ['en', 'Your session has expired. Please sign in again.'],
        ['pl', 'Sesja wygasła. Zaloguj się ponownie.'],
    ];

    public function getDescription(): string
    {
        return 'Add EN/PL translation auth.sessionExpired';
    }

    public function up(Schema $schema): void
    {
        $now = date('Y-m-d H:i:s');

        $this->addSql(
            'INSERT INTO translation_group (translation_key, created_at, updated_at) VALUES (?, ?, ?) '
            . 'ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at)',
            [self::KEY, $now, $now],
        );

        foreach (self::VALUES as [$locale, $value]) {
            $this->addSql(
                'INSERT INTO translation (translation_group_id, locale, translation_value, created_at, updated_at) '
                . 'SELECT tg.id, ?, ?, ?, ? FROM translation_group tg WHERE tg.translation_key = ? '
                . 'ON DUPLICATE KEY UPDATE translation_value = VALUES(translation_value), updated_at = VALUES(updated_at)',
                [$locale, $value, $now, $now, self::KEY],
            );
        }
    }

    public function down(Schema $schema): void
    {
        $this->addSql(
            'DELETE FROM translation WHERE translation_group_id IN (SELECT id FROM translation_group WHERE translation_key = ?)',
            [self::KEY],
        );
        $this->addSql('DELETE FROM translation_group WHERE translation_key = ?', [self::KEY]);
    }
}
