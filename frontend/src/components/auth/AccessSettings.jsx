import React, { useCallback, useEffect, useMemo, useState } from "react";
import api from "../../api/api";
import { useTranslation } from "../../context/TranslationContext";
import { Badge, Button, Checkbox, Dialog, ErrorState, Field, IconButton, Input, Menu, Select, TableSkeleton, useConfirm } from "../ui";
import { SettingsDirtyBar, YesNo, useSettingsDirty, useSettingsMutation } from "../settings/settingsKit";

const ACTION_ORDER = ["view", "manage"];

/** "todos.manage" → ["todos", "manage"]; anything else → [perm, ""]. */
function splitPermission(permission) {
  const index = permission.lastIndexOf(".");
  return index > 0 ? [permission.slice(0, index), permission.slice(index + 1)] : [permission, ""];
}

function buildMatrix(permissions) {
  const modules = new Map();
  const actions = new Set();
  permissions.forEach((permission) => {
    const [module, action] = splitPermission(permission);
    actions.add(action);
    if (!modules.has(module)) modules.set(module, new Map());
    modules.get(module).set(action, permission);
  });
  const columns = [...actions].sort((a, b) => {
    const ia = ACTION_ORDER.indexOf(a);
    const ib = ACTION_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
  });
  return { columns, rows: [...modules.entries()].map(([module, cells]) => ({ module, cells })) };
}

const autoSlug = (value) =>
  "ROLE_" +
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

function normalizeRoles(data) {
  if (Array.isArray(data?.roleDefinitions)) return data.roleDefinitions;
  return (data?.roles ?? []).map((slug) => ({
    id: null,
    name: slug,
    slug,
    permissions: data?.rolePermissions?.[slug] ?? [],
    isSystem: true,
    assignedUsersCount: 0,
  }));
}

function RoleDialog({ mode, initial, onSave, onClose }) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial.name);
  const [slug, setSlug] = useState(initial.slug);
  const [saving, setSaving] = useState(false);
  const lockSlug = mode === "rename" && initial.isSystem;
  const title =
    mode === "rename" ? t("settings.role.rename", "Rename role") : mode === "duplicate" ? t("settings.role.duplicate", "Duplicate role") : t("settings.role.new", "New role");

  const submit = async (event) => {
    event.preventDefault();
    if (!name.trim() || !slug.trim()) return;
    setSaving(true);
    try {
      await onSave({ name: name.trim(), slug: slug.trim() });
    } catch {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      busy={saving}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" form="role-form" loading={saving} disabled={!name.trim() || !slug.trim()}>
            {t("common.save", "Save")}
          </Button>
        </>
      }
    >
      <form id="role-form" className="settings-form" onSubmit={submit} noValidate>
        <Field label={t("settings.role.name", "Role name")} required>
          <Input
            value={name}
            maxLength={100}
            data-autofocus
            onChange={(e) => {
              setName(e.target.value);
              if (!lockSlug && mode !== "rename") setSlug(autoSlug(e.target.value));
            }}
          />
        </Field>
        <Field label={t("settings.role.slug", "Role identifier")} hint={t("settings.role.slugHint", "Used by the API, e.g. ROLE_FAMILY.")} required>
          <Input
            value={slug}
            maxLength={100}
            readOnly={lockSlug}
            onChange={(e) => setSlug(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))}
          />
        </Field>
      </form>
    </Dialog>
  );
}

/**
 * Roles and permissions. The role picker works in read-only mode too (it
 * chooses what to look at); edits happen in the matrix and are saved from
 * the sticky "unsaved changes" bar.
 */
