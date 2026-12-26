import React from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "../../context/TranslationContext";
import { useTheme } from "../../theme/ThemeContext";
import Menu from "../ui/Menu";
import { Avatar } from "../ui/Display";
import { usePwaInstall } from "../../pwa/usePwa";

function displayName(user) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.email || "";
}

/**
 * Account menu: name + e-mail, instance switch (several instances),
 * language (radio), theme (radio), sign out.
 */
export default function UserMenu({ user, canSwitchInstance, onSwitchInstance, onChangeLocale, onSignOut }) {
  const { t, locale } = useTranslation();
  const { preference, setPreference } = useTheme();
  const name = displayName(user);
  const pwa = usePwaInstall();
  const navigate = useNavigate();

  const items = [
    { type: "label", label: name !== user?.email ? `${name} · ${user?.email ?? ""}` : name },
    ...(canSwitchInstance
      ? [{ id: "switch", label: t("shell.instance.switch", "Switch instance"), onSelect: onSwitchInstance }]
      : []),
    // S05: "this is my device" (offline data) for every signed-in user.
    // O-4: the desktop app keeps offline data in its own store (Rust, keyring): no browser setting there.
    ...(import.meta.env.VITE_PLATFORM === "desktop"
      ? []
      : [{ id: "device", label: t("shell.user.device", "This device"), onSelect: () => navigate("/device") }]),
    // UX 2.7: permanent entry while the browser allows installing.
    ...(pwa.canInstall ? [{ id: "install", label: t("pwa.install.menu", "Install app"), onSelect: pwa.install }] : []),
    { type: "separator" },
    { type: "label", label: t("shell.user.language", "Language") },
    { type: "radio", id: "lang-pl", label: "Polski", checked: locale === "pl", onSelect: () => onChangeLocale("pl") },
    { type: "radio", id: "lang-en", label: "English", checked: locale === "en", onSelect: () => onChangeLocale("en") },
    { type: "separator" },
    { type: "label", label: t("shell.user.theme", "Theme") },
    ...["system", "light", "dark"].map((value) => ({
      type: "radio",
      id: `theme-${value}`,
      label: t(`shell.user.theme.${value}`, value),
      checked: preference === value,
      onSelect: () => setPreference(value),
    })),
    { type: "separator" },
    { id: "signout", label: t("shell.user.signOut", "Sign out"), onSelect: onSignOut },
  ];

  return (
    <Menu
      items={items}
      label={t("shell.user.menu", "Account menu")}
      className="user-menu"
      trigger={({ ref, props }) => (
        <button
          ref={ref}
          type="button"
          className="user-menu__trigger"
          aria-label={t("shell.user.menu", "Account menu")}
          {...props}
        >
          <Avatar name={name} email={user?.email} userKey={user?.id} size={32} />
          <span aria-hidden="true" className="user-menu__chevron">▾</span>
        </button>
      )}
    />
  );
}
