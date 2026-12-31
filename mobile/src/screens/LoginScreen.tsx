import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
} from "react-native";
import { SESSION_NOTICE_EXPIRED, SESSION_NOTICE_OFFLINE_STORAGE, SignInBlockedError, useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import { rateLimitedMessage } from "../api/errors";
import {
  Button,
  PageHeader,
  ScreenBackdrop,
  SurfaceCard,
} from "../components/ui";
import { colors, borderRadius, fontSize, spacing } from "../theme";

export default function LoginScreen() {
  const { login, sessionNotice } = useAuth();
  const { t } = useTranslation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  // CM-03: the previous user's offline checklists could not be removed, so signing in is refused.
  const offlineStorageText = t(
    "login.offlineStorageError",
    "Could not remove the offline data of the previous user from this device. Close the app, open it again and sign in.",
  );

  async function handleLogin() {
    setError("");
    setLoginLoading(true);

    try {
      const data = await api.login(email.trim(), password);
      await login(data);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (err instanceof SignInBlockedError) {
        setError(offlineStorageText);
      } else if (status === 400 || status === 401 || status === 403 || status === 422) {
        // W6 (SEC-04): never show the server `detail` on sign-in; one text for every rejection.
        setError(t("login.invalidCredentials", "Incorrect email or password."));
      } else if (status === 429) {
        setError(rateLimitedMessage(err));
      } else if (typeof status === "number" && status > 0) {
        setError(t("error.generic", "Something went wrong. Please try again."));
      } else {
        setError(
          err instanceof Error
            ? err.message
            : t("login.networkError", "Network error. Is the server running?"),
        );
      }
    } finally {
      setLoginLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScreenBackdrop
        scrollProps={{ keyboardShouldPersistTaps: "handled" }}
        contentStyle={styles.scroll}
      >
        <PageHeader
          eyebrow={t("nav.brand", "My Dashboard")}
          title={t("login.welcomeBack", "Welcome back")}
          subtitle={t("login.subtitle", "Sign in to your account")}
        />

        <SurfaceCard style={styles.card}>
          {sessionNotice === SESSION_NOTICE_EXPIRED && !error && (
            <Text style={styles.error} accessibilityRole="alert">
              {t(
                "auth.sessionExpired",
                "Your session has expired. Please sign in again.",
              )}
            </Text>
          )}
          {sessionNotice === SESSION_NOTICE_OFFLINE_STORAGE && !error && (
            <Text style={styles.error} accessibilityRole="alert">
              {offlineStorageText}
            </Text>
          )}
          {!!error && <Text style={styles.error}>{error}</Text>}

          <Text style={styles.label}>{t("login.email", "Email")}</Text>
          <TextInput
            style={styles.input}
            placeholder="you@example.com"
            placeholderTextColor={colors.textMuted}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            autoFocus
          />

          <Text style={styles.label}>
            {t("login.password", "Password")}
          </Text>
          <View style={styles.passwordRow}>
            <TextInput
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
              placeholder="••••••••"
              placeholderTextColor={colors.textMuted}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoComplete="current-password"
            />
            <TouchableOpacity
              style={styles.eyeBtn}
              onPress={() => setShowPassword((p) => !p)}
              accessibilityRole="button"
              accessibilityLabel={
                showPassword
                  ? t("login.hidePassword", "Hide password")
                  : t("login.showPassword", "Show password")
              }
            >
              <Text style={styles.eyeText}>
                {showPassword ? "🙈" : "👁️"}
              </Text>
            </TouchableOpacity>
          </View>

          <Button
            title={
              loginLoading
                ? t("login.signingIn", "Signing in…")
                : t("login.signIn", "Sign In")
            }
            onPress={handleLogin}
            loading={loginLoading}
            disabled={loginLoading}
            style={styles.mainBtn}
          />

          <Text style={styles.footer}>
            {t(
              "login.footerNote",
              "Account creation is managed by administrators.",
            )}
          </Text>
        </SurfaceCard>
      </ScreenBackdrop>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
  },
  card: {
    marginTop: spacing.sm,
  },
  label: {
    fontSize: fontSize.sm,
    fontWeight: "600",
    color: colors.text,
    marginBottom: spacing.xs,
    marginTop: spacing.md,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    fontSize: fontSize.md,
    color: colors.text,
    backgroundColor: colors.surface,
    marginBottom: spacing.sm,
  },
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  eyeBtn: {
    padding: spacing.sm,
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  eyeText: {
    fontSize: fontSize.xl,
  },
  mainBtn: {
    marginTop: spacing.lg,
  },
  error: {
    backgroundColor: "#fef2f2",
    color: colors.danger,
    borderRadius: borderRadius.sm,
    padding: spacing.md,
    fontSize: fontSize.sm,
    marginBottom: spacing.md,
    overflow: "hidden",
  },
  footer: {
    fontSize: fontSize.xs,
    color: colors.textMuted,
    textAlign: "center",
    marginTop: spacing.lg,
  },
});
