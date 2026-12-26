import React, { useCallback, useState } from "react";
import { Navigate, NavLink, useNavigate, useParams } from "react-router-dom";
import AccessSettings from "../components/auth/AccessSettings";
import AiIntegrationsSettings from "../components/settings/AiIntegrationsSettings";
import JwtSessionSettings from "../components/auth/JwtSessionSettings";
import SecurityLogSettings from "../components/auth/SecurityLogSettings";
import NotificationSettings from "../components/notifications/NotificationSettings";
import TranslationSettings from "../components/translations/TranslationSettings";
import WishSearchSettings from "../components/wishsearch/WishSearchSettings";
import { SettingsDirtyContext } from "../components/settings/settingsKit";
import { ConfirmDialog, PageHeader, ReadOnlyNotice } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { MQ, useMediaQuery } from "../hooks/useMediaQuery";
import { INTEGRATIONS_MANAGE, PLATFORM_MANAGE, SETTINGS_VIEW } from "../auth/permissions";
import "../styles/settings.css";

const ALIASES = { notifications: "email-templates", "jwt-session": "session" };

/**
 * Settings: section nav (links, URL = /settings/:section) + one section.
 * Sections editing global resources get readOnly={!platform.manage}; roles
 * and templates stay readable with settings.view, while session,
 * translations and the security log are hidden without platform.manage.
 * Personal preferences (Wish Search defaults, stored in localStorage) stay
 * editable for everybody. AI integrations (F6) follow integrations.manage
 * instead of platform.manage and show their own read-only notice.
 */
export function useSettingsSections() {
  const { hasPermission } = useAuth();
  const { t } = useTranslation();
  // W6: global resources are written by the platform operator only (never decided by role name).
  const platform = hasPermission(PLATFORM_MANAGE);
  const readOnly = !platform;

  const sections = [
    {
      id: "access",
      label: t("settings.section.access", "Roles and permissions"),
      description: t("settings.section.access.description", "Who can view and manage each module."),
      render: () => <AccessSettings readOnly={readOnly} />,
    },
    ...(platform
      ? [
          {
            id: "session",
            label: t("settings.section.session", "Session (JWT)"),
            description: t("settings.section.session.description", "How long users stay signed in."),
            render: () => <JwtSessionSettings readOnly={readOnly} />,
          },
        ]
      : []),
    {
      id: "email-templates",
      label: t("settings.section.emailTemplates", "Message templates"),
      description: t("settings.section.emailTemplates.description", "Inbox, e-mail and push messages for each notification."),
      render: () => <NotificationSettings readOnly={readOnly} />,
    },
    // F6: status for settings.view, keys + audit for integrations.manage (own read-only notice).
    ...(hasPermission(SETTINGS_VIEW)
      ? [
          {
            id: "ai-integrations",
            label: t("settings.section.aiIntegrations", "AI integrations"),
            description: t("settings.section.aiIntegrations.description", "API keys of Gemini, ChatGPT and Claude, stored encrypted."),
            locked: !hasPermission(INTEGRATIONS_MANAGE),
            ownNotice: true,
            render: () => <AiIntegrationsSettings />,
          },
        ]
      : []),
    {
      id: "wish-search",
      label: t("settings.section.wishSearch", "Wish Search (AI)"),
      description: t("settings.section.wishSearch.description", "Your default topic and number of results."),
      personal: true,
      render: () => <WishSearchSettings />,
    },
    ...(platform
      ? [
          {
            id: "translations",
            label: t("settings.section.translations", "Translations"),
            description: t("settings.section.translations.description", "Interface texts in Polish and English."),
            render: () => <TranslationSettings readOnly={readOnly} />,
          },
          {
            id: "security-log",
            label: t("settings.section.securityLog", "Security log"),
            description: t("settings.section.securityLog.description", "Blocked sign-in attempts and rate limits."),
            personal: true,
            render: () => <SecurityLogSettings />,
          },
        ]
      : []),
  ];

  return { sections, readOnly };
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const { section: sectionParam } = useParams();
  const navigate = useNavigate();
  const wide = useMediaQuery(MQ.lg);
  const { sections, readOnly } = useSettingsSections();
  const [dirty, setDirty] = useState(false);
  const [pendingTo, setPendingTo] = useState(null);
  const reportDirty = useCallback((value) => setDirty(Boolean(value)), []);

  if (sectionParam && ALIASES[sectionParam]) {
    return <Navigate to={`/settings/${ALIASES[sectionParam]}`} replace />;
  }
  const active = sections.find((s) => s.id === sectionParam) ?? null;
  if (sectionParam && !active) return <Navigate to="/settings" replace />;
  if (!sectionParam && wide && sections[0]) return <Navigate to={`/settings/${sections[0].id}`} replace />;

  const guard = (to) => (event) => {
    if (!dirty) return;
    event.preventDefault();
    setPendingTo(to);
  };

  const lockLabel = t("settings.readOnly.badge", "view only");
  const nav = (
    <nav aria-label={t("settings.sections", "Settings sections")} className={`settings-nav${active ? "" : " settings-nav--cards"}`}>
      <ul>
        {sections.map((section) => (
          <li key={section.id}>
            <NavLink to={`/settings/${section.id}`} className="settings-nav__link" onClick={guard(`/settings/${section.id}`)}>
              <span className="settings-nav__label">
                {section.label}
                {(section.locked ?? (readOnly && !section.personal)) && (
                  <span className="settings-nav__lock" role="img" aria-label={lockLabel}>
                    🔒
                  </span>
                )}
              </span>
              {!active && <span className="settings-nav__description">{section.description}</span>}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );

  return (
    <div className="settings-page">
      <PageHeader
        title={t("settings.title", "Settings")}
        back={!wide && active ? { to: "/settings", label: t("settings.title", "Settings") } : undefined}
      />
      <div className={`settings-layout${active ? " settings-layout--section" : ""}`}>
        {(wide || !active) && nav}
        {active && (
          <section className="settings-panel" aria-labelledby="settings-section-title">
            <h2 id="settings-section-title" className="settings-panel__title">
              {active.label}
            </h2>
            <p className="settings-panel__description">{active.description}</p>
            {readOnly && !active.personal && !active.ownNotice && (
              <ReadOnlyNotice>
                {t("readOnly.platform", "View only. Changing global settings requires the platform permission (platform.manage).")}
              </ReadOnlyNotice>
            )}
            <SettingsDirtyContext.Provider value={reportDirty}>
              <div key={active.id}>{active.render()}</div>
            </SettingsDirtyContext.Provider>
          </section>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingTo)}
        title={t("settings.discardTitle", "Discard unsaved changes?")}
        message={t("settings.discardBody", "Your changes in this section haven't been saved.")}
        confirmLabel={t("settings.discard", "Discard changes")}
        cancelLabel={t("settings.keepEditing", "Keep editing")}
        onCancel={() => setPendingTo(null)}
        onConfirm={() => {
          const to = pendingTo;
          setPendingTo(null);
          setDirty(false);
          navigate(to);
        }}
      />
    </div>
  );
}
