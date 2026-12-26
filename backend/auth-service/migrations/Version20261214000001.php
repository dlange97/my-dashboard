<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * K1: refresh tokens (hash only, rotation families). Additive, safe for rolling deploy.
 */
final class Version20261214000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'K1: create refresh_token table (hashed tokens, rotation families)';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE refresh_token (id INT AUTO_INCREMENT NOT NULL, token_hash VARCHAR(64) NOT NULL, family_id VARCHAR(36) NOT NULL, expires_at DATETIME NOT NULL, created_at DATETIME NOT NULL, used_at DATETIME DEFAULT NULL, revoked_at DATETIME DEFAULT NULL, user_id VARCHAR(36) NOT NULL, INDEX idx_refresh_token_family (family_id), INDEX idx_refresh_token_expires_at (expires_at), UNIQUE INDEX uniq_refresh_token_hash (token_hash), INDEX IDX_C74F2195A76ED395 (user_id), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('ALTER TABLE refresh_token ADD CONSTRAINT FK_C74F2195A76ED395 FOREIGN KEY (user_id) REFERENCES `user` (id) ON DELETE CASCADE');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE refresh_token DROP FOREIGN KEY FK_C74F2195A76ED395');
        $this->addSql('DROP TABLE refresh_token');
    }
}
