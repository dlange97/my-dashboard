<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live\Doctrine;

use Doctrine\DBAL\Driver;
use Doctrine\DBAL\Driver\Connection;
use Doctrine\DBAL\Driver\Middleware;
use Doctrine\DBAL\Driver\Middleware\AbstractDriverMiddleware;
use MyDashboard\Shared\Live\LiveChangeDispatcher;

/**
 * DBAL driver middleware (SR-L10): tells the LiveChangeDispatcher when the OUTERMOST transaction commits or rolls
 * back. DBAL calls the driver's beginTransaction/commit/rollBack only for the outermost level (nested levels are
 * savepoints), so a live change staged inside an explicit transaction leaves only after the real commit.
 * Register with the `doctrine.middleware` tag.
 */
final readonly class LiveTransactionMiddleware implements Middleware
{
    public function __construct(private LiveChangeDispatcher $dispatcher)
    {
    }

    public function wrap(Driver $driver): Driver
    {
        $dispatcher = $this->dispatcher;

        return new class ($driver, $dispatcher) extends AbstractDriverMiddleware {
            public function __construct(Driver $driver, private readonly LiveChangeDispatcher $dispatcher)
            {
                parent::__construct($driver);
            }

            public function connect(#[\SensitiveParameter] array $params): Connection
            {
                return new LiveTransactionConnection(parent::connect($params), $this->dispatcher);
            }
        };
    }
}
