<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * G1: result cache of the geocoding proxy (GEO-P15/P17). New table only, safe for rolling deploy (old code never
 * reads it). Key = HMAC-SHA256 hex (no query text), payload = normalized JSON <= 4 KiB. No entity: excluded from
 * the ORM schema diff by doctrine.dbal.schema_filter, like rate_limit_log.
 */
final class Version20261224000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'G1: geocode_cache (geocoding proxy result cache)';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql(<<<'SQL'
            CREATE TABLE geocode_cache (
                cache_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                payload VARCHAR(4096) NOT NULL,
                expires_at DATETIME NOT NULL,
                created_at DATETIME NOT NULL,
                PRIMARY KEY (cache_key),
                INDEX idx_geocode_cache_expires_at (expires_at),
                INDEX idx_geocode_cache_created_at (created_at)
            ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE = InnoDB
            SQL);
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE geocode_cache');
    }
}
