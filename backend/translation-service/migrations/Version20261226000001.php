<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K33 / SR-L19: deactivated users whose access JWTs (iat <= revoked_at) are refused, filled from UserDeactivated
 * (MyDashboard\Shared\Security\Revocation). Not an ORM entity: kept out of schema:validate by schema_filter.
 * Additive: old code ignores the table (rolling deploy safe). L2-03: translation-service enforces K33 too; the new code
 * fails closed (500) on authenticated requests until this migration ran, so migrate before switching the code.
 */
final class Version20261226000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K33: revoked_user (deactivated users, access JWT denylist)';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE revoked_user (user_id VARCHAR(64) NOT NULL, revoked_at INT UNSIGNED NOT NULL, PRIMARY KEY (user_id), INDEX idx_revoked_user_revoked_at (revoked_at)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE revoked_user');
    }
}
