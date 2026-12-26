<?php

declare(strict_types=1);

namespace App\Command;

use App\Entity\User;
use App\Repository\RefreshTokenRepository;
use App\Repository\UserRepository;
use App\Security\PermissionService;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * SEC-02: the only way to give or take away the platform role (`platform.manage`).
 *
 *   app:platform:grant <email>    adds ROLE_PLATFORM to an existing, active account
 *   app:platform:revoke <email>   removes it and ends the account's sessions
 *
 * Shared base for both commands (see PlatformGrantCommand / PlatformRevokeCommand).
 */
abstract class PlatformRoleCommand extends Command
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly UserRepository $userRepository,
        private readonly RefreshTokenRepository $refreshTokenRepository,
        private readonly LoggerInterface $logger,
    ) {
        parent::__construct();
    }

    abstract protected function grants(): bool;

    protected function configure(): void
    {
        $this->addArgument('email', InputArgument::REQUIRED, 'E-mail of an existing account');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io    = new SymfonyStyle($input, $output);
        $email = trim((string) $input->getArgument('email'));
        $user  = $this->userRepository->findByEmail($email);

        if ($user === null) {
            $io->error('No account with this e-mail.');

            return Command::FAILURE;
        }

        $roles = $user->getStoredRoles();
        $has   = in_array(PermissionService::ROLE_PLATFORM, $roles, true);

        if ($this->grants()) {
            if ($user->getStatus() !== User::STATUS_ACTIVE) {
                $io->error('Only an active account can become a platform operator.');

                return Command::FAILURE;
            }
            if ($has) {
                $io->note('The account already has the platform role.');

                return Command::SUCCESS;
            }
            $user->setRoles([...$roles, PermissionService::ROLE_PLATFORM]);
        } else {
            if (!$has) {
                $io->note('The account has no platform role.');

                return Command::SUCCESS;
            }
            $user->setRoles(array_values(array_filter(
                $roles,
                static fn (string $r): bool => $r !== PermissionService::ROLE_PLATFORM,
            )));
        }

        $this->em->flush();
        if (!$this->grants()) {
            // The access token may carry platform.manage for up to 15 minutes; the refresh token must not renew it.
            $this->refreshTokenRepository->revokeAllForUser($user, new \DateTimeImmutable());
        }

        $this->logger->warning($this->grants() ? 'Platform role granted.' : 'Platform role revoked.', [
            'userId' => $user->getId(),
        ]);
        $io->success($this->grants() ? 'Platform role granted.' : 'Platform role revoked (sessions ended).');

        return Command::SUCCESS;
    }
}
