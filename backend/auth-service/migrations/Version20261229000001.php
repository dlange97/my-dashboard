<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Tracking: tracking.annotate (save, hide, status and shared note of a result) for the system roles. They get it from
 * PermissionService; their rows are updated for display. Custom roles are left to their administrator: some are read-only
 * on purpose. Idempotent, data only.
 */
final class Version20261229000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Tracking: tracking.annotate for the system roles';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('UPDATE role_definition SET permissions = JSON_ARRAY_APPEND(permissions, \'$\', \'tracking.annotate\') WHERE is_system = 1 AND NOT JSON_CONTAINS(permissions, JSON_QUOTE(\'tracking.annotate\'))');
    }

    public function down(Schema $schema): void
    {
        // Also from custom roles that were given it since: the old code does not know the permission.
        $this->addSql('UPDATE role_definition SET permissions = JSON_REMOVE(permissions, JSON_UNQUOTE(JSON_SEARCH(permissions, \'one\', \'tracking.annotate\'))) WHERE JSON_CONTAINS(permissions, JSON_QUOTE(\'tracking.annotate\'))');
    }
}
