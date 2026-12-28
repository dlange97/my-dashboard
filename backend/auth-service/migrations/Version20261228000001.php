<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Tracking: tracking.view for every role definition, tracking.manage (it spends the keys of the instance) for
 * ROLE_ADMIN only. System roles get them from PermissionService; their rows are updated for display. Idempotent,
 * data only.
 */
final class Version20261228000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Tracking: tracking.view for all role definitions, tracking.manage for ROLE_ADMIN';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('UPDATE role_definition SET permissions = JSON_ARRAY_APPEND(permissions, \'$\', \'tracking.view\') WHERE NOT JSON_CONTAINS(permissions, JSON_QUOTE(\'tracking.view\'))');
        $this->addSql('UPDATE role_definition SET permissions = JSON_ARRAY_APPEND(permissions, \'$\', \'tracking.manage\') WHERE slug = \'ROLE_ADMIN\' AND NOT JSON_CONTAINS(permissions, JSON_QUOTE(\'tracking.manage\'))');
    }

    public function down(Schema $schema): void
    {
        foreach (['tracking.view', 'tracking.manage'] as $permission) {
            $this->addSql(
                'UPDATE role_definition SET permissions = JSON_REMOVE(permissions, JSON_UNQUOTE(JSON_SEARCH(permissions, \'one\', ?))) WHERE JSON_CONTAINS(permissions, JSON_QUOTE(?))',
                [$permission, $permission],
            );
        }
    }
}
