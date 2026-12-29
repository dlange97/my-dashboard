<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * W10 / SR-C27: session transport of a refresh token family (`web` = cookies, `mobile` = body).
 *
 * Expand step only, safe for a rolling deploy: a nullable column, no backfill. The stored data cannot tell
 * whether an existing family was issued by cookie or in the body, so existing rows stay NULL and the family
 * is bound to the transport of its first refresh after the deploy (RefreshTokenManager::rotate). With the
 * transport split in the same release that first refresh cannot be forged by a web script (it never sees the
 * httpOnly cookie, and a token client is no longer served from the cookie). Tokens written by an old pod
 * during the rollout are NULL too and are handled the same way.
 *
 * Contract step (later release, after the longest session TTL has passed): NOT NULL.
 */
final class Version20261223000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'SR-C27: refresh_token.client_type (nullable, bound on first refresh for legacy families)';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE refresh_token ADD client_type VARCHAR(16) DEFAULT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE refresh_token DROP client_type');
    }
}
