import React, { useMemo } from "react";
import { Linking, StyleSheet, Text, View, type TextStyle } from "react-native";
import { parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import { colors, fontSize, spacing } from "../../theme";
import {
  isOpenableUrl,
  sanitizeRichText,
  toEditorHtml,
} from "../../utils/richText";

/**
 * Read-only renderer of note HTML. The content is sanitized again and rendered
 * as native <Text>/<View> (no WebView, no HTML injection); links open through
 * Linking only for http(s), mailto and tel.
 */

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-z]{3,20})$/i;

function isElement(node: ChildNode): node is Element {
  return node.type === "tag";
}

function colorFromStyle(style?: string): string | undefined {
  if (!style) return undefined;
  const match = /color\s*:\s*([^;]+)/i.exec(style);
  const value = match?.[1]?.trim();
  return value && SAFE_COLOR.test(value) ? value : undefined;
}

function textOf(node: ChildNode): string {
  if (node.type === "text") return (node as unknown as { data: string }).data;
  if (isElement(node)) return node.children.map(textOf).join("");
  return "";
}

const INLINE_STYLES: Record<string, TextStyle> = {
  strong: { fontWeight: "700" },
  b: { fontWeight: "700" },
  em: { fontStyle: "italic" },
  i: { fontStyle: "italic" },
  s: { textDecorationLine: "line-through" },
  strike: { textDecorationLine: "line-through" },
  del: { textDecorationLine: "line-through" },
  u: { textDecorationLine: "underline" },
  code: {
    fontFamily: "monospace",
    backgroundColor: colors.border,
    fontSize: fontSize.sm,
  },
};

function openLink(href: string) {
  if (isOpenableUrl(href)) void Linking.openURL(href.trim());
}

function renderInline(nodes: ChildNode[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    if (node.type === "text") {
      return (node as unknown as { data: string }).data;
    }
    if (!isElement(node)) return null;
    const tag = node.name;
    if (tag === "br") return "\n";
    if (tag === "a") {
      const href = node.attribs.href;
      const children = renderInline(node.children, key);
      if (!href || !isOpenableUrl(href)) {
        return <Text key={key}>{children}</Text>;
      }
      return (
        <Text
          key={key}
          style={styles.link}
          accessibilityRole="link"
          onPress={() => openLink(href)}
        >
          {children}
        </Text>
      );
    }
    const style: TextStyle[] = [];
    if (INLINE_STYLES[tag]) style.push(INLINE_STYLES[tag]);
    const color = colorFromStyle(node.attribs.style);
    if (color) style.push({ color });
    return (
      <Text key={key} style={style}>
        {renderInline(node.children, key)}
      </Text>
    );
  });
}

const HEADING_STYLES: Record<string, TextStyle> = {
  h1: { fontSize: fontSize.xl + 4, fontWeight: "700" },
  h2: { fontSize: fontSize.xl, fontWeight: "700" },
  h3: { fontSize: fontSize.lg, fontWeight: "700" },
  h4: { fontSize: fontSize.md, fontWeight: "700" },
  h5: { fontSize: fontSize.md, fontWeight: "700" },
  h6: { fontSize: fontSize.md, fontWeight: "700" },
};

function renderBlocks(nodes: ChildNode[], keyPrefix: string): React.ReactNode[] {
  const result: React.ReactNode[] = [];
  let inlineRun: ChildNode[] = [];
  const flush = (key: string) => {
    if (inlineRun.some((n) => (n.type === "text" ? textOf(n).trim() : true))) {
      result.push(
        <Text key={key} style={styles.paragraph}>
          {renderInline(inlineRun, key)}
        </Text>,
      );
    }
    inlineRun = [];
  };

  nodes.forEach((node, i) => {
    const key = `${keyPrefix}-${i}`;
    if (!isElement(node)) {
      inlineRun.push(node);
      return;
    }
    const tag = node.name;
    const isBlock =
      /^h[1-6]$/.test(tag) ||
      ["p", "ul", "ol", "li", "blockquote", "pre", "hr"].includes(tag);
    if (!isBlock) {
      inlineRun.push(node);
      return;
    }
    flush(`${key}-run`);
    if (tag === "p") {
      result.push(
        <Text key={key} style={styles.paragraph}>
          {renderInline(node.children, key)}
        </Text>,
      );
    } else if (HEADING_STYLES[tag]) {
      result.push(
        <Text
          key={key}
          accessibilityRole="header"
          style={[styles.paragraph, HEADING_STYLES[tag]]}
        >
          {renderInline(node.children, key)}
        </Text>,
      );
    } else if (tag === "ul" || tag === "ol") {
      const start = tag === "ol" ? parseInt(node.attribs.start ?? "1", 10) || 1 : 1;
      let n = start;
      result.push(
        <View key={key} style={styles.list}>
          {node.children.filter(isElement).map((li, j) => {
            const marker = tag === "ol" ? `${n}.` : "•";
            n += 1;
            return (
              <View key={`${key}-${j}`} style={styles.listItem}>
                <Text style={styles.marker}>{marker}</Text>
                <View style={styles.listBody}>
                  {renderBlocks(li.children, `${key}-${j}`)}
                </View>
              </View>
            );
          })}
        </View>,
      );
    } else if (tag === "blockquote") {
      result.push(
        <View key={key} style={styles.quote}>
          {renderBlocks(node.children, key)}
        </View>,
      );
    } else if (tag === "pre") {
      result.push(
        <View key={key} style={styles.codeBlock}>
          <Text style={styles.codeText}>{textOf(node).replace(/\n$/, "")}</Text>
        </View>,
      );
    } else if (tag === "hr") {
      result.push(<View key={key} style={styles.rule} />);
    } else if (tag === "li") {
      result.push(...renderBlocks(node.children, key));
    }
  });
  flush(`${keyPrefix}-end`);
  return result;
}

export default function RichTextView({
  html,
  testID,
}: {
  /** Stored note content: TipTap HTML or legacy plain text. */
  html: string;
  testID?: string;
}) {
  const blocks = useMemo(() => {
    const safe = sanitizeRichText(toEditorHtml(html));
    return renderBlocks(parseDocument(safe).children, "n");
  }, [html]);
  return (
    <View testID={testID} accessibilityLabel="note-content">
      {blocks}
    </View>
  );
}

const styles = StyleSheet.create({
  paragraph: {
    color: colors.text,
    fontSize: fontSize.md,
    lineHeight: 24,
    marginBottom: spacing.sm,
  },
  link: { color: colors.primary, textDecorationLine: "underline" },
  list: { marginBottom: spacing.sm },
  listItem: { flexDirection: "row", gap: spacing.sm },
  marker: { color: colors.text, fontSize: fontSize.md, lineHeight: 24, minWidth: 20 },
  listBody: { flex: 1 },
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: colors.border,
    paddingLeft: spacing.md,
    marginBottom: spacing.sm,
  },
  codeBlock: {
    backgroundColor: colors.border,
    borderRadius: 6,
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  codeText: { fontFamily: "monospace", color: colors.text, fontSize: fontSize.sm },
  rule: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.md,
  },
});