export default function AccessSettings({ readOnly = false }) {
  const { t } = useTranslation();
  const mutate = useSettingsMutation();
  const [confirmDialog, confirm] = useConfirm();
  const [state, setState] = useState({ loading: true, error: null, permissions: [], roles: [] });
  const [selectedKey, setSelectedKey] = useState(null);
  const [draft, setDraft] = useState(null); // Set of permissions being edited
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState(null); // { mode, role? }

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api
      .getAccessSettings()
      .then((data) =>
        setState({ loading: false, error: null, permissions: Array.isArray(data?.permissions) ? data.permissions : [], roles: normalizeRoles(data) }),
      )
      .catch((error) => setState((s) => ({ ...s, loading: false, error })));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const roleKey = (role) => String(role.id ?? role.slug);
  const role = state.roles.find((r) => roleKey(r) === selectedKey) ?? state.roles[0] ?? null;
  const editable = !readOnly && Boolean(role) && !role.isSystem && role.id != null;
  const saved = useMemo(() => new Set(role?.permissions ?? []), [role]);
  const current = draft ?? saved;
  const dirty = Boolean(draft) && (draft.size !== saved.size || [...draft].some((p) => !saved.has(p)));
  const matrix = useMemo(() => buildMatrix(state.permissions), [state.permissions]);
  useSettingsDirty(dirty);

  const selectRole = async (key) => {
    if (dirty) {
      const ok = await confirm({
        title: t("settings.discardTitle", "Discard unsaved changes?"),
        confirmLabel: t("settings.discard", "Discard changes"),
      });
      if (!ok) return;
    }
    setDraft(null);
    setSelectedKey(key);
  };

  const toggle = (permission) =>
    setDraft((prev) => {
      const next = new Set(prev ?? saved);
      if (next.has(permission)) next.delete(permission);
      else next.add(permission);
      return next;
    });

  const replaceRole = (updated) =>
    setState((s) => ({ ...s, roles: s.roles.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)) }));

  const saveMatrix = async () => {
    setSaving(true);
    try {
      const updated = await mutate(
        () => api.updateRole(role.id, { name: role.name, slug: role.slug, permissions: [...draft] }),
        { successMessage: t("settings.saved", "Settings saved.") },
      );
      replaceRole({ ...role, permissions: [...draft], ...(updated ?? {}) });
      setDraft(null);
    } catch {
      // toast shown by useSettingsMutation
    } finally {
      setSaving(false);
    }
  };

  const saveDialog = async ({ name, slug }) => {
    const { mode, role: source } = dialog;
    if (mode === "rename") {
      const updated = await mutate(() => api.updateRole(source.id, { name, slug, permissions: source.permissions ?? [] }), {
        successMessage: t("settings.saved", "Settings saved."),
      });
      replaceRole({ ...source, name, slug, ...(updated ?? {}) });
    } else {
      const created = await mutate(
        () => api.createRole({ name, slug, permissions: mode === "duplicate" ? [...(source.permissions ?? [])] : [] }),
        { successMessage: t("settings.role.created", "Role created.") },
      );
      setState((s) => ({ ...s, roles: [...s.roles, created] }));
      setDraft(null);
      setSelectedKey(roleKey(created));
    }
    setDialog(null);
  };

  const deleteRole = async (target) => {
    const ok = await confirm({
      title: t("settings.role.delete.title", "Delete role “{name}”?", { name: target.name }),
      message: t("settings.role.delete.body", "{count} users will lose these permissions.", { count: Number(target.assignedUsersCount ?? 0) }),
      confirmLabel: t("settings.role.delete.confirm", "Delete role"),
    });
    if (!ok) return;
    try {
      await mutate(() => api.deleteRole(target.id), { successMessage: t("settings.role.deleted", "Role deleted.") });
      setState((s) => ({ ...s, roles: s.roles.filter((r) => r.id !== target.id) }));
      setDraft(null);
      setSelectedKey(null);
    } catch {
      // toast shown by useSettingsMutation
    }
  };

  if (state.loading) return <TableSkeleton rows={6} />;
  if (state.error) return <ErrorState error={state.error} onRetry={load} />;

  const moduleLabel = (module) => t(`permissions.module.${module}`, module);
  const actionLabel = (action) => (action ? t(`permissions.action.${action}`, action) : t("permissions.action.access", "Access"));
  const deletable = role && !role.isSystem && role.id != null && Number(role.assignedUsersCount ?? 0) === 0;

  return (
    <div className="access-settings">
      {confirmDialog}
      <div className="access-settings__toolbar">
        <Field label={t("settings.role.label", "Role")} className="access-settings__role">
          <Select value={role ? roleKey(role) : ""} onChange={(e) => selectRole(e.target.value)}>
            {state.roles.map((r) => (
              <option key={roleKey(r)} value={roleKey(r)}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        {!readOnly && role && (
          <Menu
            label={t("settings.role.actions", "Role actions")}
            items={[
              ...(role.id != null ? [{ id: "rename", label: t("settings.role.renameMenu", "Rename…"), onSelect: () => setDialog({ mode: "rename", role }) }] : []),
              { id: "duplicate", label: t("settings.role.duplicateMenu", "Duplicate…"), onSelect: () => setDialog({ mode: "duplicate", role }) },
              ...(deletable
                ? [{ type: "separator", id: "sep" }, { id: "delete", danger: true, label: t("settings.role.deleteMenu", "Delete…"), onSelect: () => deleteRole(role) }]
                : []),
            ]}
            trigger={({ ref, props }) => <IconButton ref={ref} icon="more" variant="ghost" label={t("settings.role.actions", "Role actions")} {...props} />}
          />
        )}
        {!readOnly && (
          <Button variant="secondary" onClick={() => setDialog({ mode: "create", role: null })}>
            {t("settings.role.new", "New role")}
          </Button>
        )}
      </div>

      {role && (
        <>
          <p className="access-settings__meta">
            {role.isSystem && <Badge variant="neutral">{t("settings.role.system", "System role")}</Badge>}{" "}
            {t("settings.role.assigned", "Assigned users: {count}", { count: Number(role.assignedUsersCount ?? 0) })}
            {!readOnly && role.isSystem && <span> · {t("settings.role.systemLocked", "Permissions of system roles can't be changed.")}</span>}
          </p>

          <div className="table-scroll">
            <table className="permission-matrix">
              <caption className="visually-hidden">{t("settings.role.matrixCaption", "Permissions of {name}", { name: role.name })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("settings.role.module", "Module")}</th>
                  {matrix.columns.map((action) => (
                    <th scope="col" key={action || "access"}>
                      {actionLabel(action)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map(({ module, cells }) => (
                  <tr key={module}>
                    <th scope="row">{moduleLabel(module)}</th>
                    {matrix.columns.map((action) => {
                      const permission = cells.get(action);
                      return (
                        <td key={action || "access"}>
                          {!permission ? null : editable ? (
                            <Checkbox
                              label={<span className="visually-hidden">{`${moduleLabel(module)}: ${actionLabel(action)}`}</span>}
                              checked={current.has(permission)}
                              onChange={() => toggle(permission)}
                            />
                          ) : (
                            <YesNo value={current.has(permission)} />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <SettingsDirtyBar dirty={dirty} saving={saving} onSave={saveMatrix} onDiscard={() => setDraft(null)} />

      {dialog && (
        <RoleDialog
          mode={dialog.mode}
          initial={
            dialog.mode === "rename"
              ? { name: dialog.role.name, slug: dialog.role.slug, isSystem: dialog.role.isSystem }
              : dialog.mode === "duplicate"
                ? { name: `${dialog.role.name} (copy)`, slug: `${dialog.role.slug}_COPY` }
                : { name: "", slug: "" }
          }
          onSave={saveDialog}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
