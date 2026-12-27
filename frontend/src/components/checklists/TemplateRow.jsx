import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { groupedItems, lastRunOf, runsOf } from "../../checklists/model";
import { participantName } from "../../checklists/people";
import { useCalmPending } from "../../checklists/useCalm";
import { useTranslation } from "../../context/TranslationContext";
import { Button, IconButton, Menu } from "../ui";

/** One line of "My lists": open the list, or start / continue it with one click. */
export default function TemplateRow({ template, state, me, canManage, onStart }) {
  const { t, tn, locale } = useTranslation();
  const navigate = useNavigate();
  const { groups, loose } = groupedItems(state, template.id);
  const itemCount = groups.reduce((n, g) => n + g.items.length, 0) + loose.length;
  const last = lastRunOf(state, template.id);
  const active = runsOf(state, template.id).find((r) => r.status === "in_progress");
  const waiting = state.pendingRoot.get(template.id) ?? 0;
  const showWaiting = useCalmPending(waiting > 0);
  const owner = template.participants?.find?.((p) => p.userId === template.ownerUserId);
  const name = template.title;
  const menuLabel = t("checklists.template.actions", "Actions for checklist \"{name}\"", { name });

  const meta = [
    tn("checklists.itemCount", itemCount, { one: "{n} item", other: "{n} items" }),
    last?.startedAt ? t("checklists.lastUsed", "last used {date}", { date: new Date(last.startedAt).toLocaleDateString(locale) }) : null,
    template.ownerUserId !== me ? t("checklists.sharedBy", "From: {name}", { name: participantName(owner, { t }) }) : null,
    template.ownerUserId === me && template.shareCount > 0 ? tn("checklists.sharedWith", template.shareCount, { one: "Shared with {n} person", other: "Shared with {n} people" }) : null,
  ].filter(Boolean);

  return (
    <li className="checklists-template">
      <div className="checklists-template__text">
        <Link to={`/checklists/${template.id}`} className="checklists-template__link">
          {name}
        </Link>
        <p className="checklists-meta">{meta.join(" · ")}</p>
        {showWaiting && waiting > 0 && <p className="checklists-meta checklists-meta--pending">{tn("sync.status.pending", waiting, { one: "{n} change waiting", other: "{n} changes waiting" })}</p>}
      </div>
      {active ? (
        <Link to={`/checklists/runs/${active.id}`} className="btn btn--primary btn--md" aria-label={t("checklists.run.continueNamed", "Continue: {name}", { name })}>
          {t("checklists.run.continue", "Continue")}
        </Link>
      ) : (
        canManage && (
          <Button variant="secondary" aria-label={t("checklists.template.startNamed", "Start: {name}", { name })} onClick={() => onStart(template)}>
            <span aria-hidden="true">▶</span> {t("checklists.template.start", "Start")}
          </Button>
        )
      )}
      <Menu
        label={menuLabel}
        items={[
          { id: "open", label: canManage ? t("checklists.template.edit", "Edit list") : t("checklists.template.open", "Open list"), onSelect: () => navigate(`/checklists/${template.id}`) },
          ...(active && canManage ? [{ id: "another", label: t("checklists.run.startAnother", "Start a second copy"), onSelect: () => onStart(template) }] : []),
        ]}
        trigger={({ ref, props }) => <IconButton ref={ref} icon="more" variant="ghost" size="md" label={menuLabel} {...props} />}
      />
    </li>
  );
}
