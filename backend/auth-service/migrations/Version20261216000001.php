<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * W6a / W8: permission catalogue.
 *
 * - `integrations.manage` (AI integrations of an instance, step W8) is added to the stored definition
 *   of the system role ROLE_ADMIN. System roles take their effective permissions from PermissionService;
 *   the row is updated for display (role editor, GET /auth/roles). Custom roles do not get it.
 * - `platform.manage` (SEC-02) is deliberately NOT stored anywhere: it belongs to the code-defined role
 *   ROLE_PLATFORM, granted only by `app:platform:grant`. No role definition may carry it.
 *
 * Additive and reversible (down removes exactly what up added).
 */
final class Version20261216000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'W8: integrations.manage in the stored ROLE_ADMIN definition';
    }

    public function up(Schema $schema): void
    {
        $this->addSql(
            'UPDATE role_definition SET permissions = JSON_ARRAY_APPEND(permissions, \'$\', \'integrations.manage\') WHERE slug = \'ROLE_ADMIN\' AND NOT JSON_CONTAINS(permissions, JSON_QUOTE(\'integrations.manage\'))',
        );
    }

    public function down(Schema $schema): void
    {
        // Drops the permission from every role definition: it exists only in ROLE_ADMIN after up().
        $this->addSql(
            'UPDATE role_definition SET permissions = JSON_REMOVE(permissions, JSON_UNQUOTE(JSON_SEARCH(permissions, \'one\', \'integrations.manage\'))) WHERE JSON_CONTAINS(permissions, JSON_QUOTE(\'integrations.manage\'))',
        );
    }
}
