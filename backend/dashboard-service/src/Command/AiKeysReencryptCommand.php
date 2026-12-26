<?php

declare(strict_types=1);

namespace App\Command;

use App\Ai\Crypto\AiKeyCipher;
use App\Ai\Crypto\AiKeyDecryptionException;
use App\Ai\Crypto\AiKeysUnavailableException;
use App\Ai\Crypto\KeyringLoader;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * `app:ai-keys:reencrypt [--dry-run] [--batch=100]`: moves every stored key to the CURRENT keyring version (SR-6).
 * Step 4 of the rotation runbook (docs/deploy.md). Idempotent; each row is updated conditionally
 * (`WHERE api_key_encrypted = <old>`), so a concurrent save by a user is never overwritten. Prints counts per version
 * and ids of rows it could not process, never a key or a ciphertext.
 */
#[AsCommand(name: 'app:ai-keys:reencrypt', description: 'Re-encrypts stored AI API keys with the current key version (rotation).')]
final class AiKeysReencryptCommand extends Command
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly Connection $connection,
        private readonly AiKeyCipher $cipher,
        private readonly KeyringLoader $loader,
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this
            ->addOption('dry-run', null, InputOption::VALUE_NONE, 'Only report what would be changed')
            ->addOption('batch', null, InputOption::VALUE_REQUIRED, 'Rows per batch', '100');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);
        $dryRun = (bool) $input->getOption('dry-run');
        $batch = max(1, min(1000, (int) $input->getOption('batch')));

        try {
            $ring = $this->loader->load();
            $current = $ring->currentVersion();
            $ring->wipe();
        } catch (AiKeysUnavailableException $e) {
            $io->error(sprintf('The encryption key is not available (%s). Nothing was changed.', $e->reason()));

            return Command::FAILURE;
        }

        $before = $this->countPerVersion();
        $moved = 0;
        $failed = [];
        $lastId = '';

        while (true) {
            /** @var list<array{id: string, instance_id: string, provider: string, api_key_encrypted: string}> $rows */
            $rows = $this->connection->fetchAllAssociative(
                'SELECT id, instance_id, provider, api_key_encrypted FROM ai_integration WHERE id > :last AND api_key_encrypted NOT LIKE :current ORDER BY id LIMIT ' . $batch,
                ['last' => $lastId, 'current' => $current . ':%'],
            );
            if ($rows === []) {
                break;
            }

            foreach ($rows as $row) {
                $lastId = $row['id'];
                $provider = \App\Ai\AiProvider::tryFrom($row['provider']);
                if ($provider === null) {
                    $failed[] = $row['id'];
                    continue;
                }
                try {
                    $new = $this->cipher->reencrypt($row['api_key_encrypted'], $row['instance_id'], $provider);
                } catch (AiKeyDecryptionException | AiKeysUnavailableException) {
                    $failed[] = $row['id'];
                    continue;
                }
                if ($dryRun) {
                    ++$moved;
                    continue;
                }
                $moved += $this->connection->executeStatement(
                    'UPDATE ai_integration SET api_key_encrypted = :new WHERE id = :id AND api_key_encrypted = :old',
                    ['new' => $new, 'id' => $row['id'], 'old' => $row['api_key_encrypted']],
                );
            }
            $this->em->clear();
        }

        $table = [];
        foreach ($this->countPerVersion() as $version => $count) {
            $table[] = [$version, $before[$version] ?? 0, $count];
        }
        $io->table(['Key version', 'Rows before', 'Rows after'], $table);
        $io->writeln(sprintf('Current key version: %s. %s: %d. Not processed: %d.', $current, $dryRun ? 'Would re-encrypt' : 'Re-encrypted', $moved, count($failed)));
        if ($failed !== []) {
            $io->warning('Rows that could not be decrypted (unknown key version, wrong key or damaged data): ' . implode(', ', $failed));

            return Command::FAILURE;
        }

        return Command::SUCCESS;
    }

    /** @return array<string, int> */
    private function countPerVersion(): array
    {
        $counts = [];
        /** @var list<string> $values */
        $values = $this->connection->fetchFirstColumn('SELECT api_key_encrypted FROM ai_integration');
        foreach ($values as $stored) {
            $version = AiKeyCipher::versionOf($stored) ?? 'unknown';
            $counts[$version] = ($counts[$version] ?? 0) + 1;
        }
        ksort($counts);

        return $counts;
    }
}
