<?php

declare(strict_types=1);

namespace App\Command;

use App\Service\AiIntegrationService;
use App\Tracking\TrackingStore;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * `app:ai-integrations:purge-instance <instanceId>`: physical removal of all AI keys of a decommissioned instance (SR-21).
 * Each deletion leaves an audit row (actor `system`).
 */
#[AsCommand(name: 'app:ai-integrations:purge-instance', description: 'Deletes every AI integration (encrypted key) of an instance.')]
final class AiIntegrationsPurgeInstanceCommand extends Command
{
    public function __construct(private readonly AiIntegrationService $service, private readonly TrackingStore $tracking)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addArgument('instanceId', InputArgument::REQUIRED, 'Instance UUID');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);
        $instanceId = (string) $input->getArgument('instanceId');
        if (preg_match('/^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/', $instanceId) !== 1) {
            $io->error('instanceId must be a UUID.');

            return Command::FAILURE;
        }

        // Tracking data of the instance, including queued runs (SR-T23).
        $this->tracking->cancelRunsOfInstance(strtolower($instanceId));
        $io->success(sprintf('Deleted %d AI integration(s) of instance %s.', $this->service->deleteAllForInstance(strtolower($instanceId), 'system'), strtolower($instanceId)));

        return Command::SUCCESS;
    }
}
