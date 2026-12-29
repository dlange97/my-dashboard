<?php

declare(strict_types=1);

namespace MyDashboard\Shared\RequestId;

use Monolog\LogRecord;
use Monolog\Processor\ProcessorInterface;

/**
 * Adds `extra.request_id` to every log record written while a request or message is processed.
 */
final readonly class RequestIdProcessor implements ProcessorInterface
{
    public function __construct(private RequestIdStorage $storage)
    {
    }

    public function __invoke(LogRecord $record): LogRecord
    {
        $requestId = $this->storage->get();
        if ($requestId !== null) {
            $record->extra['request_id'] = $requestId;
        }

        return $record;
    }
}
