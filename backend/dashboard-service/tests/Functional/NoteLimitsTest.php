<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Sanitizer\HtmlNestingGuard;
use App\Service\NoteService;

/** SEC-03 / SEC-17: size and nesting limits of note content, body limit, share recipients. */
final class NoteLimitsTest extends DashboardWebTestCase
{
    public function testDeeplyNestedHtmlIsRejectedFastInsteadOfCrashingTheWorker(): void
    {
        $started = microtime(true);
        $response = $this->api('POST', '/dashboard/notes', $this->token('owner'), ['title' => 'deep', 'content' => str_repeat('<b>', 20000)]);

        self::assertSame(422, $response->getStatusCode(), substr((string) $response->getContent(), 0, 300));
        self::assertSame('content', $this->json($response)['violations'][0]['propertyPath']);
        self::assertLessThan(1.0, microtime(true) - $started);
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM note'));
    }

    public function testNestingJustWithinTheLimitIsAccepted(): void
    {
        $html = str_repeat('<b>', 64) . 'x' . str_repeat('</b>', 64);
        $response = $this->api('POST', '/dashboard/notes', $this->token('owner'), ['title' => 'ok', 'content' => $html]);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        $tooDeep = str_repeat('<b>', 65) . 'x' . str_repeat('</b>', 65);
        self::assertSame(422, $this->api('POST', '/dashboard/notes', $this->token('owner'), ['title' => 'no', 'content' => $tooDeep])->getStatusCode());
    }

    public function testSelfClosingSyntaxDoesNotHideNesting(): void
    {
        // HTML5 ignores the slash on non-void elements: this nests as deep as <b><b><b>.
        $response = $this->api('POST', '/dashboard/notes', $this->token('owner'), ['title' => 'x', 'content' => str_repeat('<b/>', 5000)]);

        self::assertSame(422, $response->getStatusCode());
    }

    public function testOversizedContentIsRejectedOnCreateAndUpdate(): void
    {
        $owner = $this->token('owner');
        $big = str_repeat('a', 60001);

        self::assertSame(422, $this->api('POST', '/dashboard/notes', $owner, ['title' => 'big', 'content' => $big])->getStatusCode());

        $created = $this->json($this->api('POST', '/dashboard/notes', $owner, ['title' => 'small', 'content' => 'fine']));
        $update = $this->api('PUT', '/dashboard/notes/' . $created['id'], $owner, ['content' => $big]);
        self::assertSame(422, $update->getStatusCode());
        self::assertSame('content', $this->json($update)['violations'][0]['propertyPath']);

        // The multibyte case: the limit counts bytes (the TEXT column does too).
        self::assertSame(422, $this->api('POST', '/dashboard/notes', $owner, ['title' => 'mb', 'content' => str_repeat('ą', 30001)])->getStatusCode());
        self::assertSame(201, $this->api('POST', '/dashboard/notes', $owner, ['title' => 'max', 'content' => str_repeat('a', 60000)])->getStatusCode());
    }

    public function testOversizedRequestBodyIs413BeforeParsing(): void
    {
        $this->client->request('POST', '/dashboard/notes', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $this->token('owner'),
            'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            'CONTENT_TYPE' => 'application/json',
            'CONTENT_LENGTH' => '300000',
        ], content: '{}');

