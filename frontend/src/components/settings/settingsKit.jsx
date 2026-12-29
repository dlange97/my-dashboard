import React, { createContext, useCallback, useContext, useEffect } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { apiErrorMessage, specificApiErrorMessage } from "../../utils/apiErrorMessage";
import { useUnsavedChanges } from "../../utils/unsavedChanges";
import { Button, useToast } from "../ui";

/** Lets a settings section report unsaved changes to the page (section nav guard). */
export const SettingsDirtyContext = createContext(() => {});

/** Registers `dirty` with the settings page and the global unsaved-changes registry. */
export function useSettingsDirty(dirty) {
  const report = useContext(SettingsDirtyContext);
  useUnsavedChanges(dirty);
  useEffect(() => {
    report(dirty);
    return () => report(false);
  }, [dirty, report]);
}

/**
 * Runs a settings mutation with the shared error policy: 403 → "You don't
 * have permission to make this change." + permissions refreshed from
 * /auth/me (the UI may be stale); other errors → toast. Rethrows.
 */
export function useSettingsMutation() {
  const { refreshProfile } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();

  return useCallback(
    async (fn, { errorMessage, successMessage } = {}) => {
      try {
        const result = await fn();
        if (successMessage) toast.success(successMessage);
        return result;
      } catch (error) {
        if (error?.status === 403) {
          toast.error(
            specificApiErrorMessage(error, t) ?? t("settings.forbiddenMutation", "You don't have permission to make this change."),
          );
          refreshProfile?.();
        } else {
          toast.error(apiErrorMessage(error, errorMessage ?? t("settings.saveError", "Couldn't save settings."), undefined, t));
        }
        throw error;
      }
    },
    [refreshProfile, t, toast],
  );
}

/** Sticky bar shown while a section has unsaved changes. */
export function SettingsDirtyBar({ dirty, saving = false, onSave, onDiscard }) {
  const { t } = useTranslation();
  if (!dirty) return null;
  return (
    <div className="settings-dirty-bar" role="region" aria-label={t("settings.unsaved", "You have unsaved changes")}>
      <p className="settings-dirty-bar__text">{t("settings.unsaved", "You have unsaved changes")}</p>
      <div className="settings-dirty-bar__actions">
        <Button variant="secondary" onClick={onDiscard} disabled={saving}>
          {t("settings.discard", "Discard changes")}
        </Button>
        <Button onClick={onSave} loading={saving}>
          {t("settings.save", "Save changes")}
        </Button>
      </div>
    </div>
  );
}

/** Yes/No rendered as text + icon (read-only matrices), never a disabled checkbox. */
export function YesNo({ value }) {
  const { t } = useTranslation();
  return (
    <span className={`yes-no yes-no--${value ? "yes" : "no"}`}>
      <span aria-hidden="true">{value ? "✓" : "—"}</span> {value ? t("common.yes", "Yes") : t("common.no", "No")}
    </span>
  );
}
