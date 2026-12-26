import React, { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import InviteUserDialog from "../components/users/InviteUserDialog";
import UserDetail from "../components/users/UserDetail";
import { Avatar, StatusBadge, displayName, primaryRole, roleLabel } from "../components/users/userFormat";
import {
  Button,
  DataList,
  Alert,
  EmptyState,
  Field,
  Input,
  Select,
  PageHeader,
  QueryBoundary,
  ReadOnlyNotice,
  TableSkeleton,
  useConfirm,
  useToast,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { MQ, useMediaQuery } from "../hooks/useMediaQuery";
import { useAccessRequestCount, useRoleOptions, useUserMutations, useUsersQuery } from "../hooks/useUsers";
import { apiErrorMessage } from "../utils/apiErrorMessage";
import "../components/users/users.css";

const STATUS_FILTERS = [
  ["active", "users.status.active", "Active"],
  ["invited", "users.status.invited", "Invited"],
  ["inactive", "users.status.inactive", "Deactivated"],
];

/** Debounces the search box into the URL (?q=), page in ?page=, filters in ?role= and ?status=. */
function useSearchState() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const role = params.get("role") ?? "";
  const status = STATUS_FILTERS.some(([value]) => value === params.get("status")) ? params.get("status") : "";
  const [input, setInput] = useState(q);

  useEffect(() => {
    const id = setTimeout(() => {
      if (input.trim() === q) return;
      const next = new URLSearchParams(params);
      if (input.trim()) next.set("q", input.trim());
      else next.delete("q");
      next.delete("page");
      setParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(id);
  }, [input, q, params, setParams]);

  const setPage = (value) => {
    const next = new URLSearchParams(params);
    if (value > 1) next.set("page", String(value));
    else next.delete("page");
    setParams(next);
  };

  const setFilter = (name, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete("page");
    setParams(next, { replace: true });
  };

  return { q, page, role, status, input, setInput, setPage, setFilter, search: params.toString() };
}

export default function UsersPage() {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const { user: me, hasPermission } = useAuth();
  const { userId } = useParams();
  const navigate = useNavigate();
  const wide = useMediaQuery(MQ.xl);
  const canInvite = hasPermission("users.create");
  const canEdit = hasPermission("users.assign_roles");
  const { q, page, role, status, input, setInput, setPage, setFilter, search } = useSearchState();
  const query = useUsersQuery({ page, search: q, role, status });
  const requests = useAccessRequestCount(canInvite || canEdit);
  const pending = requests.data ?? 0;
  const filtered = Boolean(q || role || status);
  const roles = useRoleOptions(true);
  const roleOptions = roles.data ?? [];
  const { deactivate, resend } = useUserMutations();
  const [confirmDialog, confirm] = useConfirm();
  const [inviteOpen, setInviteOpen] = useState(false);
  const suffix = search ? `?${search}` : "";
  const openUser = (user) => navigate(`/users/${user.id}${suffix}`);

  const handleDeactivate = async (user) => {
    const ok = await confirm({
      title: t("users.deactivate.title", "Deactivate {name}?", { name: displayName(user) }),
      message: t("users.deactivate.body", "The account will be marked inactive and the user won't be able to sign in."),
      confirmLabel: t("users.deactivate.confirm", "Deactivate"),
    });
    if (!ok) return;
    try {
      await deactivate.mutateAsync(user.id);
      toast.success(t("users.deactivated", "Deactivated {name}.", { name: displayName(user) }));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("users.deactivateError", "Couldn't deactivate the user."), undefined, t));
    }
  };

  const handleResend = async (user) => {
    try {
      await resend.mutateAsync(user.id);
      toast.success(t("users.resend.sent", "Invitation sent again to {email}.", { email: user.email }));
    } catch (error) {
      if (error?.status === 409) {
        toast.error(t("users.resend.conflict", "This invitation can't be resent: the user has already joined or was deactivated."));
      } else if (error?.status === 429) {
        toast.error(t("users.resend.limit", "Invitation limit reached (3 per hour). Try again later."));
      } else {
        toast.error(apiErrorMessage(error, t("users.resend.error", "Couldn't resend the invitation."), undefined, t));
      }
    }
  };

  const clearFilters = () => {
    setInput("");
    setFilter("role", "");
    setFilter("status", "");
  };

  const columns = [
    {
      key: "user",
      header: t("users.col.user", "User"),
      primary: true,
      render: (user) => (
        <span className="user-cell">
          <Avatar user={user} />
          <button type="button" className="user-cell__name" aria-current={String(user.id) === userId ? "true" : undefined} onClick={() => openUser(user)}>
            {displayName(user)}
          </button>
        </span>
      ),
    },
    { key: "email", header: t("users.col.email", "E-mail") },
    { key: "roles", header: t("users.col.roles", "Role"), render: (user) => roleLabel(primaryRole(user), roleOptions) },
    { key: "status", header: t("users.col.status", "Status"), render: (user) => <StatusBadge status={user.status} t={t} /> },
  ];

  const rowActions = (user) => [
    { id: "open", label: t("users.open", "Open profile"), onSelect: () => openUser(user) },
    ...(canInvite && user.status === "invited"
      ? [{ id: "resend", label: t("users.resend", "Resend invitation"), onSelect: () => handleResend(user) }]
      : []),
    ...(canEdit && user.status !== "inactive" && user.id !== me?.id
      ? [{ type: "separator", id: "sep" }, { id: "deactivate", danger: true, label: t("users.deactivate", "Deactivate…"), onSelect: () => handleDeactivate(user) }]
      : []),
  ];

  const list = (
    <div className="users-list">
      <div className="users-filters" role="search">
        <Field label={t("users.search", "Search by name or e-mail")}>
          <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} />
        </Field>
        <Field label={t("users.filter.role", "Role")}>
          <Select value={role} onChange={(e) => setFilter("role", e.target.value)}>
            <option value="">{t("users.filter.all", "All")}</option>
            {[...new Set([role, ...roleOptions.map((o) => o.value)].filter(Boolean))].map((value) => (
              <option key={value} value={value}>
                {roleLabel(value, roleOptions)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("users.filter.status", "Status")}>
          <Select value={status} onChange={(e) => setFilter("status", e.target.value)}>
            <option value="">{t("users.filter.all", "All")}</option>
            {STATUS_FILTERS.map(([value, key, fallback]) => (
              <option key={value} value={value}>
                {t(key, fallback)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <QueryBoundary query={query} loading={<TableSkeleton rows={8} />} isEmpty={() => false}>
        {(data) => {
          const { items, pagination } = data;
          if (items.length === 0) {
            return filtered ? (
              <EmptyState variant="filtered" onClearFilters={clearFilters} />
            ) : (
              <EmptyState
                title={t("users.empty.alone", "You're the only person in this instance. Invite your household.")}
                action={canInvite ? <Button onClick={() => setInviteOpen(true)}>{t("users.invite", "Invite user")}</Button> : null}
              />
            );
          }
          return (
            <>
              <DataList
                caption={t("users.title", "Users")}
                columns={columns}
                rows={items}
                rowActions={rowActions}
                actionsLabel={(user) => t("users.actionsFor", "Actions for {name}", { name: displayName(user) })}
                forceLayout={userId && wide ? "list" : undefined}
              />
              {pagination.totalPages > 1 && (
                <nav className="users-pagination" aria-label={t("users.pagination", "Pages")}>
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    {t("common.previous", "Previous")}
                  </Button>
                  <span aria-live="polite">
                    {t("common.pageOf", "Page {page} of {total}", { page: pagination.page, total: pagination.totalPages })}
                  </span>
                  <Button variant="secondary" size="sm" disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>
                    {t("common.next", "Next")}
                  </Button>
                </nav>
              )}
            </>
          );
        }}
      </QueryBoundary>
    </div>
  );

  const detail = userId ? (
    <UserDetail
      key={userId}
      userId={userId}
      canEdit={canEdit}
      canInvite={canInvite}
      roleOptions={roleOptions}
      onDeactivate={handleDeactivate}
      onResend={handleResend}
      resending={resend.isPending}
    />
  ) : null;

  return (
    <div className="users-page">
      {confirmDialog}
      <PageHeader
        title={t("users.title", "Users")}
        back={userId && !wide ? { to: `/users${suffix}`, label: t("users.title", "Users") } : undefined}
        actions={
          canInvite && (!userId || wide) ? <Button onClick={() => setInviteOpen(true)}>{t("users.invite", "Invite user")}</Button> : null
        }
      />
      {pending > 0 && (
        <Alert variant="info" live="polite">
          {t(`users.requests.banner.${new Intl.PluralRules(locale).select(pending)}`, "{count} access requests", { count: pending })}
          {" "}
          {t("users.requests.hint", "Details are in your notifications.")}
        </Alert>
      )}
      {!canEdit && <ReadOnlyNotice>{t("readOnly.users", "View only. Changing roles requires the users.assign_roles permission.")}</ReadOnlyNotice>}

      {wide ? (
        <div className={`users-layout${userId ? " users-layout--detail" : ""}`}>
          {list}
          {detail && <section className="users-detail-panel">{detail}</section>}
        </div>
      ) : (
        detail ?? list
      )}

      <InviteUserDialog open={inviteOpen} onClose={() => setInviteOpen(false)} />
    </div>
  );
}
