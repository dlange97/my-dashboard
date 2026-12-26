import React from "react";
import { Badge } from "../ui";

export function displayName(user) {
  return `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || user?.email || "—";
}

export function initials(user) {
  const parts = [user?.firstName, user?.lastName].map((v) => v?.trim()?.[0]?.toUpperCase()).filter(Boolean);
  return parts.length ? parts.slice(0, 2).join("") : (user?.email ?? "U").slice(0, 2).toUpperCase();
}

export function primaryRole(user) {
  return user?.role ?? user?.roles?.[0] ?? "ROLE_USER";
}

/** Role slug → readable label (role definitions when known, else "ROLE_FAMILY" → "Family"). */
export function roleLabel(slug, options = []) {
  const known = options.find((option) => option.value === slug);
  if (known) return known.label;
  const plain = String(slug ?? "").replace(/^ROLE_/, "").toLowerCase().replace(/_/g, " ");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

const STATUS = {
  active: ["success", "users.status.active", "Active"],
  invite_accepted: ["success", "users.status.active", "Active"],
  invited: ["info", "users.status.invited", "Invited"],
  inactive: ["neutral", "users.status.inactive", "Deactivated"],
};

export function StatusBadge({ status, t }) {
  const [variant, key, fallback] = STATUS[status] ?? STATUS.active;
  return <Badge variant={variant}>{t(key, fallback)}</Badge>;
}

export function Avatar({ user }) {
  return (
    <span className="user-avatar" aria-hidden="true">
      {initials(user)}
    </span>
  );
}
