<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live\Doctrine;

use Doctrine\DBAL\Driver\Connection;
use Doctrine\DBAL\Driver\Middleware\AbstractConnectionMiddleware;
use MyDashboard\Shared\Live\LiveChangeDispatcher;

/** @internal */
final class LiveTransactionConnection extends AbstractConnectionMiddleware
{
    public function __construct(Connection $connection, private readonly LiveChangeDispatcher $dispatcher)
    {
        parent::__construct($connection);
    }

    public function commit(): void
    {
        parent::commit();
        $this->dispatcher->committed();
    }

    public function rollBack(): void
    {
        try {
            parent::rollBack();
        } finally {
            $this->dispatcher->rolledBack();
        }
    }
}
