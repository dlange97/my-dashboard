<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * W9: AI integrations (settings). Two NEW tables, nothing existing is touched: safe for a rolling deploy
 * (old code ignores them). `ai_integration` holds API keys of AI vendors per instance ONLY as AEAD ciphertext;
 * `instance_id` is NOT NULL and (instance_id, provider) is unique. `ai_integration_audit` is the append-only audit
 * trail (no key, no e-mail), retention 12 months (app:ai-audit:purge).
 */
final class Version20261217000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'ai_integration (encrypted API keys per instance) and ai_integration_audit';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE ai_integration (id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, provider VARCHAR(16) NOT NULL, api_key_encrypted VARCHAR(1024) NOT NULL, key_last4 VARCHAR(4) NOT NULL, enabled TINYINT NOT NULL, model VARCHAR(100) DEFAULT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, created_by VARCHAR(64) DEFAULT NULL, updated_by VARCHAR(64) DEFAULT NULL, UNIQUE INDEX uniq_ai_integration_instance_provider (instance_id, provider), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE ai_integration_audit (id VARCHAR(36) NOT NULL, occurred_at DATETIME NOT NULL, instance_id VARCHAR(36) NOT NULL, actor_user_id VARCHAR(64) DEFAULT NULL, action VARCHAR(24) NOT NULL, provider VARCHAR(16) NOT NULL, request_id VARCHAR(128) DEFAULT NULL, ip VARCHAR(45) DEFAULT NULL, INDEX idx_ai_audit_instance_time (instance_id, occurred_at), INDEX idx_ai_audit_time (occurred_at), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE ai_integration_audit');
        $this->addSql('DROP TABLE ai_integration');
    }
}
