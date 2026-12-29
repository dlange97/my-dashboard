import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { borderRadius, colors, fontSize, spacing } from '../../theme';

/**
 * Snackbar (mobile counterpart of the web Toast): one message at a time at the
 * bottom of the screen, optionally with an action such as "Undo" (K6).
 * Durations follow the web: 5 s, 8 s with an action, errors stay until closed
 * or replaced.
 */
export interface SnackbarOptions {
  message: string;
  variant?: 'info' | 'error';
  action?: { label: string; onPress: () => void };
  /** Milliseconds; 0 keeps the snackbar until it is dismissed. */
  duration?: number;
}

interface SnackbarContextValue {
  show: (options: SnackbarOptions) => void;
  hide: () => void;
}

const SnackbarContext = createContext<SnackbarContextValue | null>(null);

export const SNACKBAR_DURATION = 5000;
export const SNACKBAR_ACTION_DURATION = 8000;

function durationOf(options: SnackbarOptions): number {
  if (options.duration !== undefined) return options.duration;
  if (options.variant === 'error') return 0;
  return options.action ? SNACKBAR_ACTION_DURATION : SNACKBAR_DURATION;
}

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<(SnackbarOptions & { key: number }) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const counter = useRef(0);
  const insets = useContext(SafeAreaInsetsContext);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const hide = useCallback(() => {
    clearTimer();
    setCurrent(null);
  }, []);

  const show = useCallback(
    (options: SnackbarOptions) => {
      clearTimer();
      counter.current += 1;
      setCurrent({ ...options, key: counter.current });
      AccessibilityInfo.announceForAccessibility?.(options.message);
      const ms = durationOf(options);
      if (ms > 0) timer.current = setTimeout(hide, ms);
    },
    [hide],
  );

  useEffect(() => clearTimer, []);

  const value = useMemo(() => ({ show, hide }), [show, hide]);

  const onAction = () => {
    const action = current?.action;
    hide();
    action?.onPress();
  };

  return (
    <SnackbarContext.Provider value={value}>
      {children}
      {current && (
        <View
          key={current.key}
          pointerEvents="box-none"
          style={[styles.wrapper, { bottom: (insets?.bottom ?? 0) + 72 }]}
        >
          <View
            testID="snackbar"
            style={[styles.bar, current.variant === 'error' && styles.barError]}
            accessibilityRole="alert"
            accessibilityLiveRegion={current.variant === 'error' ? 'assertive' : 'polite'}
          >
            <Text style={styles.message}>{current.message}</Text>
            {current.action ? (
              <TouchableOpacity
                onPress={onAction}
                style={styles.action}
                accessibilityRole="button"
                accessibilityLabel={current.action.label}
              >
                <Text style={styles.actionText}>{current.action.label}</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={hide}
                style={styles.action}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Text style={styles.closeText}>✕</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
    </SnackbarContext.Provider>
  );
}

export function useSnackbar(): SnackbarContextValue {
  const ctx = useContext(SnackbarContext);
  if (!ctx) throw new Error('useSnackbar must be used inside <SnackbarProvider>');
  return ctx;
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    alignItems: 'center',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    maxWidth: 560,
    minHeight: 48,
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    borderRadius: borderRadius.md,
    backgroundColor: colors.text,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 6,
  },
  barError: {
    backgroundColor: colors.danger,
  },
  message: {
    flex: 1,
    color: colors.textInverse,
    fontSize: fontSize.md,
    paddingVertical: spacing.md,
  },
  action: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    color: '#c7d2fe',
    fontSize: fontSize.md,
    fontWeight: '700',
  },
  closeText: {
    color: colors.textInverse,
    fontSize: fontSize.md,
  },
});
