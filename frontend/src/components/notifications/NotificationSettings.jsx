import React, { useCallback, useEffect, useMemo, useState } from "react";
import api from "../../api/api";
import { useTranslation } from "../../context/TranslationContext";
import { sanitizeRichText } from "../../utils/sanitizeRichText";
import { EmptyState, ErrorState, Field, Input, ListSkeleton, Select, Switch, Textarea, useConfirm } from "../ui";
import { SettingsDirtyBar, YesNo, useSettingsDirty, useSettingsMutation } from "../settings/settingsKit";

const CHANNELS = ["inbox", "email", "push"];
const EMPTY_CHANNEL = { enabled: false, title: "", body: "" };

const TEMPLATE_NAMES = {
  "request-access": ["settings.templates.requestAccess", "Access request"],
  "resource-shared-note": ["settings.templates.sharedNote", "Note shared"],
  "resource-shared-todo": ["settings.templates.sharedTodo", "Task shared"],
  "resource-shared-shopping-list": ["settings.templates.sharedShopping", "Shopping list shared"],
  "resource-shared-event": ["settings.templates.sharedEvent", "Event shared"],
  "user-invited": ["settings.templates.userInvited", "User invitation"],
};

function templateName(t, key) {
  const known = TEMPLATE_NAMES[key];
  if (known) return t(known[0], known[1]);
  return key
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const channelOf = (template, channel) => ({ ...EMPTY_CHANNEL, ...(template?.channels?.[channel] ?? {}) });

function toPayload(template) {
  const payload = {};
  CHANNELS.forEach((channel) => {
    const value = channelOf(template, channel);
    payload[`${channel}Enabled`] = Boolean(value.enabled);
    payload[`${channel}Title`] = value.title ?? "";
    payload[`${channel}Body`] = value.body ?? "";
  });
  return payload;
}

/** Rendered preview of a message body: HTML bodies are sanitized, plain text keeps line breaks. */
function BodyPreview({ body }) {
  if (!body) return <span>—</span>;
  if (/<[a-z][\s\S]*>/i.test(body)) {
    return <div className="template-preview__html" dangerouslySetInnerHTML={{ __html: sanitizeRichText(body) }} />;
  }
  return <p className="template-preview__text">{body}</p>;
}

/**
 * Message templates (inbox / e-mail / push) per notification type. With
 * readOnly the selected template is shown as a rendered preview, no editor.
 */
export default function NotificationSettings({ readOnly = false }) {
  const { t } = useTranslation();
  const mutate = useSettingsMutation();
  const [confirmDialog, confirm] = useConfirm();
  const [state, setState] = useState({ loading: true, error: null, items: [] });
  const [selectedKey, setSelectedKey] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api
      .getNotificationTemplates()
      .then((data) => setState({ loading: false, error: null, items: Array.isArray(data?.items) ? data.items : [] }))
      .catch((error) => setState((s) => ({ ...s, loading: false, error })));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const template = state.items.find((item) => item.key === selectedKey) ?? state.items[0] ?? null;
  const current = draft ?? template;
  const dirty = useMemo(
    () => Boolean(draft && template) && JSON.stringify(toPayload(draft)) !== JSON.stringify(toPayload(template)),
    [draft, template],
  );
  useSettingsDirty(dirty);

  const select = async (key) => {
    if (dirty) {
      const ok = await confirm({ title: t("settings.discardTitle", "Discard unsaved changes?"), confirmLabel: t("settings.discard", "Discard changes") });
      if (!ok) return;
    }
    setDraft(null);
    setSelectedKey(key);
  };

  const setChannel = (channel, field, value) =>
    setDraft((prev) => {
      const base = prev ?? template;
      return { ...base, channels: { ...base.channels, [channel]: { ...channelOf(base, channel), [field]: value } } };
    });

  const save = async () => {
    setSaving(true);
    try {
      const data = await mutate(() => api.updateNotificationTemplate(draft.key, toPayload(draft)), {
        successMessage: t("settings.saved", "Settings saved."),
      });
      const next = data?.key ? data : draft;
      setState((s) => ({ ...s, items: s.items.map((item) => (item.key === next.key ? next : item)) }));
      setDraft(null);
    } catch {
      // toast shown by useSettingsMutation
    } finally {
      setSaving(false);
    }
  };

  if (state.loading) return <ListSkeleton rows={4} />;
  if (state.error) return <ErrorState error={state.error} onRetry={load} />;
  if (!template) {
    return <EmptyState variant="compact" title={t("settings.templates.empty", "No custom templates – defaults are used.")} />;
  }

  const channelLabel = (channel) => t(`settings.channel.${channel}`, { inbox: "Inbox", email: "E-mail", push: "Push" }[channel]);

  return (
    <div className="template-settings">
      {confirmDialog}
      <Field label={t("settings.templates.select", "Template")} className="template-settings__select">
        <Select value={template.key} onChange={(e) => select(e.target.value)}>
          {state.items.map((item) => (
            <option key={item.key} value={item.key}>
              {templateName(t, item.key)}
            </option>
          ))}
        </Select>
      </Field>

      <div className="template-settings__channels">
        {CHANNELS.map((channel) => {
          const value = channelOf(current, channel);
          return (
            <section key={channel} className="template-channel" aria-labelledby={`template-channel-${channel}`}>
              <h3 id={`template-channel-${channel}`} className="template-channel__title">
                {channelLabel(channel)}
              </h3>
              {readOnly ? (
                <dl className="template-preview">
                  <dt>{t("settings.templates.enabled", "Enabled")}</dt>
                  <dd>
                    <YesNo value={Boolean(value.enabled)} />
                  </dd>
                  <dt>{t("settings.templates.subject", "Subject")}</dt>
                  <dd>{value.title || "—"}</dd>
                  <dt>{t("settings.templates.body", "Message")}</dt>
                  <dd>
                    <BodyPreview body={value.body} />
                  </dd>
                </dl>
              ) : (
                <div className="settings-form">
                  <Switch
                    label={t("settings.templates.enabledFor", "Send via {channel}", { channel: channelLabel(channel) })}
                    checked={Boolean(value.enabled)}
                    onChange={(e) => setChannel(channel, "enabled", e.target.checked)}
                  />
                  <Field label={t("settings.templates.subject", "Subject")}>
                    <Input value={value.title ?? ""} onChange={(e) => setChannel(channel, "title", e.target.value)} />
                  </Field>
                  <Field label={t("settings.templates.body", "Message")}>
                    <Textarea rows={4} value={value.body ?? ""} onChange={(e) => setChannel(channel, "body", e.target.value)} />
                  </Field>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <SettingsDirtyBar dirty={dirty} saving={saving} onSave={save} onDiscard={() => setDraft(null)} />
    </div>
  );
}
