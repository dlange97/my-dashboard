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
import {
  apiErrorMessage,
  hasViolations,
  rateLimitedMessage,
  violationsToErrors,
  type FieldErrors,
} from "../api/errors";
import {
  Button,
  PageHeader,
  ScreenBackdrop,
  SurfaceCard,
} from "../components/ui";
import { colors, borderRadius, fontSize, spacing } from "../theme";

type RequestField = "email" | "subdomain" | "firstName" | "lastName" | "message";
const REQUEST_FIELDS: readonly RequestField[] = [
  "email",
  "subdomain",
  "firstName",
  "lastName",
  "message",
];

// Mirrors the backend pattern of RequestAccessInput.subdomain.
const SUBDOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <Text style={styles.fieldError} accessibilityRole="alert">
      {message}
    </Text>
  );
}

export default function LoginScreen() {
  const { login, sessionNotice } = useAuth();
  const { t } = useTranslation();

  const [view, setView] = useState<"login" | "request">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [requestMessage, setRequestMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<RequestField>>({});
  const [requestSuccess, setRequestSuccess] = useState("");
  const [error, setError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [requestLoading, setRequestLoading] = useState(false);

  // CM-03: the previous user's offline checklists could not be removed, so signing in is refused.
  const offlineStorageText = t(
    "login.offlineStorageError",
    "Could not remove the offline data of the previous user from this device. Close the app, open it again and sign in.",
  );

  async function handleLogin() {
    setError("");
    setRequestSuccess("");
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

  async function handleRequestAccess() {
    setError("");
    setRequestSuccess("");
    setFieldErrors({});

    const normalizedSubdomain = subdomain.trim().toLowerCase();
    const missing: FieldErrors<RequestField> = {};
    if (!email.trim()) {
      missing.email = t(
        "login.emailRequired",
        "Enter your email before sending request access.",
      );
    }
    if (!normalizedSubdomain) {
      missing.subdomain = t(
        "login.subdomainRequired",
        "Enter the workspace name.",
      );
    } else if (!SUBDOMAIN_PATTERN.test(normalizedSubdomain)) {
      missing.subdomain = t(
        "login.subdomainInvalid",
        "Use lowercase letters, digits and hyphens only.",
      );
    }
    if (Object.keys(missing).length > 0) {
      setFieldErrors(missing);
      return;
    }

    setRequestLoading(true);
    try {
      await api.requestAccess({
        email: email.trim(),
        subdomain: normalizedSubdomain,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        message: requestMessage.trim(),
      });
      // K9: always 202, also for an unknown workspace: the text must not
      // reveal whether the workspace exists.
      setRequestSuccess(
        t(
          "login.requestAccepted",
          "Thanks. If the workspace exists, its administrators will review your request.",
        ),
      );
      setView("login");
      setFirstName("");
      setLastName("");
      setRequestMessage("");
      setSubdomain("");
    } catch (err: unknown) {
      if (hasViolations(err)) {
        const { fields, general } = violationsToErrors(err, {
          known: REQUEST_FIELDS,
        });
        setFieldErrors(fields);
        setError(general);
      } else {
        setError(
          apiErrorMessage(
            err,
            t("login.requestFailed", "Failed to send request access."),
          ),
        );
      }
    } finally {
      setRequestLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScreenBackdrop
        scrollProps={{ keyboardShouldPersistTaps: "handled" }}
        contentStyle={styles.scroll}
      >
        <PageHeader
          eyebrow={t("nav.brand", "My Dashboard")}
          title={
            view === "login"
              ? t("login.welcomeBack", "Welcome back")
              : t("login.requestAccess", "Request Access")
          }
          subtitle={
            view === "login"
              ? t("login.subtitle", "Sign in to your account")
              : t(
                  "login.requestSubtitle",
                  "Send your details to administrator for approval.",
                )
          }
        />

        <SurfaceCard style={styles.card}>
          {view === "login" ? (
            <>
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
              {!!requestSuccess && (
                <Text style={styles.success}>{requestSuccess}</Text>
              )}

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
                disabled={loginLoading || requestLoading}
                style={styles.mainBtn}
              />

              <Button
                title={t("login.requestAccess", "Request Access")}
                variant="secondary"
                onPress={() => {
                  setError("");
                  setRequestSuccess("");
                  setView("request");
                }}
                disabled={loginLoading || requestLoading}
                style={styles.secondaryBtn}
              />

              <Text style={styles.footer}>
                {t(
                  "login.footerNote",
                  "Account creation is managed by administrators.",
                )}
              </Text>
            </>
          ) : (
            <>
              <TouchableOpacity
                onPress={() => {
                  setError("");
                  setFieldErrors({});
                  setView("login");
                }}
                style={styles.backChip}
                accessibilityRole="button"
                accessibilityLabel={t("login.backToLogin", "← Back to login")}
              >
                <Text style={styles.backLink}>
                  {t("login.backToLogin", "← Back to login")}
                </Text>
              </TouchableOpacity>

              {!!error && (
                <Text style={styles.error} accessibilityRole="alert">
                  {error}
                </Text>
              )}

              <Text style={styles.label}>{t("login.email", "Email")} *</Text>
              <TextInput
                style={[styles.input, !!fieldErrors.email && styles.inputInvalid]}
                placeholder="you@example.com"
                placeholderTextColor={colors.textMuted}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                accessibilityLabel={t("login.email", "Email")}
              />
              <FieldError message={fieldErrors.email} />

              <Text style={styles.label}>
                {t("login.subdomain", "Workspace name")} *
              </Text>
              <TextInput
                style={[
                  styles.input,
                  !!fieldErrors.subdomain && styles.inputInvalid,
                ]}
                placeholder="acme"
                placeholderTextColor={colors.textMuted}
                value={subdomain}
                onChangeText={setSubdomain}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel={t("login.subdomain", "Workspace name")}
                accessibilityHint={t(
                  "login.subdomainHint",
                  "The subdomain of your organisation, e.g. acme for acme.example.com",
                )}
              />
              <Text style={styles.hint}>
                {t(
                  "login.subdomainHint",
                  "The subdomain of your organisation, e.g. acme for acme.example.com",
                )}
              </Text>
              <FieldError message={fieldErrors.subdomain} />

              <View style={styles.row}>
                <View style={styles.halfField}>
                  <Text style={styles.label}>
                    {t("login.firstName", "First name")}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      !!fieldErrors.firstName && styles.inputInvalid,
                    ]}
                    placeholder="Jan"
                    placeholderTextColor={colors.textMuted}
                    value={firstName}
                    onChangeText={setFirstName}
                    accessibilityLabel={t("login.firstName", "First name")}
                  />
                  <FieldError message={fieldErrors.firstName} />
                </View>
                <View style={styles.halfField}>
                  <Text style={styles.label}>
                    {t("login.lastName", "Last name")}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      !!fieldErrors.lastName && styles.inputInvalid,
                    ]}
                    placeholder="Kowalski"
                    placeholderTextColor={colors.textMuted}
                    value={lastName}
                    onChangeText={setLastName}
                    accessibilityLabel={t("login.lastName", "Last name")}
                  />
                  <FieldError message={fieldErrors.lastName} />
                </View>
              </View>

              <Text style={styles.label}>
                {t("login.requestMessage", "Message")}
              </Text>
              <TextInput
                style={[
                  styles.input,
                  styles.textarea,
                  !!fieldErrors.message && styles.inputInvalid,
                ]}
                placeholder="Write a short message…"
                placeholderTextColor={colors.textMuted}
                value={requestMessage}
                onChangeText={setRequestMessage}
                multiline
                numberOfLines={3}
                accessibilityLabel={t("login.requestMessage", "Message")}
              />
              <FieldError message={fieldErrors.message} />

              <View style={styles.requestActions}>
                <Button
                  title={t("common.cancel", "Cancel")}
                  variant="secondary"
                  onPress={() => setView("login")}
                />
                <Button
                  title={
                    requestLoading
                      ? t("login.sending", "Sending…")
                      : t("login.sendRequest", "Send Request")
                  }
                  onPress={handleRequestAccess}
                  loading={requestLoading}
                />
              </View>
            </>
          )}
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
  inputInvalid: {
    borderColor: colors.danger,
  },
  fieldError: {
    color: colors.danger,
    fontSize: fontSize.sm,
    marginBottom: spacing.sm,
  },
  hint: {
    fontSize: fontSize.xs,
    color: colors.textMuted,
    marginBottom: spacing.xs,
  },
  textarea: {
    minHeight: 80,
    textAlignVertical: "top",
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
  secondaryBtn: {
    marginTop: spacing.sm,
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
  success: {
    backgroundColor: "#f0fdf4",
    color: colors.success,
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
  requestHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: spacing.xs,
  },
  backChip: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: borderRadius.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  backLink: {
    color: colors.primary,
    fontSize: fontSize.sm,
    fontWeight: "700",
  },
  row: {
    flexDirection: "row",
    gap: spacing.md,
  },
  halfField: {
    flex: 1,
  },
  requestActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
});
