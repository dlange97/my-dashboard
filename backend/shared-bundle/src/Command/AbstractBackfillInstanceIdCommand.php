<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Command;

use MyDashboard\Shared\Instance\BackfillTarget;
use MyDashboard\Shared\Instance\InstanceBackfiller;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * `app:backfill-instance-id <file>` (contract K4).
 *
 * <file> is the JSON produced by auth-service `app:export-user-instances`:
 * { "users": { "<userId>": "<instanceId>", ... }, ... }.
 * No cross-database queries: every service reads the exported map.
 */
abstract class AbstractBackfillInstanceIdCommand extends Command
{
    private const MAX_ID_LENGTH = 36;

    public function __construct(private readonly InstanceBackfiller $backfiller)
    {
        parent::__construct();
    }

    /** @return list<BackfillTarget> tables of this service, parents before children */
    abstract protected function targets(): array;

    protected function configure(): void
    {
        $this
            ->setDescription('Fills NULL instance_id values from the userId => instanceId map exported by auth-service.')
            ->addArgument('file', InputArgument::REQUIRED, 'Path to the JSON exported by auth-service app:export-user-instances')
            ->addOption('dry-run', null, InputOption::VALUE_NONE, 'Only count the rows that would be updated');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io     = new SymfonyStyle($input, $output);
        $file   = (string) $input->getArgument('file');
        $dryRun = (bool) $input->getOption('dry-run');

        try {
            $map = $this->readMap($file);
        } catch (\InvalidArgumentException $e) {
            $io->error($e->getMessage());

            return Command::FAILURE;
        }

        $result = $this->backfiller->backfill($map, $this->targets(), $dryRun);

        $rows = [];
        foreach ($result as $table => $count) {
            $rows[] = [$table, $count];
        }
        $io->table(['table', $dryRun ? 'rows to update' : 'rows updated'], $rows);
        $io->success(sprintf('%s: %d user mappings processed.', $dryRun ? 'Dry run' : 'Backfill done', count($map)));

        return Command::SUCCESS;
    }

    /** @return array<string, string> */
    private function readMap(string $file): array
    {
        if (!is_file($file) || !is_readable($file)) {
            throw new \InvalidArgumentException(sprintf('File "%s" does not exist or is not readable.', $file));
        }

        try {
            $data = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException $e) {
            throw new \InvalidArgumentException('Invalid JSON: ' . $e->getMessage(), 0, $e);
        }

        $users = is_array($data) ? ($data['users'] ?? null) : null;
        if (!is_array($users)) {
            throw new \InvalidArgumentException('Missing "users" object (userId => instanceId).');
        }

        $map = [];
        foreach ($users as $userId => $instanceId) {
            $userId = (string) $userId;
            if (!is_string($instanceId) || !$this->isValidId($userId) || !$this->isValidId($instanceId)) {
                throw new \InvalidArgumentException(sprintf('Invalid mapping entry for user "%s".', $userId));
            }
            $map[$userId] = $instanceId;
        }

        return $map;
    }

    private function isValidId(string $value): bool
    {
        return $value !== '' && strlen($value) <= self::MAX_ID_LENGTH && preg_match('/^[A-Za-z0-9-]+$/', $value) === 1;
    }
}
