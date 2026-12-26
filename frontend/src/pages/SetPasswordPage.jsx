import React, { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import { rateLimitedMessage } from "../utils/apiErrorMessage";
import { applyViolations } from "../utils/violations";
import AuthLayout from "../components/auth/AuthLayout";
import PasswordInput from "../components/auth/PasswordInput";
import Button from "../components/ui/Button";
import Field from "../components/ui/Field";
import { CardSkeleton } from "../components/ui/Display";
import { Alert, EmptyState } from "../components/ui/Feedback";

const MIN_LENGTH = 8;

/** `/set-password/:token`: activate an invited account. */
export default function SetPasswordPage() {
  const { token } = useParams();
  const { t } = useTranslation();

  const [validating, setValidating] = useState(true);
  const [valid, setValid] = useState(false);
  const [email, setEmail] = useState("");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const passwordRef = useRef(null);
  const confirmRef = useRef(null);

  useEffect(() => {
    let active = true;
    api
      .validateInvite(token)
      .then((data) => {
        if (!active) return;
        setValid(Boolean(data?.valid));
        setEmail(data?.email ?? "");
      })
      .catch(() => active && setValid(false))
      .finally(() => active && setValidating(false));
    return () => {
      active = false;
    };
  }, [token]);

  const rules = [
    { id: "length", met: password.length >= MIN_LENGTH, label: t("auth.setPassword.rule.length", "At least {n} characters", { n: MIN_LENGTH }) },
    { id: "match", met: password.length > 0 && password === confirmPassword, label: t("auth.setPassword.rule.match", "Both passwords match") },
  ];

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    const errors = {};
    if (password.length < MIN_LENGTH) {
      errors.password = t("auth.setPassword.tooShort", "Password must be at least {n} characters.", { n: MIN_LENGTH });
    }
    if (password !== confirmPassword) {
      errors.confirm = t("auth.setPassword.mismatch", "Passwords do not match.");
    }
    setFieldErrors(errors);
    if (errors.password) {
      passwordRef.current?.focus();
      return;
    }
    if (errors.confirm) {
      confirmRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      await api.acceptInvite(token, password);
      setSuccess(true);
    } catch (err) {
      const general = applyViolations(err, setFieldErrors, { known: ["password"] });
      if (general === null) {
        setError(
          err?.status === 429
            ? rateLimitedMessage(err, t)
            : t("error.generic", "Something went wrong. Please try again."),
        );
      } else {
        setError(general);
        if (general === "") passwordRef.current?.focus();
      }
    } finally {
      setLoading(false);
    }
  }

  if (validating) {
    return (
      <AuthLayout title={t("auth.setPassword.title", "Set password")}>
        <CardSkeleton lines={4} />
      </AuthLayout>
    );
  }

  if (!valid) {
    return (
      <AuthLayout>
        <EmptyState
          as="h1"
          title={t("auth.setPassword.invalidTitle", "Invalid invitation")}
          body={t(
            "auth.setPassword.invalid",
            "The link has expired or was already used. Ask an administrator for a new invitation.",
          )}
          action={
            <Link className="btn btn--primary btn--md" to="/login">
              {t("state.goToLogin", "Go to sign in")}
            </Link>
          }
        />
      </AuthLayout>
    );
  }

  if (success) {
    return (
      <AuthLayout title={t("auth.setPassword.doneTitle", "Password set")}>
        <Alert variant="success" live="polite">
          {t("auth.setPassword.done", "Password set. You can sign in now.")}
        </Alert>
        <Link className="btn btn--primary btn--lg btn--full" to="/login">
          {t("auth.login.submit", "Sign in")}
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t("auth.setPassword.title", "Set password")}
      subtitle={email ? t("auth.setPassword.account", "Account: {email}", { email }) : undefined}
    >
      {error && (
        <Alert variant="error" live="assertive">
          {error}
        </Alert>
      )}
      <form className="auth-form-stack" onSubmit={handleSubmit} noValidate>
        <Field label={t("auth.setPassword.new", "New password")} error={fieldErrors.password} required>
          <PasswordInput
            ref={passwordRef}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            show={showPassword}
            onToggle={() => setShowPassword((v) => !v)}
          />
        </Field>
        <Field label={t("auth.setPassword.repeat", "Repeat password")} error={fieldErrors.confirm} required>
          <PasswordInput
            ref={confirmRef}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            show={showPassword}
            onToggle={() => setShowPassword((v) => !v)}
          />
        </Field>
        <ul className="password-rules" aria-live="polite">
          {rules.map((rule) => (
            <li key={rule.id} className={`password-rules__item${rule.met ? " is-met" : ""}`}>
              <span aria-hidden="true">{rule.met ? "✓ " : "○ "}</span>
              {rule.label}
              <span className="visually-hidden">
                {rule.met ? ` — ${t("auth.setPassword.ruleMet", "met")}` : ""}
              </span>
            </li>
          ))}
        </ul>
        <Button type="submit" size="lg" fullWidth loading={loading}>
          {t("auth.setPassword.submit", "Set password")}
        </Button>
      </form>
    </AuthLayout>
  );
}
