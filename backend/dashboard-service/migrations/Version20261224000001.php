<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * C-backend: checklists with offline sync (C0). Eleven NEW tables, nothing existing is touched: safe for a rolling
 * deploy (old code ignores them). Every table has `instance_id NOT NULL` (K4, SR-C4). `checklist_change` holds only
 * references (no content, SR-C11) and `checklist_sync_op` only the hash and the status of an operation (SR-C6);
 * both have a 90-day retention (app:checklists:purge).
 */
final class Version20261224000001 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'checklists: templates, runs, shares, run events, change log, sync idempotency, participants';
    }

    /** MySQL DDL commits implicitly: a wrapping transaction would only break the nesting level. */
    public function isTransactional(): bool
    {
        return false;
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE checklist_change (instance_id VARCHAR(36) NOT NULL, change_seq BIGINT NOT NULL, kind VARCHAR(24) NOT NULL, entity_type VARCHAR(16) NOT NULL, entity_id VARCHAR(36) NOT NULL, template_id VARCHAR(36) DEFAULT NULL, run_id VARCHAR(36) DEFAULT NULL, recipient_user_id VARCHAR(64) DEFAULT NULL, actor_user_id VARCHAR(64) DEFAULT NULL, created_at DATETIME NOT NULL, INDEX idx_cl_change_created_at (created_at), INDEX idx_cl_change_entity (instance_id, entity_type, entity_id), PRIMARY KEY (instance_id, change_seq)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_change_counter (instance_id VARCHAR(36) NOT NULL, last_seq BIGINT DEFAULT 0 NOT NULL, purged_through_seq BIGINT DEFAULT 0 NOT NULL, PRIMARY KEY (instance_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_item (note VARCHAR(1000) DEFAULT NULL, required TINYINT NOT NULL, version INT NOT NULL, updated_at DATETIME NOT NULL, updated_by_user_id VARCHAR(64) NOT NULL, id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, section_id VARCHAR(36) DEFAULT NULL, text VARCHAR(500) NOT NULL, position VARCHAR(64) NOT NULL COLLATE `utf8mb4_bin`, template_id VARCHAR(36) NOT NULL, INDEX idx_cl_item_instance (instance_id), INDEX idx_cl_item_section (section_id), INDEX IDX_99EB20F95DA0FB8 (template_id), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_participant (instance_id VARCHAR(36) NOT NULL, user_id VARCHAR(64) NOT NULL, display_name VARCHAR(200) DEFAULT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (instance_id, user_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_run (status VARCHAR(16) NOT NULL, client_started_at DATETIME DEFAULT NULL, completed_by_user_id VARCHAR(64) DEFAULT NULL, completed_at DATETIME DEFAULT NULL, missing_required_count INT DEFAULT NULL, frozen_participants JSON DEFAULT NULL, version INT NOT NULL, updated_at DATETIME NOT NULL, updated_by_user_id VARCHAR(64) NOT NULL, deleted_by_user_id VARCHAR(64) DEFAULT NULL, id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, template_owner_user_id VARCHAR(64) NOT NULL, template_title VARCHAR(200) NOT NULL, template_version_at_start INT NOT NULL, title VARCHAR(200) NOT NULL, started_by_user_id VARCHAR(64) NOT NULL, started_at DATETIME NOT NULL, snapshot_source VARCHAR(8) NOT NULL, deleted_at DATETIME DEFAULT NULL, template_id VARCHAR(36) DEFAULT NULL, INDEX idx_cl_run_instance_template (instance_id, template_id, status), INDEX idx_cl_run_instance_starter (instance_id, started_by_user_id, started_at), INDEX idx_cl_run_deleted_at (deleted_at), INDEX IDX_73A197105DA0FB8 (template_id), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_run_event (id BIGINT AUTO_INCREMENT NOT NULL, instance_id VARCHAR(36) NOT NULL, type VARCHAR(32) NOT NULL, user_id VARCHAR(64) NOT NULL, server_at DATETIME NOT NULL, run_item_id VARCHAR(36) DEFAULT NULL, from_value VARCHAR(16) DEFAULT NULL, to_value VARCHAR(16) DEFAULT NULL, device_id VARCHAR(36) DEFAULT NULL, op_id VARCHAR(36) DEFAULT NULL, client_at DATETIME DEFAULT NULL, run_id VARCHAR(36) NOT NULL, INDEX idx_cl_run_event_instance (instance_id), INDEX IDX_7206B7C984E3FEC4 (run_id), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_run_item (note VARCHAR(1000) DEFAULT NULL, state VARCHAR(16) NOT NULL, state_changed_by_user_id VARCHAR(64) DEFAULT NULL, state_changed_at DATETIME DEFAULT NULL, client_state_changed_at DATETIME DEFAULT NULL, version INT NOT NULL, updated_at DATETIME NOT NULL, updated_by_user_id VARCHAR(64) NOT NULL, id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, source_item_id VARCHAR(36) DEFAULT NULL, section_id VARCHAR(36) DEFAULT NULL, section_title VARCHAR(100) DEFAULT NULL, text VARCHAR(500) NOT NULL, required TINYINT NOT NULL, position VARCHAR(64) NOT NULL COLLATE `utf8mb4_bin`, ad_hoc TINYINT NOT NULL, run_id VARCHAR(36) NOT NULL, INDEX idx_cl_run_item_instance (instance_id), INDEX IDX_DEE106F884E3FEC4 (run_id), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_section (version INT NOT NULL, updated_at DATETIME NOT NULL, updated_by_user_id VARCHAR(64) NOT NULL, id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, title VARCHAR(100) NOT NULL, position VARCHAR(64) NOT NULL COLLATE `utf8mb4_bin`, template_id VARCHAR(36) NOT NULL, INDEX idx_cl_section_instance (instance_id), INDEX IDX_4114BA155DA0FB8 (template_id), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_sync_op (user_id VARCHAR(64) NOT NULL, instance_id VARCHAR(36) NOT NULL, op_id VARCHAR(36) NOT NULL, op_hash VARCHAR(64) NOT NULL, status VARCHAR(16) NOT NULL, code VARCHAR(32) DEFAULT NULL, created_at DATETIME NOT NULL, INDEX idx_cl_sync_op_created_at (created_at), PRIMARY KEY (user_id, instance_id, op_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_template (version INT NOT NULL, description VARCHAR(2000) DEFAULT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, updated_by_user_id VARCHAR(64) NOT NULL, deleted_by_user_id VARCHAR(64) DEFAULT NULL, id VARCHAR(36) NOT NULL, instance_id VARCHAR(36) NOT NULL, owner_user_id VARCHAR(64) NOT NULL, title VARCHAR(200) NOT NULL, deleted_at DATETIME DEFAULT NULL, INDEX idx_cl_template_instance_owner (instance_id, owner_user_id), INDEX idx_cl_template_deleted_at (deleted_at), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE checklist_template_share (revoked_at DATETIME DEFAULT NULL, revoked_by_user_id VARCHAR(64) DEFAULT NULL, user_id VARCHAR(64) NOT NULL, instance_id VARCHAR(36) NOT NULL, granted_at DATETIME NOT NULL, granted_by_user_id VARCHAR(64) NOT NULL, template_id VARCHAR(36) NOT NULL, INDEX idx_cl_share_instance_user (instance_id, user_id), INDEX IDX_57D4D6505DA0FB8 (template_id), PRIMARY KEY (template_id, user_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('ALTER TABLE checklist_item ADD CONSTRAINT FK_99EB20F95DA0FB8 FOREIGN KEY (template_id) REFERENCES checklist_template (id) ON DELETE CASCADE');
        $this->addSql('ALTER TABLE checklist_run ADD CONSTRAINT FK_73A197105DA0FB8 FOREIGN KEY (template_id) REFERENCES checklist_template (id) ON DELETE SET NULL');
        $this->addSql('ALTER TABLE checklist_run_event ADD CONSTRAINT FK_7206B7C984E3FEC4 FOREIGN KEY (run_id) REFERENCES checklist_run (id) ON DELETE CASCADE');
        $this->addSql('ALTER TABLE checklist_run_item ADD CONSTRAINT FK_DEE106F884E3FEC4 FOREIGN KEY (run_id) REFERENCES checklist_run (id) ON DELETE CASCADE');
        $this->addSql('ALTER TABLE checklist_section ADD CONSTRAINT FK_4114BA155DA0FB8 FOREIGN KEY (template_id) REFERENCES checklist_template (id) ON DELETE CASCADE');
        $this->addSql('ALTER TABLE checklist_template_share ADD CONSTRAINT FK_57D4D6505DA0FB8 FOREIGN KEY (template_id) REFERENCES checklist_template (id) ON DELETE CASCADE');
    }

    public function down(Schema $schema): void
    {
        foreach (['checklist_run_event', 'checklist_run_item', 'checklist_run', 'checklist_template_share', 'checklist_item', 'checklist_section', 'checklist_template', 'checklist_change', 'checklist_change_counter', 'checklist_sync_op', 'checklist_participant'] as $table) {
            $this->addSql('DROP TABLE ' . $table);
        }
    }
}
