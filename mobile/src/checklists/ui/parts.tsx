// Small building blocks of the checklist screens (44 pt targets, plain text, C30).
import React from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { borderRadius, colors, fontSize, shadows, spacing } from "../../theme";

export function ActionButton({
  label,
  onPress,
  variant = "secondary",
  disabled = false,
  disabledHint,
  accessibilityLabel,
  style,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  /** UX 3.2: shown and announced when the action is unavailable (e.g. "Needs a connection"). */
  disabledHint?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={disabled ? disabledHint : undefined}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.button, styles[variant], disabled && styles.disabled, pressed && !disabled && styles.pressed, style]}
      testID={testID}
    >
      <Text style={[styles.buttonText, (variant === "primary" || variant === "danger") && styles.inverse, variant === "ghost" && styles.ghostText]}>{label}</Text>
      {disabled && disabledHint ? <Text style={styles.hint}>{disabledHint}</Text> : null}
    </Pressable>
  );
}

export function Banner({ text, tone = "info" }: { text: string; tone?: "info" | "warning" | "danger" }) {
  return (
    <View style={[styles.banner, tone === "warning" && styles.bannerWarning, tone === "danger" && styles.bannerDanger]} accessibilityRole="text">
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  );
}

export function SectionHeader({ title }: { title: string }) {
  return (
    <Text style={styles.sectionHeader} accessibilityRole="header">
      {title}
    </Text>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export const listStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  row: { minHeight: 56, backgroundColor: colors.surface, borderRadius: borderRadius.lg, padding: spacing.md, marginBottom: spacing.sm, justifyContent: "center", ...shadows.sm },
  rowTitle: { fontSize: fontSize.md, fontWeight: "600", color: colors.text },
  rowMeta: { fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 2 },
  muted: { fontSize: fontSize.md, color: colors.textSecondary },
  input: { minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: fontSize.md, color: colors.text, backgroundColor: colors.surface },
  label: { fontSize: fontSize.sm, fontWeight: "600", color: colors.text, marginBottom: spacing.xs, marginTop: spacing.md },
  error: { fontSize: fontSize.sm, color: colors.danger, marginTop: spacing.xs },
});

const styles = StyleSheet.create({
  button: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: borderRadius.md, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border },
  primary: { backgroundColor: colors.primary, borderColor: colors.primary },
  secondary: { backgroundColor: colors.surface },
  danger: { backgroundColor: colors.danger, borderColor: colors.danger },
  ghost: { backgroundColor: "transparent", borderColor: "transparent" },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.8 },
  buttonText: { fontSize: fontSize.md, fontWeight: "600", color: colors.text },
  inverse: { color: colors.textInverse },
  ghostText: { color: colors.primary },
  hint: { fontSize: fontSize.xs, color: colors.textSecondary, marginTop: 2 },
  banner: { backgroundColor: "#eef2ff", borderRadius: borderRadius.md, padding: spacing.md, marginBottom: spacing.md },
  bannerWarning: { backgroundColor: "#fef3c7" },
  bannerDanger: { backgroundColor: "#fee2e2" },
  bannerText: { fontSize: fontSize.sm, color: colors.text },
  sectionHeader: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text, marginTop: spacing.lg, marginBottom: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: borderRadius.lg, padding: spacing.lg, marginBottom: spacing.md, ...shadows.sm },
});
