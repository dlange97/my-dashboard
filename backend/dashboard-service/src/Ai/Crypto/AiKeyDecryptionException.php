<?php

declare(strict_types=1);

namespace App\Ai\Crypto;

/** A stored ciphertext cannot be decrypted (unknown version, wrong key, wrong context, tampering). No data in the message. */
final class AiKeyDecryptionException extends \RuntimeException
{
    public function __construct()
    {
        parent::__construct('Stored AI key cannot be decrypted.');
    }
}
