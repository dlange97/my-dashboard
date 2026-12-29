<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * C-backend: checklists.view and checklists.manage for every existing role definition (pattern K7, like notes.* in W2).
 *
 * System roles get the permissions from PermissionService; their rows are updated for display only. Custom roles get
 * both too: the feature is new, so nobody gains access to existing data, and an administrator can take
 * checklists.manage away in the role editor (e.g. a "child" role that only ticks items off). Idempotent.
 * Rolling deploy: data-only, safe before and after the new code (unknown permissions are ignored by old pods).
 */
final class Version20261224000001 extends AbstractMigration
{
    private const PERMISSIONS = ['checklists.view', 'checklists.manage'];

    public function getDescription(): string
    {
        return 'C-backend: grant checklists.view, checklists.manage to all existing role definitions';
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
            $this->addSql(
                'UPDATE role_definition SET permissions = JSON_REMOVE(permissions, JSON_UNQUOTE(JSON_SEARCH(permissions, \'one\', ?))) WHERE JSON_CONTAINS(permissions, JSON_QUOTE(?))',
                [$permission, $permission],
            );
        }
    }
}
