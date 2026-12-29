<?php

declare(strict_types=1);

namespace App\Command;

use App\Entity\Instance;
use App\Entity\User;
use App\Repository\InstanceRepository;
use App\Repository\UserRepository;
use App\Security\PermissionService;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Question\Question;
use Symfony\Component\Console\Style\SymfonyStyle;
use Symfony\Component\PasswordHasher\Hasher\UserPasswordHasherInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Validator\Validator\ValidatorInterface;

/**
 * Bootstrap of a new installation: an instance with its first administrator. Server console only (there is no
 * public sign-up); further people are invited from the application.
 *
 * The password is asked for on a hidden prompt, so it lands neither in the shell history nor in the process list.
 */
#[AsCommand(name: 'app:create-instance', description: 'Create an instance and its first administrator')]
class CreateInstanceCommand extends Command
{
    private const MIN_PASSWORD_LENGTH = 12;

    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly InstanceRepository $instances,
        private readonly UserRepository $users,
        private readonly UserPasswordHasherInterface $passwordHasher,
        private readonly ValidatorInterface $validator,
        private readonly LoggerInterface $logger,
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this
            ->addOption('name', null, InputOption::VALUE_REQUIRED, 'Instance name (required)')
            ->addOption('subdomain', null, InputOption::VALUE_REQUIRED, 'Instance subdomain (required)')
            ->addOption('email', null, InputOption::VALUE_REQUIRED, 'E-mail of the administrator (required)');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);
        $name = trim((string) $input->getOption('name'));
        $subdomain = strtolower(trim((string) $input->getOption('subdomain')));
        $email = trim((string) $input->getOption('email'));
        if ($name === '' || $subdomain === '' || $email === '') {
            $io->error('--name, --subdomain and --email are required.');

            return Command::INVALID;
        }
        if (!$input->isInteractive()) {
            $io->error('Run this command interactively: the password is asked for on a hidden prompt.');

            return Command::INVALID;
        }
        if ($this->instances->findBySubdomain($subdomain) !== null) {
            $io->error('This subdomain is already taken.');

            return Command::FAILURE;
        }
        if ($this->users->findOneBy(['email' => $email]) !== null) {
            $io->error('An account with this e-mail already exists.');

            return Command::FAILURE;
        }

        $password = $this->askPassword($io, sprintf('Password (at least %d characters)', self::MIN_PASSWORD_LENGTH));
        if (mb_strlen($password) < self::MIN_PASSWORD_LENGTH) {
            $io->error('The password is too short.');

            return Command::INVALID;
        }
        if ($this->askPassword($io, 'Repeat the password') !== $password) {
            $io->error('The passwords differ.');

            return Command::INVALID;
        }

        $instance = new Instance();
        $instance->setId((string) Uuid::v4());
        $instance->setName($name);
        $instance->setSubdomain($subdomain);

        $user = new User();
        $user->setId((string) Uuid::v4());
        $user->setEmail($email);
        $user->setRoles([PermissionService::ROLE_ADMIN]);
        $user->setPassword($this->passwordHasher->hashPassword($user, $password));
        $user->setInstanceId($instance->getId());
        $user->addInstance($instance);

        foreach ([$instance, $user] as $entity) {
            $errors = $this->validator->validate($entity);
            if (count($errors) > 0) {
                $io->error((string) $errors);

                return Command::INVALID;
            }
        }

        $this->em->persist($instance);
        $this->em->persist($user);
        $this->em->flush(); // one transaction
        // Audit trail without the e-mail address.
        $this->logger->warning('auth.instance_created_from_console', ['userId' => $user->getId(), 'instanceId' => $instance->getId()]);

        $io->success(sprintf('Instance "%s" created with the administrator "%s".', $name, $email));

        return Command::SUCCESS;
    }

    private function askPassword(SymfonyStyle $io, string $label): string
    {
        $question = new Question($label);
        $question->setHidden(true);
        $question->setHiddenFallback(false); // never echo the password on a terminal that cannot hide it

        return (string) $io->askQuestion($question);
    }
}
