<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/**
 * Server-side sanitising of note HTML (same allow-list as frontend/src/utils/sanitizeRichText.js).
 */
final class NoteSanitizationTest extends DashboardWebTestCase
{
    private function saved(string $html): string
    {
        $response = $this->api('POST', '/dashboard/notes', $this->token('owner'), ['title' => 'x', 'content' => $html]);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return (string) $this->json($response)['content'];
    }

    /** @return iterable<string, array{string}> */
    public static function xssPayloads(): iterable
    {
        yield 'script' => ['<p>ok</p><script>alert(1)</script>'];
        yield 'img onerror' => ['<p>ok</p><img src=x onerror=alert(1)>'];
        yield 'svg onload' => ['<p>ok</p><svg onload=alert(1)><circle/></svg>'];
        yield 'javascript href' => ['<p>ok<a href="javascript:alert(1)">x</a></p>'];
        yield 'entity-encoded javascript href' => ['<p>ok<a href="jav&#x61;script:alert(1)">x</a></p>'];
        yield 'data href' => ['<p>ok<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a></p>'];
        yield 'event handler attribute' => ['<p onclick="alert(1)" onmouseover="alert(1)">ok</p>'];
        yield 'iframe' => ['<p>ok</p><iframe src="https://evil.example"></iframe>'];
        yield 'style expression' => ['<p style="background:url(javascript:alert(1));color:red">ok</p>'];
        yield 'object/embed' => ['<p>ok</p><object data="x.swf"></object><embed src="x.swf">'];
        yield 'form' => ['<p>ok</p><form action="https://evil.example"><input name="p"><button>go</button></form>'];
        yield 'math/mxss' => ['<p>ok</p><math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>'];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('xssPayloads')]
    public function testXssPayloadIsNeutralised(string $payload): void
    {
        $content = $this->saved($payload);

        self::assertStringContainsString('ok', $content);
        foreach (['<script', 'onerror', 'onload', 'onclick', 'onmouseover', 'javascript:', 'data:', '<iframe', '<svg', '<object', '<embed', '<form', '<input', '<img', '<math', 'url('] as $needle) {
            self::assertStringNotContainsStringIgnoringCase($needle, $content, $payload . ' => ' . $content);
        }
    }

    public function testAllowedRichTextSurvives(): void
    {
        $html = '<h2>Title</h2><p><strong>b</strong> <em>i</em> <u>u</u> <s>s</s> <span style="color: #ff0000">red</span></p>'
            . '<ol start="3"><li>three</li></ol><ul><li>x</li></ul><blockquote>q</blockquote>'
            . '<pre><code class="language-php">echo 1;</code></pre><hr>'
            . '<p><a href="https://example.com" target="_blank">web</a> <a href="mailto:a@b.c">mail</a> '
            . '<a href="tel:+48123">tel</a> <a href="/notes/1">rel</a></p>';

        $content = $this->saved($html);

        foreach (
            [
            '<h2>Title</h2>', '<strong>b</strong>', '<em>i</em>', '<u>u</u>', '<s>s</s>',
            '<span style="color: #ff0000">red</span>', '<ol start="3">', '<blockquote>q</blockquote>',
            '<code class="language-php">', 'href="https://example.com"', 'target="_blank"',
            'rel="noopener noreferrer nofollow"', 'href="mailto:a&#64;b.c"', 'href="tel:&#43;48123"', 'href="/notes/1"',
            ] as $expected
        ) {
            self::assertStringContainsString($expected, $content);
        }
    }

    public function testStyleClassAndTargetAreRestricted(): void
    {
        $content = $this->saved(
            '<p class="evil language-js big" style="position:fixed;color:blue;top:0">a</p>'
            . '<p><a href="https://x.example" target="_self">b</a></p><div>kept text</div>',
        );

        self::assertStringContainsString('<p class="language-js" style="color: blue">a</p>', $content);
        self::assertStringNotContainsString('position', $content);
        self::assertStringNotContainsString('_self', $content);
        self::assertStringContainsString('kept text', $content, 'unknown containers are unwrapped, text kept');
        self::assertStringNotContainsString('<div', $content);
    }

    public function testUpdateIsSanitisedToo(): void
    {
        $owner = $this->token('owner');
        $id = $this->json($this->api('POST', '/dashboard/notes', $owner, ['title' => 'x']))['id'];

        $updated = $this->api('PATCH', '/dashboard/notes/' . $id, $owner, ['content' => '<p>ok</p><script>alert(1)</script>']);

        self::assertSame('<p>ok</p>', $this->json($updated)['content']);
    }
}
