/**
 * Jest stand-in for react-native-webview (a WebView cannot run in Jest).
 * Renders a View with every prop, records the instance so tests can read the
 * props, simulate a message from the page (`emit`) and inspect what the
 * native side posted (`posted`).
 */
import React, { forwardRef, useImperativeHandle, useRef } from "react";
import { View } from "react-native";

export interface MockWebViewInstance {
  props: Record<string, unknown>;
  posted: string[];
  emit: (data: unknown) => void;
}

export const mockWebViews: MockWebViewInstance[] = [];

export const WebView = forwardRef(function MockWebView(props: Record<string, unknown>, ref) {
  const instance = useRef<MockWebViewInstance | null>(null);
  if (!instance.current) {
    instance.current = {
      props,
      posted: [],
      emit: (data: unknown) => {
        const onMessage = instance.current!.props.onMessage as ((e: unknown) => void) | undefined;
        onMessage?.({ nativeEvent: { data } });
      },
    };
    mockWebViews.push(instance.current);
  }
  instance.current.props = props;
  useImperativeHandle(ref, () => ({
    postMessage: (message: string) => instance.current!.posted.push(message),
    reload: jest.fn(),
    injectJavaScript: jest.fn(),
  }));
  return <View testID={(props.testID as string) ?? "webview"} />;
});

export default WebView;
export type WebViewMessageEvent = { nativeEvent: { data: string } };
