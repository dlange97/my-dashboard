<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Ai\AiProvider;
use App\MessageHandler\TrackingUserDeactivatedHandler;
use App\Tests\Support\ProviderFake;
use App\Tracking\TrackingStore;
use MyDashboard\Shared\Message\UserDeactivated;
use PHPUnit\Framework\Attributes\DataProvider;

/** Shared status and note of a result: conflicts, isolation, hidden results, and where a note must never appear. */
final class TrackingAnnotationTest extends TrackingTestCase
{
    private const MEMBER = ['tracking.view', 'tracking.annotate'];
    private const FIELDS = [
        'id', 'url', 'domain', 'title', 'kind', 'price', 'currency', 'areaM2', 'rooms', 'location', 'publishedAt', 'provider', 'state', 'isNew',
        'firstSeenAt', 'lastSeenAt', 'previousPrice', 'priceChangedAt', 'priceTrackable', 'status', 'note', 'annotatedAt', 'annotationVersion',
    ];

    public function testAHouseholdMemberSetsStatusAndNote(): void
    {
        $item = $this->foundItem();
        self::assertSame(self::FIELDS, array_keys($item));
        self::assertSame([null, null, null, 0], [$item['status'], $item['note'], $item['annotatedAt'], $item['annotationVersion']]);

        $response = $this->annotate($item['id'], ['version' => 0, 'status' => 'to_view', 'note' => "Oddzwonić\r\n<b>x</b>\u{202E}"]);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $saved = $this->json($response);
        // SR-ZB14: the author is stored but never sent.
        self::assertSame(self::FIELDS, array_keys($saved));
        self::assertSame(['saved', 'to_view', "Oddzwonić\n<b>x</b>", 1], [$saved['state'], $saved['status'], $saved['note'], $saved['annotationVersion']]);
        self::assertSame('user-m', $this->row($item['id'])['annotated_by']);

        // Omitted = unchanged, null clears; without both nothing about a person is left, the result stays saved.
        $saved = $this->json($this->annotate($item['id'], ['version' => 1, 'status' => null]));
        self::assertSame([null, "Oddzwonić\n<b>x</b>"], [$saved['status'], $saved['note']]);
        $saved = $this->json($this->annotate($item['id'], ['version' => 2, 'note' => " \n "]));
        self::assertSame(['saved', null, null, null], [$saved['state'], $saved['status'], $saved['note'], $saved['annotatedAt']]);
        self::assertNull($this->row($item['id'])['annotated_by']);
    }

    public function testTheSecondWriterGetsAConflictWithoutTheOtherNote(): void
    {
        $item = $this->foundItem();
        $this->annotate($item['id'], ['version' => 0, 'note' => 'first note']);

        $response = $this->annotate($item['id'], ['version' => 0, 'note' => 'second note'], 'user-n');

        self::assertSame(409, $response->getStatusCode());
        self::assertSame('version_conflict', $this->json($response)['code']);
        self::assertStringNotContainsString('first note', (string) $response->getContent());
        self::assertSame(['first note', 'user-m'], [$this->row($item['id'])['note'], $this->row($item['id'])['annotated_by']]);

        // Both have read the same version before either wrote.
        $store = static::getContainer()->get(TrackingStore::class);
        self::assertTrue($store->annotate(self::INSTANCE_A, $item['id'], 1, ['status' => 'viewed'], 'a'));
        self::assertFalse($store->annotate(self::INSTANCE_A, $item['id'], 1, ['status' => 'rejected'], 'b'));
        self::assertSame('viewed', $this->row($item['id'])['status']);
    }

