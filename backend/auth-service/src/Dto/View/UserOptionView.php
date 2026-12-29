<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Active user of the instance for pickers (sharing). */
#[OA\Schema(required: ['id', 'email'])]
final class UserOptionView
{
    public string $id;
    public string $email;
    public ?string $firstName;
    public ?string $lastName;
}
