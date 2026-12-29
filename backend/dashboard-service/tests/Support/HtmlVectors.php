<?php

declare(strict_types=1);

namespace App\Tests\Support;

/**
 * Hostile and legitimate note HTML (W9R-01). The hostile ones must be rejected with 422, BEFORE the DOM based sanitizer
 * runs (a tolerant parser turns `<b <b <b` into one element per repetition, ~20 000 of them crash the PHP process);
 * only the "unclosed block" ones pass the guard and are rejected by the depth of the sanitized output (native parser).
 */
final class HtmlVectors
{
    /** @return array<string, string> inputs of at most 60 000 bytes that must end in a 422 */
    public static function hostile(): array
    {
        return [
            '19990 x "<b "' => str_repeat('<b ', 19990),
            '19990 x "<a "' => str_repeat('<a ', 19990),
            '19990 x "<i "' => str_repeat('<i ', 19990),
            '29990 x "<b<b" (no space)' => str_repeat('<b<b', 14995),
            '14000 x "<b a=\"<b "' => str_repeat('<b a="<b ', 6600),
            '"<b a=\'x\'<b "' => str_repeat("<b a='x'<b ", 5000),
            '"<div <div "' => str_repeat('<div <div ', 5900),
            '"<a href=<a "' => str_repeat('<a href=<a ', 5000),
            '"<b\n<"' => str_repeat("<b\n<b", 12000),
            '"<b =<"' => str_repeat('<b =<b', 9990),
            'mixed <x without >' => str_repeat('<x<y<z<p<q ', 5400),
            'upper case' => str_repeat('<B ', 19990),
            'tag soup 5001 elements' => str_repeat('<p>a</p>', 5001),
            'real nesting 5000' => str_repeat('<b>', 5000),
            'script then tags' => '<script>' . str_repeat('<a', 29990),
            'cdata then tags' => '<![CDATA[' . str_repeat('<a', 29990),
            'textarea then tags' => '<textarea>' . str_repeat('<b ', 19000),
            'comment hides closers' => str_repeat('<b><!-- </b> -->', 3700),
            'attribute hides closers' => str_repeat('<b a="</b>">', 5000),
            'plaintext' => '<plaintext>' . str_repeat('<b ', 19000),
            'table cells' => str_repeat('<table <tr <td ', 3900),
            'nul bytes' => str_repeat("<b\0 <b", 8500),
            'open tags without end' => str_repeat('<a', 29990),
            'unclosed block in a closed inline' => str_repeat('<b><div></b>', 2490),
            'unclosed block in a closed link' => str_repeat('<a href=x><div></a>', 2490),
            'unclosed table in a closed inline' => str_repeat('<b><table><tr><td></b>', 1240),
        ];
    }

    /** @return array<string, string> legitimate content that must be accepted */
    public static function legitimate(): array
    {
        return [
            'headings' => '<h1>Title</h1><h2>Sub</h2><h3>Small</h3><p>Text</p>',
            'nested lists' => '<ul><li>one<ul><li>two<ul><li>three</li></ul></li></ul></li></ul><ol><li>1</li></ol>',
            'table' => '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
            'br and img' => '<p>line<br>line<br/>two <img src="https://example.com/a.png" alt="a"></p>',
            'blockquote' => '<blockquote><p>quote <strong>bold</strong> <em>it</em></p></blockquote><hr>',
            'list of 500' => '<ul>' . str_repeat('<li>item</li>', 500) . '</ul>',
            'less than text' => '<p>a < b and 1 <3 2 and 5 > 3</p>',
            'plain text' => 'just a < b, <3 and 2 > 1',
            'link' => '<p><a href="https://example.com/?a=1&b=2">link</a></p>',
        ];
    }
}
