import React, { useEffect, useState } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import AuthLayout from "../components/auth/AuthLayout";
import PasswordInput from "../components/auth/PasswordInput";
import Button from "../components/ui/Button";
import Field from "../components/ui/Field";
import { Input } from "../components/ui/Input";
import { CardSkeleton } from "../components/ui/Display";
import { Alert, EmptyState } from "../components/ui/Feedback";

import api from "../api/api";
import { rateLimitedMessage } from "../utils/apiErrorMessage";
import { applyViolations } from "../utils/violations";

export default function CheckoutPage() {
  const { hash } = useParams();
  const navigate = useNavigate();
  const { login } = useAuth();
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = useState(false);

  const [validating, setValidating] = useState(true);
  const [valid, setValid] = useState(false);
  const [validationError, setValidationError] = useState("");

  const [instanceName, setInstanceName] = useState("");
  const [instanceSubdomain, setInstanceSubdomain] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [adminFirstName, setAdminFirstName] = useState("");
  const [adminLastName, setAdminLastName] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState({});
  const [success, setSuccess] = useState(null);

  useEffect(() => {
    let active = true;
    api
      .validateCheckout(hash)
      .then((data) => {
        if (!active) return;
        if (data?.valid) setValid(true);
        else setValidationError(data?.reason ?? "");
      })
      .catch((err) => {
        if (!active) return;
        setValidationError(
          err?.status === 0
            ? t("auth.login.error.network", "Can't reach the server. Try again.")
            : (err?.body?.reason ?? ""),
        );
      })
      .finally(() => active && setValidating(false));
    return () => {
      active = false;
    };
  }, [hash, t]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setErrors({});
    setLoading(true);
    try {
      const data = await api.checkout(hash, {
        instanceName,
        instanceSubdomain,
        adminEmail,
        adminPassword,
        adminFirstName: adminFirstName || undefined,
        adminLastName: adminLastName || undefined,
      });
      // Web checkout sets the session cookies and returns the new admin
      // (`user`) and `instanceId` — there is no token in the body.
      setSuccess({ subdomain: data?.subdomain, instanceId: data?.instanceId ?? null, user: data?.user ?? null });
    } catch (err) {
      const general = applyViolations(err, setErrors);
      setError(
        general ??
          (err?.status === 0
            ? t("auth.login.error.network", "Can't reach the server. Try again.")
            : err?.status === 429
              ? rateLimitedMessage(err, t)
              : err?.message || t("error.generic", "Something went wrong. Please try again.")),
      );
    } finally {
      setLoading(false);
    }
  }

  if (validating) {
    return (
      <AuthLayout title={t("auth.checkout.title", "Set up your instance")}>
        <CardSkeleton lines={4} />
      </AuthLayout>
    );
  }

  if (!valid) {
    return (
      <AuthLayout>
        <EmptyState
          as="h1"
          title={t("auth.checkout.invalidTitle", "Invalid invite")}
          body={validationError || t("auth.checkout.invalid", "This invite link is invalid or has already been used.")}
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
      <AuthLayout title={t("auth.checkout.doneTitle", "Instance created")}>
        <Alert variant="success" live="polite">
          {t("auth.checkout.done", "Your instance {name} is ready.", { name: success.subdomain })}
        </Alert>
        <Button
          size="lg"
          fullWidth
          onClick={() => {
            // The session lives in the httpOnly cookie; the profile is loaded
            // from /auth/me. Without a session, fall back to the login page.
            login({ user: success.user, instanceId: success.instanceId })
              .then(() => navigate("/"))
              .catch(() => navigate("/login"));
          }}
        >
          {t("auth.checkout.open", "Open the dashboard")}
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      wide
      title={t("auth.checkout.title", "Set up your instance")}
      subtitle={t("auth.checkout.step", "Step {n} of {total}", { n: 1, total: 2 })}
    >
      {error && (
        <Alert variant="error" live="assertive">
          {error}
        </Alert>
      )}
      <form onSubmit={handleSubmit} className="auth-form-stack" noValidate>
        <fieldset className="auth-form-stack">
          <legend className="field__label">{t("auth.checkout.instance", "Instance details")}</legend>
          <Field label={t("auth.checkout.instanceName", "Instance name")} error={errors.instanceName} required>
            <Input value={instanceName} onChange={(e) => setInstanceName(e.target.value)} readOnly={loading} />
          </Field>
          <Field
            label={t("auth.checkout.subdomain", "Subdomain")}
            hint={`${instanceSubdomain || "acme"}.mydashboard.local`}
            error={errors.instanceSubdomain ?? errors.subdomain}
            required
          >
            <Input
              value={instanceSubdomain}
              onChange={(e) => setInstanceSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
              readOnly={loading}
              maxLength={63}
              autoCapitalize="none"
            />
          </Field>
        </fieldset>
        <fieldset className="auth-form-stack">
          <legend className="field__label">{t("auth.checkout.admin", "Admin account")}</legend>
          <div className="auth-form-row">
            <Field label={t("auth.request.firstName", "First name")} error={errors.adminFirstName} optional>
              <Input autoComplete="given-name" value={adminFirstName} onChange={(e) => setAdminFirstName(e.target.value)} readOnly={loading} />
            </Field>
            <Field label={t("auth.request.lastName", "Last name")} error={errors.adminLastName} optional>
              <Input autoComplete="family-name" value={adminLastName} onChange={(e) => setAdminLastName(e.target.value)} readOnly={loading} />
            </Field>
          </div>
          <Field label={t("auth.login.email", "Email")} error={errors.adminEmail} required>
            <Input type="email" autoComplete="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} readOnly={loading} />
          </Field>
          <Field
            label={t("auth.login.password", "Password")}
            hint={t("auth.setPassword.rule.length", "At least {n} characters", { n: 8 })}
            error={errors.adminPassword}
            required
          >
            <PasswordInput
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              autoComplete="new-password"
              minLength={8}
              readOnly={loading}
              show={showPassword}
              onToggle={() => setShowPassword((v) => !v)}
            />
          </Field>
        </fieldset>
        <Button type="submit" size="lg" fullWidth loading={loading}>
          {t("auth.checkout.submit", "Create instance")}
        </Button>
      </form>
    </AuthLayout>
  );
}
