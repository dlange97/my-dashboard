<?php

declare(strict_types=1);

namespace App\Command;

use App\Ai\Crypto\AiKeyCipher;
use App\Ai\Crypto\AiKeysUnavailableException;
use App\Ai\Crypto\KeyringLoader;
use Doctrine\DBAL\Connection;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * `app:ai-keys:status`: which key versions this container knows and how many rows use each (rotation step 2 and 5).
 * Prints version NAMES and counts only.
 */
#[AsCommand(name: 'app:ai-keys:status', description: 'Shows the known AI key versions and how many stored keys use each.')]
final class AiKeysStatusCommand extends Command
{
    public function __construct(private readonly KeyringLoader $loader, private readonly Connection $connection)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);
        try {
            $ring = $this->loader->load();
        } catch (AiKeysUnavailableException $e) {
            $io->error(sprintf('The encryption key is not available (%s).', $e->reason()));

            return Command::FAILURE;
        }
        $known = $ring->versions();
        $current = $ring->currentVersion();
        $ring->wipe();

        $counts = [];
        /** @var list<string> $values */
        $values = $this->connection->fetchFirstColumn('SELECT api_key_encrypted FROM ai_integration');
        foreach ($values as $stored) {
            $version = AiKeyCipher::versionOf($stored) ?? 'unknown';
            $counts[$version] = ($counts[$version] ?? 0) + 1;
        }

        $io->writeln(sprintf('Known versions: %s. Current: %s.', implode(', ', $known), $current));
        $rows = [];
        foreach ($counts as $version => $count) {
            $rows[] = [$version, $count, in_array($version, $known, true) ? 'yes' : 'NO'];
        }
        $io->table(['Version in rows', 'Rows', 'Key known'], $rows);

        return Command::SUCCESS;
    }
}