    public function testAHiddenResultIsNotBroughtBack(): void
    {
        $item = $this->foundItem();
        $this->annotate($item['id'], ['version' => 0, 'note' => 'kept']);
        $url = self::URL . '/results/' . $item['id'];

        // The older PATCH keeps the note and the version.
        $hidden = $this->json($this->api('PATCH', $url, $this->user(self::MEMBER), ['state' => 'hidden']));
        self::assertSame(['hidden', 'kept', 1], [$hidden['state'], $hidden['note'], $hidden['annotationVersion']]);

        $response = $this->annotate($item['id'], ['version' => 1, 'status' => 'viewed']);
        self::assertSame([409, 'tracking_result_hidden'], [$response->getStatusCode(), $this->json($response)['code']]);
        self::assertSame(['hidden', null], [$this->row($item['id'])['state'], $this->row($item['id'])['status']]);
        self::assertFalse(static::getContainer()->get(TrackingStore::class)->annotate(self::INSTANCE_A, $item['id'], 1, ['status' => 'viewed'], 'a'));
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function invalid(): iterable
    {
        yield 'no version' => [['note' => 'x']];
        yield 'version as text' => [['version' => '0', 'note' => 'x']];
        yield 'nothing to change' => [['version' => 0]];
        yield 'unknown status' => [['version' => 0, 'status' => 'sold']];
        yield 'status of another type' => [['version' => 0, 'status' => 1]];
        yield 'note of another type' => [['version' => 0, 'note' => ['x']]];
        yield 'note too long' => [['version' => 0, 'note' => str_repeat('ż', 1001)]];
        yield 'author' => [['version' => 0, 'note' => 'x', 'annotatedBy' => 'user-x']];
        yield 'state' => [['version' => 0, 'note' => 'x', 'state' => 'saved']];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('invalid')]
    public function testValidation(array $body): void
    {
        $item = $this->foundItem();

        self::assertSame(422, $this->annotate($item['id'], $body)->getStatusCode());
        self::assertSame(0, (int) $this->row($item['id'])['annotation_version']);
    }

    public function testLongestNoteAndContentType(): void
    {
        $item = $this->foundItem();
        self::assertSame(200, $this->annotate($item['id'], ['version' => 0, 'note' => str_repeat('ż', 1000) . '  '])->getStatusCode());

        $this->client->request(
            'PATCH',
            self::URL . '/results/' . $item['id'] . '/annotation',
            server: ['HTTP_AUTHORIZATION' => 'Bearer ' . $this->user(self::MEMBER), 'CONTENT_TYPE' => 'text/plain', 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A],
            content: '{"version":1,"note":"x"}',
        );
        self::assertSame(415, $this->client->getResponse()->getStatusCode());
    }

    public function testAnotherInstanceAndADeletedTopicAreNotFound(): void
    {
        $item = $this->foundItem();
        $this->annotate($item['id'], ['version' => 0, 'note' => 'ours']);
        $topicId = (string) $this->row($item['id'])['topic_id'];
        $before = $this->row($item['id']);
        $calls = [
            ['PATCH', '/results/' . $item['id'] . '/annotation', ['version' => 1, 'note' => 'theirs']],
            // A wrong version must not answer 409: that would confirm the id (SR-ZB06).
            ['PATCH', '/results/' . $item['id'] . '/annotation', ['version' => 7, 'note' => 'theirs']],
            ['GET', '/results/' . $item['id'] . '/prices', null],
            ['GET', '/topics/' . $topicId . '/runs', null],
        ];

        $other = $this->token('user-b', self::MANAGE, [self::INSTANCE_B]);
        foreach ($calls as [$method, $path, $body]) {
            self::assertSame(404, $this->api($method, self::URL . $path, $other, $body, self::INSTANCE_B)->getStatusCode(), "$method $path");
        }
        self::assertSame($before, $this->row($item['id']));

        $this->api('DELETE', self::URL . '/topics/' . $topicId, $this->user(self::MANAGE));
        foreach ($calls as [$method, $path, $body]) {
            self::assertSame(404, $this->api($method, self::URL . $path, $this->user(self::MANAGE), $body)->getStatusCode(), "$method $path in the trash");
        }
        self::assertSame($before, $this->row($item['id']));
    }

    public function testTheNoteStaysInsideTheHousehold(): void
    {
        $item = $this->foundItem();
        $topicId = (string) $this->row($item['id'])['topic_id'];
        $this->annotate($item['id'], ['version' => 0, 'status' => 'contacted', 'note' => 'KANAREK-' . $this->canary]);

        // SR-ZB08, SR-ZB11: the next check neither sends nor changes it.
        ProviderFake::queue(self::TAVILY, 200, ['results' => [['url' => $item['url'], 'title' => 'Oferta 58 m2 600 000 zł', 'content' => '']]]);
        self::assertSame('succeeded', $this->execute($this->runNow($topicId))['status']);
        $row = $this->row($item['id']);
        self::assertSame(['contacted', 'KANAREK-' . $this->canary, 1, 'user-m'], [$row['status'], $row['note'], (int) $row['annotation_version'], $row['annotated_by']]);
        self::assertCount(2, ProviderFake::$calls);
        self::assertStringNotContainsString('KANAREK', (string) json_encode(array_column(ProviderFake::$calls, 'body')));
        self::assertStringNotContainsString('KANAREK', (string) $this->api('GET', self::URL . '/topics', $this->user(self::MANAGE))->getContent());

        // SR-ZB12: a database error puts the note neither into the log nor into the answer.
        $db = $this->em()->getConnection();
        $db->executeStatement('ALTER TABLE tracking_result MODIFY note VARCHAR(60) DEFAULT NULL');
        try {
            $response = $this->annotate($item['id'], ['version' => 1, 'note' => 'KANAREK-' . str_repeat($this->canary, 2)]);
        } finally {
            $db->executeStatement('ALTER TABLE tracking_result MODIFY note VARCHAR(1000) DEFAULT NULL');
        }
        self::assertSame(500, $response->getStatusCode());
        self::assertStringNotContainsString('KANAREK', (string) $response->getContent());
        // Debug records (SQL parameters) exist only with kernel.debug on; production logs from info up.
        $log = (string) preg_replace('/^\[[^\]]+\] \w+\.DEBUG: .*$/m', '', $this->log());
        self::assertStringContainsString('Data too long', $log);
        self::assertStringNotContainsString('KANAREK', $log);
    }

    public function testADeactivatedAuthorIsForgottenAndTheNoteStays(): void
    {
        $item = $this->foundItem();
        $this->annotate($item['id'], ['version' => 0, 'note' => 'stays']);

        (static::getContainer()->get(TrackingUserDeactivatedHandler::class))(new UserDeactivated('user-m', time()));

        self::assertSame(['stays', null], [$this->row($item['id'])['note'], $this->row($item['id'])['annotated_by']]);
    }

    /** @param array<string, mixed> $body */
    private function annotate(string $id, array $body, string $user = 'user-m'): \Symfony\Component\HttpFoundation\Response
    {
        return $this->api('PATCH', self::URL . '/results/' . $id . '/annotation', $this->user(self::MEMBER, $user), $body);
    }

    /** @return array<string, mixed> */
    private function foundItem(): array
    {
        $this->key(AiProvider::Tavily);
        ProviderFake::queue(self::TAVILY, 200, ['results' => [['url' => 'https://otodom.pl/pl/oferta/a-ID1', 'title' => 'Oferta 58 m2 600 000 zł', 'content' => '']]]);
        $topic = $this->createTopic();
        $this->execute($topic['lastRun']['id']);

        return $this->results($topic['id'])['items'][0];
    }
}
