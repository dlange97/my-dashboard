<?php

use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__) . '/vendor/autoload.php';

// Tests sign their own JWTs: throw-away key pair in var/jwt-test (never the service keys).
\MyDashboard\Shared\Testing\TestJwtKeyPair::install(dirname(__DIR__));

if (method_exists(Dotenv::class, 'bootEnv')) {
    $projectDir = dirname(__DIR__);
    $dotenv = new Dotenv();
    $defaultEnv = $projectDir . '/.env';
    $testEnv = $projectDir . '/.env.test';

    if (is_file($defaultEnv)) {
        $dotenv->bootEnv($defaultEnv);
    } elseif (is_file($testEnv)) {
        $dotenv->bootEnv($testEnv);
    } else {
        $_SERVER['APP_ENV'] = $_SERVER['APP_ENV'] ?? $_ENV['APP_ENV'] ?? 'test';
        $_SERVER['APP_DEBUG'] = $_SERVER['APP_DEBUG'] ?? $_ENV['APP_DEBUG'] ?? '1';
    }
}

if (!empty($_SERVER['APP_DEBUG'])) {
    umask(0000);
}

// Tracking is off by default (the containers export 0): tests run it switched on; no request ever leaves (mocks).
$_SERVER['TRACKING_ENABLED'] = $_ENV['TRACKING_ENABLED'] = '1';
putenv('TRACKING_ENABLED=1');

// W9: throw-away key of the AI integrations (random per run, never the real compose secret).
$aiKeyDir = dirname(__DIR__) . '/var/ai-keys-test';
if (!is_dir($aiKeyDir)) {
    mkdir($aiKeyDir, 0o700, true);
}
$aiKeyFile = $aiKeyDir . '/AI_KEYS_ENCRYPTION_KEY';
file_put_contents($aiKeyFile, base64_encode(random_bytes(32)));
$_SERVER['AI_KEYS_ENCRYPTION_KEY_FILE'] = $_ENV['AI_KEYS_ENCRYPTION_KEY_FILE'] = $aiKeyFile;
putenv('AI_KEYS_ENCRYPTION_KEY_FILE=' . $aiKeyFile);
