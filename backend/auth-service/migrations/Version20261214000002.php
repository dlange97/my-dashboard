<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K7: notes.view, notes.manage and wish.view for every existing role definition.
 *
 * System roles get the permissions from PermissionService; their rows are updated for display only.
 * Custom roles need them in the stored JSON, otherwise their users would lose access to notes and
 * wish search (before K7 these endpoints only required ROLE_USER).
 */
final class Version20261214000002 extends AbstractMigration
{
    private const PERMISSIONS = ['notes.view', 'notes.manage', 'wish.view'];

    public function getDescription(): string
    {
        return 'K7: grant notes.view, notes.manage, wish.view to all existing role definitions';
    }

    public function up(Schema $schema): void
    {
        foreach (self::PERMISSIONS as $permission) {
            $this->addSql(
                'UPDATE role_definition SET permissions = JSON_ARRAY_APPEND(permissions, \'$\', ?) WHERE NOT JSON_CONTAINS(permissions, JSON_QUOTE(?))',
                [$permission, $permission],
            );
        }
    }

    public function down(Schema $schema): void
    {
        foreach (self::PERMISSIONS as $permission) {
            // JSON_SEARCH returns the path of the first match; each permission appears at most once (up() guards it).
            $this->addSql(
                'UPDATE role_definition SET permissions = JSON_REMOVE(permissions, JSON_UNQUOTE(JSON_SEARCH(permissions, \'one\', ?))) WHERE JSON_CONTAINS(permissions, JSON_QUOTE(?))',
                [$permission, $permission],
            );
        }
    }
}
