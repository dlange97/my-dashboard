<?php

declare(strict_types=1);

namespace App\Service;

use Symfony\Component\Validator\Exception\ValidationFailedException;
use MyDashboard\Shared\Validation\Violation;
use App\Entity\User;
use App\Repository\UserRepository;
use App\Service\Locale\LanguagePolicy;

final class UserProfileService
{
    public function __construct(
        private readonly UserRepository $userRepository,
        private readonly DashboardLayoutNormalizer $layoutNormalizer,
        private readonly LanguagePolicy $languagePolicy,
    ) {
    }

    /**
     * @param array<string, mixed> $data
     * @throws ValidationFailedException
     */
    public function updateProfile(User $user, array $data): User
    {
        if (array_key_exists('language', $data)) {
            $lang = $this->languagePolicy->normalizeOrFail($data['language']);
            $user->setLanguage($lang);
        }

        if (array_key_exists('firstName', $data)) {
            $user->setFirstName($data['firstName'] !== null ? trim((string) $data['firstName']) : null);
        }

        if (array_key_exists('lastName', $data)) {
            $user->setLastName($data['lastName'] !== null ? trim((string) $data['lastName']) : null);
        }

        if (array_key_exists('dashboardLayout', $data)) {
            $normalizedLayout = $this->layoutNormalizer->normalize($data['dashboardLayout']);
            if ($normalizedLayout === false) {
                throw Violation::exception('dashboardLayout', 'Invalid dashboardLayout payload.');
            }
            if (is_array($normalizedLayout) && !array_key_exists('hidden', $normalizedLayout)) {
                // Clients that do not know `hidden` (older web/mobile) must not reset it.
                $previousHidden = $user->getDashboardLayout()['hidden'] ?? null;
                if (is_array($previousHidden)) {
                    $normalizedLayout['hidden'] = $previousHidden;
                }
            }
            $user->setDashboardLayout($normalizedLayout);
        }

        $this->userRepository->save($user, true);

        return $user;
    }
}
