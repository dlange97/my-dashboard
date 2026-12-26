import React, { useEffect, useState } from "react";
import api from "../../api/api";
import { useChecklists } from "../../checklists/ChecklistsContext";
import { participantName } from "../../checklists/people";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, Dialog, Input } from "../ui";

export const MAX_RECIPIENTS = 50;

/** Problem codes of POST /templates/{id}/share (C-backend) → text. Anything else: generic. */
export function shareErrorText(error, t) {
  const code = error?.code ?? null;
  if (error?.status === 422 && code === "share_target_invalid") {
    return t("checklists.share.error.target", "This person can't receive the checklist (not an active member of this space).");
  }
  if (error?.status === 422 && code === "limit_exceeded") return t("checklists.share.limit", "You've reached the limit of 50 people.");
  if (error?.status === 503) return t("checklists.share.error.unavailable", "Sharing is unavailable right now. Nothing was shared. Try again in a moment.");
  if (error?.status === 429) return t("checklists.share.error.rateLimited", "Too many attempts. Try again in a moment.");
  if (error?.status === 0 || error?.status === undefined) return t("checklists.share.needsOnline", "Needs a connection");
  return t("share.error", "Couldn't share.");
}

const nameOf = (user, unknown) => {
  const full = `${String(user?.firstName ?? "").trim()} ${String(user?.lastName ?? "").trim()}`.trim();
  return full || user?.displayName || user?.email || unknown;
};

/** UX 1.8: who has access (n of 50), add a person, remove access. Online only (REST). */
export default function ShareChecklistDialog({ template, onClose, client = api }) {
  const { t } = useTranslation();
  const { syncNow, scope } = useChecklists();
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState([]);
  const [known, setKnown] = useState([]); // every account the picker returned: e-mail fallback of a nameless participant
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState("");
  const unknown = t("checklists.unknownUser", "Unknown user");
  const participants = (template.participants ?? []).filter((p) => p.userId !== template.ownerUserId);
  const sharedIds = new Set([...(template.sharedWithUserIds ?? []), ...participants.map((p) => p.userId)]);
  const count = Math.max(template.shareCount ?? 0, sharedIds.size);

  useEffect(() => {
    let cancelled = false;
    client
      .getShareableUsers({ page: 1, perPage: 50, search }, scope?.instanceId)
      .then((response) => {
        if (cancelled) return;
        const list = Array.isArray(response) ? response : Array.isArray(response?.items) ? response.items : [];
        setKnown(list);
        setUsers(list.filter((u) => u.id !== scope?.userId && !sharedIds.has(u.id)));
      })
      .catch(() => !cancelled && setUsers([]));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, client, template.id]);

  const share = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.shareChecklistTemplate(template.id, selected, scope?.instanceId);
      const user = users.find((u) => u.id === selected);
      setStatus(t("checklists.share.done", "Shared with {name}.", { name: nameOf(user, unknown) }));
      setSelected("");
      syncNow().catch(() => {});
    } catch (e) {
      setError(shareErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (participant) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.unshareChecklistTemplate(template.id, participant.userId, scope?.instanceId);
      setStatus(t("checklists.share.revoked", "Access removed: {name}. {name} will no longer see runs of this checklist.", { name: participantName(participant, { t, users: known }) }));
      syncNow().catch(() => {});
    } catch (e) {
      setError(shareErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      busy={busy}
      title={t("checklists.share.title", "Share \"{name}\"", { name: template.title })}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t("common.close", "Close")}
        </Button>
      }
    >
      <p>{t("checklists.share.body", "People you share with will see the template and all its runs, including history.")}</p>
      {error && (
        <Alert variant="danger" live="assertive">
          {error}
        </Alert>
      )}
      <p role="status" className="checklists-status">
        {status}
      </p>
      {count >= MAX_RECIPIENTS ? (
        <p>{t("checklists.share.limit", "You've reached the limit of 50 people.")}</p>
      ) : (
        <div className="checklists-share-pick">
          <Input
            type="search"
            aria-label={t("share.search", "Search users by name or e-mail")}
            placeholder={t("share.search", "Search users by name or e-mail")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <fieldset className="share-modal-list">
            <legend className="visually-hidden">{t("share.pickUser", "User")}</legend>
            {users.length === 0 ? (
              <p className="share-modal-empty">{t("share.empty", "No users found.")}</p>
            ) : (
              users.map((u) => (
                <label key={u.id} className="share-modal-option">
                  <input type="radio" name="share-user" value={u.id} checked={selected === u.id} onChange={() => setSelected(u.id)} />
                  <span>{nameOf(u, unknown)}</span>
                </label>
              ))
            )}
          </fieldset>
          <Button onClick={share} aria-disabled={!selected || busy || undefined}>
            {t("checklists.template.share", "Share")}
          </Button>
        </div>
      )}
      <h3 className="checklists-group__title">{t("checklists.share.people", "Have access ({n} of 50)", { n: count })}</h3>
      <ul className="checklists-share-people">
        {participants.map((p) => (
          <li key={p.userId}>
            <span>{participantName(p, { t, users: known })}</span>
            <Button variant="ghost" size="sm" onClick={() => revoke(p)} aria-label={t("checklists.share.revokeName", "Remove access: {name}", { name: participantName(p, { t, users: known }) })}>
              {t("checklists.share.revoke", "Remove access")}
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
