import React, { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { useRoleOptions, useUserMutations } from "../../hooks/useUsers";
import { apiErrorMessage } from "../../utils/apiErrorMessage";
import { assignableRoleOptions, DEFAULT_ROLE } from "../../utils/assignableRoles";
import { applyViolations } from "../../utils/violations";
import { Alert, Button, Checkbox, Dialog, Field, Input, Select, useToast } from "../ui";
import PasswordInput from "../auth/PasswordInput";

const EMPTY = { email: "", firstName: "", lastName: "", role: "", setPassword: false, password: "", confirm: "" };

/**
 * "Invite user" Dialog (replaces NewUserForm / UserManagementPage). By
 * default an invitation e-mail is sent; optionally an admin can set the
 * password directly.
 */
export default function InviteUserDialog({ open, onClose, onCreated }) {
  const { t } = useTranslation();
  const { user, hasPermission } = useAuth();
  const toast = useToast();
  const roles = useRoleOptions(open);
  const { create } = useUserMutations();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // W6: without users.assign_roles only ROLE_USER may be set (server: 403); with it, only roles the actor can grant.
  const canAssignRoles = hasPermission("users.assign_roles");
  const allRoles = roles.data ?? [{ value: DEFAULT_ROLE, label: t("users.role.user", "User") }];
  const roleOptions = canAssignRoles
    ? assignableRoleOptions(allRoles, user?.permissions)
    : [allRoles.find((o) => o.value === DEFAULT_ROLE) ?? { value: DEFAULT_ROLE, label: t("users.role.user", "User") }];
  const role = canAssignRoles ? form.role || (roleOptions.find((o) => o.value === DEFAULT_ROLE) ?? roleOptions[0])?.value : DEFAULT_ROLE;
  const dirty = Boolean(form.email || form.firstName || form.lastName || form.password);

  const set = (name) => (event) => {
    const value = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
  };

  const close = () => {
    setForm(EMPTY);
    setErrors({});
    setSubmitError("");
    onClose();
  };

  const validate = () => {
    const next = {};
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) next.email = t("users.form.error.email", "Enter a valid e-mail address.");
    if (form.setPassword) {
      if (form.password.length < 8) next.password = t("users.form.error.passwordLength", "Password must be at least 8 characters.");
      else if (form.password !== form.confirm) next.confirm = t("users.form.error.passwordMismatch", "Passwords do not match.");
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = async (event) => {
    event.preventDefault();
    setSubmitError("");
    if (!validate()) return;
    const email = form.email.trim();
    const payload = {
      email,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      role,
      inviteUser: !form.setPassword,
      ...(form.setPassword ? { password: form.password } : {}),
    };
    try {
      const data = await create.mutateAsync(payload);
      toast.success(
        form.setPassword
          ? t("users.created", "Created account for {email}.", { email })
          : t("users.invite.sent", "Invitation sent to {email}.", { email }),
      );
      onCreated?.(data?.user ?? null);
      close();
    } catch (error) {
      const general = applyViolations(error, setErrors, { aliases: { plainPassword: "password" } });
      setSubmitError(general ?? apiErrorMessage(error, t("users.form.error.create", "Couldn't create the user."), undefined, t));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      dirty={dirty}
      busy={create.isPending}
      size="md"
      title={t("users.invite", "Invite user")}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={create.isPending}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" form="invite-user-form" loading={create.isPending}>
            {form.setPassword ? t("users.form.create", "Create user") : t("users.form.sendInvite", "Send invitation")}
          </Button>
        </>
      }
    >
      <form id="invite-user-form" className="form-stack" onSubmit={submit} noValidate>
        {submitError && <Alert variant="error" live="assertive">{submitError}</Alert>}
        <Field label={t("users.form.email", "E-mail")} error={errors.email} required>
          <Input type="email" autoComplete="off" value={form.email} onChange={set("email")} data-autofocus />
        </Field>
        <div className="form-grid-2">
          <Field label={t("users.form.firstName", "First name")} error={errors.firstName} optional>
            <Input value={form.firstName} onChange={set("firstName")} />
          </Field>
          <Field label={t("users.form.lastName", "Last name")} error={errors.lastName} optional>
            <Input value={form.lastName} onChange={set("lastName")} />
          </Field>
        </div>
        <Field
          label={t("users.form.role", "Role")}
          error={errors.role}
          hint={canAssignRoles ? undefined : t("users.form.roleLimited", "Without the users.assign_roles permission only the User role is available.")}
        >
          <Select value={role} onChange={set("role")} disabled={!canAssignRoles}>
            {roleOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Checkbox
          label={t("users.form.setPassword", "Set a password instead of sending an invitation")}
          checked={form.setPassword}
          onChange={set("setPassword")}
        />
        {form.setPassword && (
          <div className="form-grid-2">
            <Field label={t("users.form.password", "Password")} error={errors.password} required>
              <PasswordInput show={showPassword} onToggle={() => setShowPassword((v) => !v)} autoComplete="new-password" value={form.password} onChange={set("password")} />
            </Field>
            <Field label={t("users.form.confirm", "Repeat password")} error={errors.confirm} required>
              <PasswordInput show={showPassword} onToggle={() => setShowPassword((v) => !v)} autoComplete="new-password" value={form.confirm} onChange={set("confirm")} />
            </Field>
          </div>
        )}
      </form>
    </Dialog>
  );
}
