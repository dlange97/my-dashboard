import React, { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { useUserMutations, useUserQuery } from "../../hooks/useUsers";
import { apiErrorMessage } from "../../utils/apiErrorMessage";
import { assignableRoleOptions } from "../../utils/assignableRoles";
import { applyViolations } from "../../utils/violations";
import { useLiveDraft } from "../../live/useLiveDraft";
import { Alert, Button, ErrorState, Field, Input, ListSkeleton, QueryBoundary, RemoteChangeNotice, Select, useToast } from "../ui";
import { Avatar, StatusBadge, displayName, primaryRole, roleLabel } from "./userFormat";

const toForm = (user) => ({
  firstName: user?.firstName ?? "",
  lastName: user?.lastName ?? "",
  email: user?.email ?? "",
  role: primaryRole(user ?? {}),
});

function EditForm({ user, roleOptions, onDone }) {
  const { t } = useTranslation();
  const { user: me } = useAuth();
  const toast = useToast();
  const { update } = useUserMutations();
  // `user` is the live query data: an untouched form follows changes made elsewhere.
  const live = useLiveDraft(user, toForm, { paused: update.isPending });
  const form = live.draft;
  const setForm = live.setDraft;
  const [error, setError] = useState("");
  const [errors, setErrors] = useState({});
  const set = (name) => (event) => {
    setForm((f) => ({ ...f, [name]: event.target.value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setErrors({});
    try {
      await update.mutateAsync({
        id: user.id,
        payload: { firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim(), role: form.role },
      });
      toast.success(t("users.saved", "Saved changes for {name}.", { name: displayName({ ...user, ...form }) }));
      onDone();
    } catch (err) {
      const general = applyViolations(err, setErrors);
      setError(general ?? apiErrorMessage(err, t("users.saveError", "Couldn't save the user."), undefined, t));
    }
  };

  return (
    <form className="form-stack" onSubmit={submit} noValidate>
      <RemoteChangeNotice stale={live.stale} onReload={live.reload} />
      {error && (
        <Alert variant="error" live="assertive">
          {error}
        </Alert>
      )}
      <div className="form-grid-2">
        <Field label={t("users.form.firstName", "First name")} error={errors.firstName} optional>
          <Input value={form.firstName} onChange={set("firstName")} data-autofocus />
        </Field>
        <Field label={t("users.form.lastName", "Last name")} error={errors.lastName} optional>
          <Input value={form.lastName} onChange={set("lastName")} />
        </Field>
      </div>
      <Field label={t("users.form.email", "E-mail")} error={errors.email} required>
        <Input type="email" value={form.email} onChange={set("email")} />
      </Field>
      <Field label={t("users.form.role", "Role")} error={errors.role}>
        <Select value={form.role} onChange={set("role")}>
          {[...new Set([form.role, ...assignableRoleOptions(roleOptions, me?.permissions).map((o) => o.value)])].map((value) => (
            <option key={value} value={value}>
              {roleLabel(value, roleOptions)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone} disabled={update.isPending}>
          {t("common.cancel", "Cancel")}
        </Button>
        <Button type="submit" loading={update.isPending}>
          {t("common.save", "Save")}
        </Button>
      </div>
    </form>
  );
}

/** User profile panel (/users/:userId): details, role, effective permissions; edit with users.assign_roles. */
export default function UserDetail({ userId, canEdit, canInvite = false, roleOptions = [], onDeactivate, onResend, resending = false }) {
  const { t } = useTranslation();
  const query = useUserQuery(userId);
  const [editing, setEditing] = useState(false);

  return (
    <QueryBoundary
      query={query}
      loading={<ListSkeleton rows={4} />}
      isEmpty={(data) => !data}
      error={(error) => <ErrorState error={error} variant="section" onRetry={query.refetch} />}
    >
      {(user) => {
        const permissions = Array.isArray(user.permissions) ? user.permissions : [];
        return (
          <article className="user-detail" aria-labelledby="user-detail-name">
            <header className="user-detail__header">
              <Avatar user={user} />
              <div className="user-detail__who">
                <h2 id="user-detail-name" className="user-detail__name">
                  {displayName(user)}
                </h2>
                <p className="user-detail__email">{user.email}</p>
              </div>
              <StatusBadge status={user.status} t={t} />
            </header>

            {editing ? (
              <EditForm user={user} roleOptions={roleOptions} onDone={() => setEditing(false)} />
            ) : (
              <>
                <dl className="user-detail__fields">
                  <dt>{t("users.form.role", "Role")}</dt>
                  <dd>{roleLabel(primaryRole(user), roleOptions)}</dd>
                  {user.createdAt && (
                    <>
                      <dt>{t("users.createdAt", "Member since")}</dt>
                      <dd>{new Date(user.createdAt).toLocaleDateString()}</dd>
                    </>
                  )}
                </dl>
                {onResend && canInvite && user.status === "invited" && (
                  <div className="form-actions form-actions--start">
                    <Button variant="secondary" loading={resending} onClick={() => onResend(user)}>
                      {t("users.resend", "Resend invitation")}
                    </Button>
                  </div>
                )}
                {canEdit && (
                  <div className="form-actions form-actions--start">
                    <Button variant="secondary" onClick={() => setEditing(true)}>
                      {t("users.edit", "Edit user")}
                    </Button>
                    {user.status !== "inactive" && onDeactivate && (
                      <Button variant="danger-ghost" onClick={() => onDeactivate(user)}>
                        {t("users.deactivate", "Deactivate…")}
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}

            {permissions.length > 0 && (
              <details className="user-detail__permissions">
                <summary>{t("users.permissions", "Effective permissions ({count})", { count: permissions.length })}</summary>
                <ul>
                  {permissions.map((permission) => (
                    <li key={permission}>
                      <code>{permission}</code>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </article>
        );
      }}
    </QueryBoundary>
  );
}
