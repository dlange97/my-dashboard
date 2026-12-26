<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Controller\AuthController;
use MyDashboard\Shared\Message\AccessRequested;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * K9: request-access goes to the instance of the host subdomain (or the `subdomain` field on a host
 * without one), always 202 with the same body, only administrators of that instance are notified.
 */
final class AccessRequestTest extends AuthWebTestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        // One container for the whole test (same EntityManager and transport service between requests).
        $this->client->disableReboot();
    }

    public function testExistingHostSubdomainNotifiesOnlyItsAdministrators(): void
    {
        [$alpha, $beta] = $this->twoInstances();

        $response = $this->requestAccess(['email' => 'new@x.test', 'firstName' => 'New'], 'alpha');
        $this->assertAccepted($response);

        $event = $this->singleEvent();
        self::assertSame(['admin@alpha.test'], array_column($event->recipients, 'email'));
        self::assertSame([$alpha], array_unique(array_column($event->recipients, 'instanceId')));
        self::assertSame('new@x.test', $event->requester['email']);
        self::assertNotContains($beta, array_column($event->recipients, 'instanceId'));
        self::assertSame(1, $this->storedRequests($alpha));
    }

    public function testUnknownSubdomainIsAcceptedButNothingIsSentNorStored(): void
    {
        $this->twoInstances();

        $this->assertAccepted($this->requestAccess(['email' => 'new@x.test'], 'ghost'));
        $this->assertAccepted($this->requestAccess(['email' => 'new@x.test', 'subdomain' => 'ghost']));

        self::assertCount(0, $this->transport()->getSent());
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM access_request'));
    }

    public function testHostWithoutSubdomainUsesTheField(): void
    {
        [, $beta] = $this->twoInstances();

        // Reserved labels (app.mydashboard.*) mean "no subdomain", like localhost or mobile.
        $this->assertAccepted($this->requestAccess(['email' => 'new@x.test', 'subdomain' => 'Beta'], 'app'));

        self::assertSame(['admin@beta.test'], array_column($this->singleEvent()->recipients, 'email'));
        self::assertSame(1, $this->storedRequests($beta));
    }

    public function testHostSubdomainWinsOverTheField(): void
    {
        $this->twoInstances();

        $this->assertAccepted($this->requestAccess(['email' => 'new@x.test', 'subdomain' => 'beta'], 'alpha'));

        self::assertSame(['admin@alpha.test'], array_column($this->singleEvent()->recipients, 'email'));
    }

    public function testMissingWorkspaceAndInvalidFieldsAre422(): void
    {
        $this->twoInstances();

        $noWorkspace = $this->requestAccess(['email' => 'new@x.test']);
        self::assertSame(422, $noWorkspace->getStatusCode());
        self::assertSame('subdomain', $this->json($noWorkspace)['violations'][0]['propertyPath']);

        $badFormat = $this->requestAccess(['email' => 'new@x.test', 'subdomain' => 'bad_name!'], 'alpha');
        self::assertSame(422, $badFormat->getStatusCode());
        self::assertSame('subdomain', $this->json($badFormat)['violations'][0]['propertyPath']);

        $noEmail = $this->requestAccess(['subdomain' => 'alpha']);
        self::assertSame(422, $noEmail->getStatusCode());
        self::assertSame('email', $this->json($noEmail)['violations'][0]['propertyPath']);

        self::assertSame(422, $this->requestAccess(['email' => 'not-an-email', 'subdomain' => 'alpha'])->getStatusCode());
        self::assertCount(0, $this->transport()->getSent());
    }

    public function testRepeatedRequestIsNotifiedOnce(): void
    {
        [$alpha] = $this->twoInstances();

        $this->assertAccepted($this->requestAccess(['email' => 'new@x.test'], 'alpha'));
        self::assertCount(1, $this->transport()->getSent());

        // The transport is reset before every request: the second one must publish nothing.
        $this->assertAccepted($this->requestAccess(['email' => 'NEW@x.test'], 'alpha'));
        self::assertCount(0, $this->transport()->getSent());
        self::assertSame(1, $this->storedRequests($alpha));
    }

    public function testCountIsPerInstanceAndForAdministratorsOnly(): void
    {
        [$alpha, $beta] = $this->twoInstances();
        $this->createUser('user@alpha.test', [$this->em()->find(\App\Entity\Instance::class, $alpha)], 'ROLE_USER', $alpha);

        $this->requestAccess(['email' => 'one@x.test'], 'alpha');
        $this->requestAccess(['email' => 'two@x.test'], 'alpha');
        $this->requestAccess(['email' => 'three@x.test'], 'beta');

        $alphaAdmin = $this->pendingCount('admin@alpha.test', $alpha);
        self::assertSame(200, $alphaAdmin->getStatusCode(), (string) $alphaAdmin->getContent());
        self::assertSame(['pending' => 2], $this->json($alphaAdmin));
        self::assertSame(['pending' => 1], $this->json($this->pendingCount('admin@beta.test', $beta)));

        $forbidden = $this->pendingCount('user@alpha.test', $alpha);
        self::assertSame(403, $forbidden->getStatusCode());
        self::assertSame('application/problem+json', $forbidden->headers->get('Content-Type'));

        // Admin of alpha asking about beta: the instance guard (K4) answers.
        self::assertSame(403, $this->pendingCount('admin@alpha.test', $beta)->getStatusCode());
    }

    /** @return array{0: string, 1: string} instance ids of alpha and beta, each with one admin */
    private function twoInstances(): array
    {
        $alpha = $this->createInstance('alpha');
        $beta  = $this->createInstance('beta');
        $this->createUser('admin@alpha.test', [$alpha], 'ROLE_ADMIN', (string) $alpha->getId());
        $this->createUser('admin@beta.test', [$beta], 'ROLE_ADMIN', (string) $beta->getId());

        return [(string) $alpha->getId(), (string) $beta->getId()];
    }

    /** @param array<string, mixed> $body */
    private function requestAccess(array $body, ?string $hostSubdomain = null): Response
    {
        return $this->postJson(
            '/auth/request-access',
            $body,
            $hostSubdomain === null ? [] : ['HTTP_' . strtoupper(str_replace('-', '_', AuthController::SUBDOMAIN_HEADER)) => $hostSubdomain],
        );
    }

    private function pendingCount(string $email, string $instanceId): Response
    {
        $token = (string) $this->json($this->login($email, mobile: true))['token'];
        $this->client->request('GET', '/auth/access-requests/count', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => $instanceId,
        ]);

        return $this->client->getResponse();
    }

    private function assertAccepted(Response $response): void
    {
        self::assertSame(202, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame(['message' => AuthController::REQUEST_ACCESS_MESSAGE], $this->json($response));
    }

    private function singleEvent(): AccessRequested
    {
        $sent = $this->transport()->getSent();
        self::assertCount(1, $sent);
        $event = $sent[0]->getMessage();
        self::assertInstanceOf(AccessRequested::class, $event);

        return $event;
    }

    private function storedRequests(string $instanceId): int
    {
        return (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM access_request WHERE instance_id = ?', [$instanceId]);
    }

    private function transport(): InMemoryTransport
    {
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');

        return $transport;
    }
}
