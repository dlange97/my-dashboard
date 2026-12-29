<?php

/**
 * Runs ONE vector through NoteService::sanitizeContent() in its own process (a crash of the sanitizer must show up as a
 * non-zero exit code, not kill PHPUnit). Usage: php tests/Support/sanitize_vector.php <hostile|legitimate> <index>.
 * Prints "rejected" (422) or "accepted". Writes nothing to the database.
 */

declare(strict_types=1);

use App\Kernel;
use App\Service\NoteService;
use App\Tests\Support\HtmlVectors;
use Symfony\Component\Validator\Exception\ValidationFailedException;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

[, $kind, $index] = $_SERVER['argv'];
$vectors = $kind === 'hostile' ? HtmlVectors::hostile() : HtmlVectors::legitimate();
$html = array_values($vectors)[(int) $index];

$kernel = new Kernel('test', false);
$kernel->boot();
/** @var NoteService $service */
$service = $kernel->getContainer()->get('test.service_container')->get(NoteService::class);

$method = new ReflectionMethod($service, 'sanitizeContent');
try {
    $method->invoke($service, $html);
    echo "accepted\n";
} catch (Throwable $e) {
    if (!$e instanceof ValidationFailedException) {
        throw $e;
    }
    echo "rejected\n";
}
