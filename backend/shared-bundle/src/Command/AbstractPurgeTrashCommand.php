<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Command;

use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableInterface;
use MyDashboard\Shared\SoftDelete\SoftDeleteFilter;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * `app:purge-trash [--older-than=30d] [--dry-run]` (contract K6).
 *
 * Permanently deletes entities that have been in the trash longer than the given age. Runs
 * through the ORM (remove + flush in batches), so cascades such as shopping list products apply.
 * Meant for cron / scheduler; the `soft_delete` filter is never active here.
 */
abstract class AbstractPurgeTrashCommand extends Command
{
    private const BATCH_SIZE = 200;

    public function __construct(private readonly EntityManagerInterface $em)
    {
        parent::__construct();
    }

    /** @return list<class-string<SoftDeletableInterface>> */
    abstract protected function trashableEntities(): array;

    protected function configure(): void
    {
        $this
            ->setDescription('Permanently deletes items that have been in the trash longer than --older-than.')
            ->addOption('older-than', null, InputOption::VALUE_REQUIRED, 'Age in days ("30d") or hours ("12h")', '30d')
            ->addOption('dry-run', null, InputOption::VALUE_NONE, 'Only count the items that would be deleted');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);

        try {
            $cutoff = self::cutoff((string) $input->getOption('older-than'), new \DateTimeImmutable());
        } catch (\InvalidArgumentException $e) {
            $io->error($e->getMessage());

            return Command::FAILURE;
        }

        $dryRun = (bool) $input->getOption('dry-run');
        $rows = [];

        SoftDeleteFilter::withoutFilter($this->em, function () use ($cutoff, $dryRun, &$rows): void {
            foreach ($this->trashableEntities() as $class) {
                $rows[] = [$class, $this->purge($class, $cutoff, $dryRun)];
            }
        });

        $io->table(['Entity', $dryRun ? 'Would delete' : 'Deleted'], $rows);
        $io->success(sprintf('Trash purged (cutoff %s)%s.', $cutoff->format(\DATE_ATOM), $dryRun ? ' [dry-run]' : ''));

        return Command::SUCCESS;
    }

    /** @throws \InvalidArgumentException */
    public static function cutoff(string $olderThan, \DateTimeImmutable $now): \DateTimeImmutable
    {
        if (preg_match('/^(\d{1,4})([dh])$/', trim($olderThan), $m) !== 1) {
            throw new \InvalidArgumentException('Invalid --older-than value. Use e.g. "30d" or "12h".');
        }

        $unit = $m[2] === 'd' ? 'days' : 'hours';

        return $now->modify(sprintf('-%d %s', (int) $m[1], $unit));
    }

    /** @param class-string<SoftDeletableInterface> $class */
    private function purge(string $class, \DateTimeImmutable $cutoff, bool $dryRun): int
    {
        $query = $this->em->createQueryBuilder()
            ->select('t')
            ->from($class, 't')
            ->andWhere('t.deletedAt IS NOT NULL')
            ->andWhere('t.deletedAt < :cutoff')
            ->setParameter('cutoff', $cutoff)
            ->setMaxResults(self::BATCH_SIZE);

        if ($dryRun) {
            return (int) $this->em->createQueryBuilder()
                ->select('COUNT(t)')
                ->from($class, 't')
                ->andWhere('t.deletedAt IS NOT NULL')
                ->andWhere('t.deletedAt < :cutoff')
                ->setParameter('cutoff', $cutoff)
                ->getQuery()
                ->getSingleScalarResult();
        }

        $deleted = 0;
        do {
            /** @var list<object> $batch */
            $batch = $query->getQuery()->getResult();
            foreach ($batch as $entity) {
                $this->em->remove($entity);
            }
            $this->em->flush();
            $this->em->clear();
            $deleted += count($batch);
        } while (count($batch) === self::BATCH_SIZE);

        return $deleted;
    }
}
