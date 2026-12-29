import React, { useState } from "react";
import { useChecklists } from "../../checklists/ChecklistsContext";
import { useAuth } from "../../context/AuthContext";
import { offlineData } from "../../offline/offlineData";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button } from "../ui";

/** The server refused checklists (403, also after renewing the session). Renders nothing otherwise. */
export default function NoAccess() {
  const { moduleLost, keepDraftForRelogin } = useChecklists();
  const { logout, user } = useAuth();
  const [unsent, setUnsent] = useState(0);
  const { t } = useTranslation();
  if (!moduleLost) return null;
  const { texts } = moduleLost;
  const signInAgain = async () => {
    // Unsent changes of any instance are lost on sign-out: ask once before that happens.
    if (!unsent) {
      const pending = await offlineData().pendingChanges(user?.id ?? null).catch(() => 0);
      if (pending > 0) return setUnsent(pending);
    }
    keepDraftForRelogin();
    logout();
  };
  return (
    <Alert variant="error" live="assertive" title={t("checklists.noAccess.title", "No access to checklists")}>
      {t("checklists.noAccess.body", "The server refused access to your lists. Sign in again.")}
      {texts.length > 0 && (
        <>
          <p>{t("checklists.noAccess.unsaved", "The server did not take this. Copy it before signing out:")}</p>
          <ul>
            {texts.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
          <Button variant="secondary" size="sm" onClick={() => navigator.clipboard?.writeText(texts.join("\n")).catch(() => {})}>
            {t("checklists.accessLost.copy", "Copy texts")}
          </Button>
        </>
      )}
      {unsent > 0 && <p>{t("checklists.noAccess.unsentWarning", "Unsent changes will be lost: {count}. Press again to sign out.", { count: unsent })}</p>}
      <p>
        <Button onClick={signInAgain}>{t("checklists.noAccess.signIn", "Sign in again")}</Button>
      </p>
    </Alert>
  );
}
