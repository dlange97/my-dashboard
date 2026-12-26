<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

use Doctrine\ORM\Mapping as ORM;

/** `version` column of a LiveVersionedInterface aggregate (migration: INT NOT NULL DEFAULT 1). */
trait LiveVersionTrait
{
    #[ORM\Column(type: 'integer', options: ['default' => 1, 'unsigned' => true])]
    private int $version = 1;

    public function getVersion(): int
    {
        return $this->version;
    }

    public function bumpVersion(): void
    {
        ++$this->version;
    }
}
