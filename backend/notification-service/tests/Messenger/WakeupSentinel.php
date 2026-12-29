<?php

declare(strict_types=1);

namespace App\Tests\Messenger;

/** Test double: if unserialize() ever instantiated it, __wakeup would flip the flag. */
final class WakeupSentinel
{
    public static bool $woken = false;

    public function __wakeup(): void
    {
        self::$woken = true;
    }
}
