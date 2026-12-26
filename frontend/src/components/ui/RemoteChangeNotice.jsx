import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import { useActorName, useRemoteActorId } from "../../live/useRemoteActor";
import { Alert } from "./Feedback";
import Button from "./Button";

/** K30: the name of whoever changed it (live `actorId` → /auth/users/options). Mounted only with a known actor. */
function ChangedByText({ actorId }) {
  const { t } = useTranslation();
  const name = useActorName(actorId);
  if (!name) return t("live.changed", "Changed elsewhere. Load the new version to discard your changes, or keep editing to overwrite it.");
  return t("live.changedBy", "Changed by {name}. Load their version to discard your changes, or keep editing to overwrite it.", { name });
}

/**
 * Non-blocking notice for a form or editor whose item changed (or was
 * deleted) in another place while the user had unsaved changes. Nothing is
 * overwritten until the user picks "Load their version": the local draft stays (K30).
 * `resourceType` + `resourceId` (live envelope names, e.g. "note") let it say who made the change.
 *
 *   <RemoteChangeNotice stale={live.stale} removed={removed} onReload={live.reload} resourceType="todo" resourceId={id} />
 */
export default function RemoteChangeNotice({
  stale = false,
  removed = false,
  onReload,
  onDismiss,
  removedText,
  removedAction,
  resourceType,
  resourceId,
  className = "",
}) {
  const { t } = useTranslation();
  const actorId = useRemoteActorId(resourceType, resourceId);
  if (removed) {
    return (
      <Alert variant="warning" live="polite" className={`remote-change ${className}`.trim()} action={removedAction}>
        {removedText ?? t("live.removed", "This item was deleted elsewhere. Your changes can't be saved.")}
      </Alert>
    );
  }
  if (!stale) return null;
  return (
    <Alert
      variant="info"
      live="polite"
      className={`remote-change ${className}`.trim()}
      onDismiss={onDismiss}
      action={
        onReload ? (
          <Button size="sm" variant="secondary" onClick={onReload}>
            {t("live.reloadTheirs", "Load their version")}
          </Button>
        ) : undefined
      }
    >
      {actorId ? (
        <ChangedByText actorId={actorId} />
      ) : (
        t("live.changed", "Changed elsewhere. Load the new version to discard your changes, or keep editing to overwrite it.")
      )}
    </Alert>
  );
}
