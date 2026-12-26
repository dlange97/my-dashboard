<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Live;

use MyDashboard\Shared\Live\LiveTopic;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class LiveTopicTest extends TestCase
{
    public function testTheThreeForms(): void
    {
        self::assertSame('/u/u-1', LiveTopic::user('u-1'));
        self::assertSame('/i/i-1/u/u-1', LiveTopic::instanceUser('i-1', 'u-1'));
        self::assertSame('/i/i-1/perm/users.view', LiveTopic::permission('i-1', LiveTopic::PERM_USERS_VIEW));
        self::assertSame('/i/i-1/perm/access-requests', LiveTopic::permission('i-1', LiveTopic::PERM_ACCESS_REQUESTS));
    }

    /** @return iterable<string, array{string}> */
    public static function invalidTopics(): iterable
    {
        yield 'wildcard' => ['*'];
        yield 'instance-wide' => ['/i/i-1'];
        yield 'template' => ['/i/{id}/u/u-1'];
        yield 'unknown permission' => ['/i/i-1/perm/platform.manage'];
        yield 'settings' => ['/i/i-1/perm/settings'];
        yield 'traversal' => ['/i/../u/u-1'];
        yield 'encoded slash' => ['/u/a%2Fb'];
        yield 'trailing newline' => ["/u/u-1\n"];
        yield 'too long id' => ['/u/' . str_repeat('a', 65)];
        yield 'public translations' => ['/translations/pl'];
    }

    #[DataProvider('invalidTopics')]
    public function testOnlyTheAllowlistIsValid(string $topic): void
    {
        self::assertFalse(LiveTopic::isValid($topic));
    }

    public function testBuildersRejectBadIds(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        LiveTopic::instanceUser('a/b', 'u');
    }

    public function testUnknownPermissionIsRejected(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        LiveTopic::permission('i-1', 'settings.manage');
    }
}
