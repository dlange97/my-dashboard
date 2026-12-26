import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  LAST_EMAIL_KEY,
  SESSION_NOTICE_EXPIRED,
  useAuth,
} from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import api from "../../api/api";
import { safeReturnTo } from "../../utils/returnTo";
import AuthLayout from "./AuthLayout";
import Button from "../ui/Button";
import Field from "../ui/Field";
import PasswordInput from "./PasswordInput";
import { Input } from "../ui/Input";
import { Alert } from "../ui/Feedback";

function readLastEmail() {
  try {
    return localStorage.getItem(LAST_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Maps a failed login to user-facing copy (never the raw backend text). */
function loginErrorMessage(err, t) {
  if (err?.status === 0) return t("auth.login.error.network", "Can't reach the server. Try again.");
  if (err?.status === 429) return t("auth.login.error.rateLimit", "Too many attempts. Try again in a moment.");
  if ([400, 401, 403, 422].includes(err?.status)) {
    return t("auth.login.error.credentials", "Incorrect email or password.");
  }
  return t("error.generic", "Something went wrong. Please try again.");
}

/**
 * Sign-in screen. Handles `?reason=session_expired` (info alert, e-mail
 * pre-filled, focus on the password) and `?returnTo=` (same-app paths only).
 */
export default function Login() {
  const { login, sessionNotice, clearSessionNotice } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const expired =
    searchParams.get("reason") === "session_expired" ||
    sessionNotice === SESSION_NOTICE_EXPIRED;
  const returnTo = safeReturnTo(searchParams.get("returnTo"));

  const [email, setEmail] = useState(() => (expired ? readLastEmail() : ""));
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);

  useEffect(() => {
    if (expired && email) passwordRef.current?.focus();
    else emailRef.current?.focus();
    // Focus once on entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const data = await api.login(email.trim(), password);
      // The access token is an httpOnly cookie; never read it from the body.
      await login(data ?? {});
      clearSessionNotice?.();
      navigate(returnTo ?? "/", { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err, t));
      setPassword("");
      passwordRef.current?.focus();
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title={t("auth.login.title", "Sign in to your account")}
      footer={
        <Link to="/login/request-access">
          {t("auth.request.link", "No account? Request access")}
        </Link>
      }
    >
      {expired && !error && (
        <Alert variant="info" live="polite">
          {t("auth.sessionExpired", "Your session has expired. Sign in again to continue.")}
        </Alert>
      )}
      {error && (
        <Alert variant="error" live="assertive">
          {error}
        </Alert>
      )}

      <form className="auth-form-stack" onSubmit={handleSubmit} noValidate={false}>
        <Field label={t("auth.login.email", "Email")} required>
          <Input
            ref={emailRef}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            readOnly={loading}
          />
        </Field>

        <Field label={t("auth.login.password", "Password")} required>
          <PasswordInput
            ref={passwordRef}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            readOnly={loading}
            show={showPassword}
            onToggle={() => setShowPassword((value) => !value)}
          />
        </Field>

        <Button type="submit" size="lg" fullWidth loading={loading}>
          {loading
            ? t("auth.login.submitting", "Signing in…")
            : t("auth.login.submit", "Sign in")}
        </Button>
      </form>
    </AuthLayout>
  );
}
