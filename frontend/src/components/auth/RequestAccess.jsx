import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "../../context/TranslationContext";
import api from "../../api/api";
import { rateLimitedMessage } from "../../utils/apiErrorMessage";
import { hostSubdomain } from "../../utils/hostSubdomain";
import { applyViolations } from "../../utils/violations";
import AuthLayout from "./AuthLayout";
import Button from "../ui/Button";
import Field from "../ui/Field";
import { Input, Textarea } from "../ui/Input";
import { Alert } from "../ui/Feedback";

/** `/login/request-access`: ask an administrator for an account. */
export default function RequestAccess() {
  const { t } = useTranslation();
  const [form, setForm] = useState({ email: "", firstName: "", lastName: "", message: "", subdomain: "" });
  // K9: the workspace field is needed only on a host without a subdomain.
  const needsWorkspace = useMemo(() => hostSubdomain() === "", []);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");

  const update = (key) => (event) => {
    const value = key === "subdomain" ? event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") : event.target.value;
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setErrors({});
    setLoading(true);
    try {
      await api.requestAccess({
        email: form.email.trim(),
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        message: form.message.trim(),
        ...(needsWorkspace ? { subdomain: form.subdomain.trim() } : {}),
      });
      setSentTo(form.email.trim());
    } catch (err) {
      const general = applyViolations(err, setErrors);
      setError(
        general ??
          (err?.status === 0
            ? t("auth.login.error.network", "Can't reach the server. Try again.")
            : err?.status === 429
              ? rateLimitedMessage(err, t)
              : t("error.generic", "Something went wrong. Please try again.")),
      );
    } finally {
      setLoading(false);
    }
  }

  if (sentTo) {
    return (
      <AuthLayout title={t("auth.request.sent.title", "Request sent")} wide>
        <Alert variant="success" live="polite">
          {t(
            "auth.request.sent.body",
            "An administrator will be notified and the answer will be sent to {email}.",
            { email: sentTo },
          )}
        </Alert>
        <Link to="/login">
          <span aria-hidden="true">←</span> {t("auth.request.back", "Back to sign in")}
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t("auth.request.title", "Request access")}
      wide
      footer={
        <Link to="/login">
          <span aria-hidden="true">←</span> {t("auth.request.back", "Back to sign in")}
        </Link>
      }
    >
      {error && (
        <Alert variant="error" live="assertive">
          {error}
        </Alert>
      )}
      <form className="auth-form-stack" onSubmit={handleSubmit}>
        {needsWorkspace && (
          <Field
            label={t("auth.request.subdomain", "Workspace name (subdomain)")}
            hint={t("auth.request.subdomain.hint", "The name from your workspace address, e.g. acme for acme.mydashboard.local.")}
            error={errors.subdomain}
            required
          >
            <Input
              value={form.subdomain}
              onChange={update("subdomain")}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={63}
            />
          </Field>
        )}
        <Field label={t("auth.login.email", "Email")} error={errors.email} required>
          <Input type="email" autoComplete="email" value={form.email} onChange={update("email")} />
        </Field>
        <div className="auth-form-row">
          <Field label={t("auth.request.firstName", "First name")} error={errors.firstName} optional>
            <Input autoComplete="given-name" value={form.firstName} onChange={update("firstName")} />
          </Field>
          <Field label={t("auth.request.lastName", "Last name")} error={errors.lastName} optional>
            <Input autoComplete="family-name" value={form.lastName} onChange={update("lastName")} />
          </Field>
        </div>
        <Field label={t("auth.request.message", "Message")} error={errors.message} optional>
          <Textarea value={form.message} onChange={update("message")} />
        </Field>
        <Button type="submit" size="lg" fullWidth loading={loading}>
          {t("auth.request.submit", "Send request")}
        </Button>
      </form>
    </AuthLayout>
  );
}