        self::assertSame(413, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));
    }

    public function testShareRecipientMustLookLikeAnIdAndIsBounded(): void
    {
        $owner = $this->token('owner');
        $note = $this->json($this->api('POST', '/dashboard/notes', $owner, ['title' => 'n', 'content' => 'c']));
        $uri = '/dashboard/notes/' . $note['id'] . '/share';

        foreach (['../../x', 'a b', '<script>', str_repeat('a', 65)] as $bad) {
            self::assertSame(422, $this->api('POST', $uri, $owner, ['userId' => $bad])->getStatusCode(), $bad);
        }

        for ($i = 1; $i <= 50; $i++) {
            self::assertSame(200, $this->api('POST', $uri, $owner, ['userId' => 'guest-' . $i])->getStatusCode(), (string) $i);
        }
        $over = $this->api('POST', $uri, $owner, ['userId' => 'guest-51']);
        self::assertSame(422, $over->getStatusCode());
        // Re-sharing with someone who already has access is still fine.
        self::assertSame(200, $this->api('POST', $uri, $owner, ['userId' => 'guest-1'])->getStatusCode());
    }

    public function testNestingGuardCountsHtml5Semantics(): void
    {
        self::assertSame(0, HtmlNestingGuard::maxDepth('plain text < 5 and > 3'));
        self::assertSame(1, HtmlNestingGuard::maxDepth('<p>a</p><p>b</p><br><br/><img src=x>'));
        self::assertSame(3, HtmlNestingGuard::maxDepth('<ul><li><b>x</b></li></ul>'));
        self::assertSame(2, HtmlNestingGuard::maxDepth('<!-- <i> --><p><span>x</span></p>'));
        self::assertSame(4, HtmlNestingGuard::maxDepth('<b/><b/><b/><b/>'));
        self::assertSame(1, HtmlNestingGuard::maxDepth('</b></b><i>x</i>'));
    }

    /** W6-02: stray closing tags must not lower the depth (this stored 8000 nested elements). */
    public function testStrayClosingTagsCannotHideTheNesting(): void
    {
        $owner = $this->token('owner');
        $attacks = [
            '2000 <b></x>' => 'x' . str_repeat('<b></x>', 2000),
            '8000 <b></x>' => 'x' . str_repeat('<b></x>', 8000),
            '100 <b></i>' => str_repeat('<b></i>', 100),
            '100 <b></>' => str_repeat('<b></>', 100),
            '100 <b><!-- --></x>' => str_repeat('<b><!-- --></x>', 100),
            '100 <b></br>' => str_repeat('<b></br>', 100),
            'mismatched closers' => str_repeat('<b><i></b>', 10) . str_repeat('<u></p>', 100),
        ];

        foreach ($attacks as $label => $html) {
            $response = $this->api('POST', '/dashboard/notes', $owner, ['title' => 'attack', 'content' => $html]);
            self::assertSame(422, $response->getStatusCode(), $label);
            self::assertSame('content', $this->json($response)['violations'][0]['propertyPath'], $label);
        }
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM note'));
    }

    /** W6C-01: closing tags hidden in comments, CDATA, PIs and attribute values must not lower the depth. */
    public function testHiddenClosingTagsCannotHideTheNesting(): void
    {
        $owner = $this->token('owner');
        $attacks = [
            'attribute value' => str_repeat('<b a="</b>">', 70),
            'single quoted attribute' => str_repeat("<b a='</b>'>", 70),
            'closing tag attribute' => str_repeat('<b></x a="</b>">', 70),
            'comment' => str_repeat('<b><!-- </b> -->', 70),
            'comment with early gt' => str_repeat('<b><!-- x > </b> -->', 70),
            'bogus comment' => str_repeat('<b><!x </b> -->', 70),
            'processing instruction' => str_repeat('<b><? </b> ?>', 70),
            'cdata' => str_repeat('<b><![CDATA[ </b> ]]>', 70),
            'script text' => str_repeat('<b>', 70) . '<script></b></b></b></b></script>',
        ];

        foreach ($attacks as $label => $html) {
            $response = $this->api('POST', '/dashboard/notes', $owner, ['title' => 'attack', 'content' => $html]);
            self::assertSame(422, $response->getStatusCode(), $label);
            self::assertSame('content', $this->json($response)['violations'][0]['propertyPath'], $label);
        }
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM note'));
    }

    public function testNestingGuardSkipsNonMarkupButKeepsRealTags(): void
    {
        self::assertSame(70, HtmlNestingGuard::maxDepth(str_repeat('<b a="</b>">', 70)));
        self::assertSame(70, HtmlNestingGuard::maxDepth(str_repeat('<b><!-- </b> -->', 70)));
        self::assertSame(70, HtmlNestingGuard::maxDepth(str_repeat('<b><!-- x > </b> -->', 70)));
        self::assertSame(1, HtmlNestingGuard::maxDepth('<!-- <i><i><i> --><p>x</p>'));
        self::assertSame(1, HtmlNestingGuard::maxDepth('<!--><p>x</p><!---><p>y</p><!-- a --!><p>z</p>'));
        self::assertSame(1, HtmlNestingGuard::maxDepth('<p title="a > b <i><i>">x</p>'));
        self::assertSame(2, HtmlNestingGuard::maxDepth('<p><a href=x>y</a></p>'));
        self::assertSame(1, HtmlNestingGuard::maxDepth('<p')); // unterminated tag: over-estimate
    }

    /** W9R-01: `<` inside a tag (the parser used on PHP 8.3 starts a new element there) must not slip past the guard. */
    public function testRawTagStartsAreCappedBeforeTheSanitizer(): void
    {
        $owner = $this->token('owner');
        foreach (
            [
            '19990 x "<b "' => str_repeat('<b ', 19990),
            '"<a<a<a"' => str_repeat('<a', 29990),
            '"<b a=\'x\'<b "' => str_repeat("<b a='x'<b ", 5000),
            'mixed' => str_repeat('<x<y<z<p<q ', 5400),
            ] as $label => $html
        ) {
            $response = $this->api('POST', '/dashboard/notes', $owner, ['title' => 'attack', 'content' => $html]);
            self::assertSame(422, $response->getStatusCode(), $label);
            self::assertSame('content', $this->json($response)['violations'][0]['propertyPath'], $label);
        }
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM note'));

        // Text with `<` that is not markup stays fine.
        self::assertSame(201, $this->api('POST', '/dashboard/notes', $owner, ['title' => 'ok', 'content' => '<p>a < b and 1 <3 2</p>'])->getStatusCode());
    }

    public function testTooManyElementsAreRejectedEvenWhenFlat(): void
    {
        $flat = str_repeat('<p>a</p>', NoteService::MAX_TAG_COUNT + 1);
        self::assertLessThanOrEqual(NoteService::MAX_CONTENT_BYTES, strlen($flat));

        $response = $this->api('POST', '/dashboard/notes', $this->token('owner'), ['title' => 'flat', 'content' => $flat]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame('content', $this->json($response)['violations'][0]['propertyPath']);
    }

    public function testLegitimateRichNotesStillPass(): void
    {
        $owner = $this->token('owner');
        $html = '<h1>Title</h1><p>Text with <strong>bold</strong>, <em>italic</em><br>and an image <img src="https://example.com/a.png" alt="a"></p>'
            . '<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul><ol><li>1</li></ol>'
            . '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'
            . '<blockquote><p>quote</p></blockquote><hr><h2>H2</h2><h3>H3</h3>';

        self::assertSame(201, $this->api('POST', '/dashboard/notes', $owner, ['title' => 'rich', 'content' => $html])->getStatusCode());
        // A long but flat list stays well below the limits.
        $list = '<ul>' . str_repeat('<li>item</li>', 500) . '</ul>';
        self::assertSame(201, $this->api('POST', '/dashboard/notes', $owner, ['title' => 'list', 'content' => $list])->getStatusCode());
    }

    public function testNestingGuardIgnoresStrayClosingTags(): void
    {
        self::assertSame(100, HtmlNestingGuard::maxDepth(str_repeat('<b></x>', 100)));
        self::assertSame(100, HtmlNestingGuard::maxDepth(str_repeat('<b></i>', 100)));
        self::assertSame(100, HtmlNestingGuard::maxDepth(str_repeat('<b></>', 100)));
        self::assertSame(100, HtmlNestingGuard::maxDepth(str_repeat('<b><!-- --></x>', 100)));
        // A closing tag pops down to its match; void elements never open or close anything.
        self::assertSame(3, HtmlNestingGuard::maxDepth('<a><b><i></a><u><s></s></u>'));
        self::assertSame(1, HtmlNestingGuard::maxDepth('<p><br></br><img src=x></img></p>'));
        // Early exit: crossing the limit stops the scan.
        [$depth] = HtmlNestingGuard::measure(str_repeat('<b>', 1000), 64, 5000);
        self::assertSame(65, $depth);
        self::assertSame([3, 4], HtmlNestingGuard::measure('<ul><li><b>x</b></li></ul><p>y</p>'));
    }
}
