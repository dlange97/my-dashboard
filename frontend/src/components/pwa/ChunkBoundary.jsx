import React from "react";
import { ChunkLoadError } from "../../app/lazyChunk";
import { useTranslation } from "../../context/TranslationContext";
import { serviceWorkerController } from "../../pwa/serviceWorker";
import { flushDrafts } from "../../utils/drafts";
import { hasUnsavedChanges } from "../../utils/unsavedChanges";
import { Button, Dialog, ErrorState, useConfirm } from "../ui";

/**
 * Message shown instead of a part of the app that did not load. Never reloads by itself (UX 2.8): "Refresh" keeps
 * drafts, asks before discarding unsaved edits and runs the before-update hooks (sync queue), like the update toast.
 */
function ChunkError({ as = "h2", compact = false, controller = serviceWorkerController() }) {
  const { t } = useTranslation();
  const [confirmDialog, confirm] = useConfirm();
  const refresh = async () => {
    flushDrafts();
    if (hasUnsavedChanges()) {
      const ok = await confirm({
        title: t("pwa.update.unsaved.title", "You have unsaved changes"),
        message: t("pwa.update.unsaved.body", "Refreshing now discards unsaved changes. You can save them first."),
        cancelLabel: t("pwa.update.unsaved.stay", "Stay"),
        confirmLabel: t("pwa.update.unsaved.reload", "Discard and refresh"),
      });
      if (!ok) return;
    }
    await controller.applyUpdate();
  };
  return (
    <>
      <ErrorState
        live
        as={as}
        variant={compact ? "compact" : "section"}
        title={t("pwa.chunk.title", "Couldn't load this part of the app")}
        body={t("pwa.chunk.body", "A newer version may be available, or you are offline. Refresh to continue.")}
        action={
          <Button size="sm" variant="secondary" onClick={refresh}>
            {t("pwa.update.reload", "Refresh")}
          </Button>
        }
      />
      {confirmDialog}
    </>
  );
}

/**
 * Error boundary for `lazyChunk` components; every other error passes through unchanged.
 * `resetKey`: a new value (e.g. the path) tries to render the children again. `onClose`: the part is a dialog,
 * so the message is one too and the page behind it stays. `compact`: a tile or an inline map.
 */
export default class ChunkBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    const { children, onClose, as, compact, controller } = this.props;
    if (!error) return children;
    if (!(error instanceof ChunkLoadError)) throw error;
    const message = <ChunkError as={as} compact={compact} controller={controller} />;
    if (!onClose) return message;
    return <ChunkErrorDialog onClose={onClose}>{message}</ChunkErrorDialog>;
  }
}

function ChunkErrorDialog({ onClose, children }) {
  const { t } = useTranslation();
  return (
    <Dialog open onClose={onClose} size="sm" title={t("state.error.server.title", "Something went wrong")}>
      {children}
    </Dialog>
  );
}
