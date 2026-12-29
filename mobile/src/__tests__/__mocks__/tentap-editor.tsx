/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Jest stand-in for @10play/tentap-editor (a WebView cannot run in Jest).
 * Tests drive it through `tentapMock`: `edit(html)` pretends the user typed,
 * `calls` records toolbar commands.
 */
import React, { useRef } from "react";
import { View } from "react-native";

type Listener = () => void;

export const tentapMock = {
  html: "",
  initialContent: "" as unknown,
  listeners: new Set<Listener>(),
  calls: [] as { name: string; args: unknown[] }[],
  state: {
    isReady: true,
    canUndo: true,
    canRedo: true,
    canSetLink: true,
    isLinkActive: false,
    activeLink: undefined as string | undefined,
  } as Record<string, unknown>,
  reset() {
    this.html = "";
    this.initialContent = "";
    this.listeners.clear();
    this.calls = [];
    this.state = {
      isReady: true,
      canUndo: true,
      canRedo: true,
      canSetLink: true,
      isLinkActive: false,
      activeLink: undefined,
    };
  },
  /** The user changed the document. */
  edit(html: string) {
    this.html = html;
    this.listeners.forEach((l) => l());
  },
};

function makeEditor() {
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      tentapMock.calls.push({ name, args });
    };
  return new Proxy(
    {
      getHTML: () => Promise.resolve(tentapMock.html),
      _subscribeToContentUpdate: (l: Listener) => {
        tentapMock.listeners.add(l);
        return () => tentapMock.listeners.delete(l);
      },
      getEditorState: () => tentapMock.state,
      _subscribeToEditorStateUpdate: () => () => {},
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        return record(prop);
      },
    },
  );
}

export const useEditorBridge = (options?: { initialContent?: unknown }) => {
  const ref = useRef<any>(null);
  if (!ref.current) {
    tentapMock.initialContent = options?.initialContent ?? "";
    // The editor serialises what it was given (TipTap-normalised in reality).
    tentapMock.html =
      typeof options?.initialContent === "string" ? options.initialContent : "";
    ref.current = makeEditor();
  }
  return ref.current;
};

export const useBridgeState = () => tentapMock.state;

export const RichText = () => <View testID="tentap-richtext" />;

const bridge = (name: string) => ({ name });
export const BlockquoteBridge = bridge("blockquote");
export const BoldBridge = bridge("bold");
export const BulletListBridge = bridge("bulletList");
export const CodeBridge = bridge("code");
export const ColorBridge = bridge("color");
export const CoreBridge = bridge("core");
export const HardBreakBridge = bridge("hardBreak");
export const HeadingBridge = bridge("heading");
export const HistoryBridge = bridge("history");
export const ItalicBridge = bridge("italic");
export const LinkBridge = bridge("link");
export const ListItemBridge = bridge("listItem");
export const OrderedListBridge = bridge("orderedList");
export const PlaceholderBridge = bridge("placeholder");
export const StrikeBridge = bridge("strike");
export const UnderlineBridge = bridge("underline");
export type EditorBridge = any;
