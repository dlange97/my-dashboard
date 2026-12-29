// Dialogs of the checklist module: access lost (UX 2.4), sign-out with unsent changes (UX 2.5), module lost.
// Plain text only (C30): names and item texts come from other people and are rendered as <Text>.
import React, { useCallback, useState } from "react";
import { Modal, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { useOptionalChecklists, type ChecklistsValue } from "../ChecklistsContext";
import { useChecklistText } from "../i18n";
import { offlineStore } from "../sync/offlineStore";
import { borderRadius, colors, fontSize, spacing } from "../../theme";

function DialogShell({ title, children, onRequestClose }: { title: string; children: React.ReactNode; onRequestClose: () => void }) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={styles.overlay}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          {children}
        </View>
      </View>
    </Modal>
  );
}

function DialogButton({ label, onPress, variant = "secondary", disabled = false, testID }: { label: string; onPress: () => void; variant?: "primary" | "secondary" | "danger"; disabled?: boolean; testID?: string }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={[styles.button, variant === "primary" && styles.primary, variant === "danger" && styles.danger, disabled && styles.disabled]}
      testID={testID}
    >
      <Text style={[styles.buttonText, variant !== "secondary" && styles.buttonTextInverse]}>{label}</Text>
    </Pressable>
  );
}

/** UX 2.4: shown once when the owner stopped sharing (or deleted) a template the user worked on. */
export function AccessLostModal() {
  const checklists = useOptionalChecklists();
  const { tx, tp } = useChecklistText();
  const lost = checklists?.accessLost;
  if (!checklists || !lost) return null;
  const name = lost.name || tx("checklists.unknown");
  return (
    <DialogShell title={tx("checklists.accessLost.title", { name })} onRequestClose={checklists.closeAccessLost}>
      <Text style={styles.body}>{tx("checklists.accessLost.body")}</Text>
      {lost.unsaved > 0 && <Text style={styles.body}>{tp("checklists.accessLost.unsaved", lost.unsaved)}</Text>}
      {lost.texts.length > 0 && (
        <>
          <Text style={styles.body}>{tx("checklists.accessLost.yourItems")}</Text>
          {lost.texts.slice(0, 20).map((text, i) => (
            <Text key={`${i}-${text}`} style={styles.item}>
              {`• ${text}`}
            </Text>
          ))}
        </>
      )}
      <View style={styles.actions}>
        {lost.texts.length > 0 && (
          <DialogButton
            label={tx("checklists.accessLost.share")}
            onPress={() => {
              // the system share sheet offers "Copy"; the texts are the user's own items
              Share.share({ message: lost.texts.join("\n") }).catch(() => {});
            }}
          />
        )}
        <DialogButton label={tx("checklists.close")} variant="primary" onPress={checklists.closeAccessLost} testID="access-lost-close" />
      </View>
    </DialogShell>
  );
}

type LogoutPhase = { kind: "idle" } | { kind: "ask"; pending: number } | { kind: "sending"; done: number; total: number } | { kind: "failed"; failed: number };

/**
 * UX 2.5: sign-out with unsent changes. `request()` signs out at once when nothing is waiting; otherwise the
 * dialog offers "Send and sign out" (online) or only "Sign out and discard" (offline). Every sign-out wipes the
 * offline data (SR-C35a), so the dialog says what is lost.
 */
export function useLogoutGuard(logout: () => Promise<void>, userId: string | null) {
  const checklists = useOptionalChecklists();
  const { tx, tp } = useChecklistText();
  const [phase, setPhase] = useState<LogoutPhase>({ kind: "idle" });
  const online = checklists?.online !== false;

  const request = useCallback(async () => {
    const pending = await offlineStore().pendingChanges(userId);
    if (pending === 0) {
      await logout();
      return;
    }
    setPhase({ kind: "ask", pending });
  }, [logout, userId]);

  const close = () => setPhase({ kind: "idle" });

  const sendAndSignOut = async () => {
    setPhase({ kind: "sending", done: 0, total: phase.kind === "ask" ? phase.pending : 0 });
    const flush: ChecklistsValue["flush"] = checklists?.flush ?? ((onProgress) => offlineStore().flushPending(onProgress));
    const result = await flush((progress) => setPhase({ kind: "sending", done: progress.sent, total: progress.total })).catch(() => ({ sent: 0, total: 0, failed: 1 }));
    const left = await offlineStore().pendingChanges(userId);
    if (result.failed > 0 || left > 0) {
      setPhase({ kind: "failed", failed: Math.max(result.failed, left) });
      return;
    }
    close();
    await logout();
  };

  const discard = async () => {
    close();
    await logout();
  };

  let dialog: React.ReactNode = null;
  if (phase.kind !== "idle") {
    const pending = phase.kind === "ask" ? phase.pending : phase.kind === "failed" ? phase.failed : phase.total;
    dialog = (
      <DialogShell title={tp("sync.logout.title", pending)} onRequestClose={phase.kind === "sending" ? () => {} : close}>
        {phase.kind === "sending" ? (
          <Text style={styles.body} accessibilityLiveRegion="polite">
            {tx("sync.logout.sending", { done: phase.done, total: phase.total })}
          </Text>
        ) : (
          <>
            {phase.kind === "failed" && <Text style={[styles.body, styles.error]}>{tx("sync.logout.failed", { n: phase.failed })}</Text>}
            <Text style={styles.body}>{online ? tx("sync.logout.bodyOnline") : tx("sync.logout.bodyOffline")}</Text>
          </>
        )}
        <View style={styles.actionsColumn}>
          {online && phase.kind !== "sending" && <DialogButton label={tx("sync.logout.sendAndSignOut")} variant="primary" onPress={sendAndSignOut} testID="logout-send" />}
          <DialogButton
            label={online ? tx("sync.logout.signOutDiscard") : tx("sync.logout.discard")}
            variant="danger"
            onPress={discard}
            disabled={phase.kind === "sending"}
            testID="logout-discard"
          />
          <DialogButton label={tx("sync.logout.cancel")} onPress={close} disabled={phase.kind === "sending"} testID="logout-cancel" />
        </View>
      </DialogShell>
    );
  }
  return { request, dialog };
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "center", padding: spacing.lg },
  card: { backgroundColor: colors.surface, borderRadius: borderRadius.lg, padding: spacing.lg },
  title: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text, marginBottom: spacing.sm },
  body: { fontSize: fontSize.md, color: colors.text, marginBottom: spacing.sm },
  error: { color: colors.danger },
  item: { fontSize: fontSize.md, color: colors.textSecondary, marginLeft: spacing.sm },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm, marginTop: spacing.md, flexWrap: "wrap" },
  actionsColumn: { marginTop: spacing.md, gap: spacing.sm },
  button: { minHeight: 44, paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: colors.border },
  primary: { backgroundColor: colors.primary, borderColor: colors.primary },
  danger: { backgroundColor: colors.danger, borderColor: colors.danger },
  disabled: { opacity: 0.5 },
  buttonText: { fontSize: fontSize.md, fontWeight: "600", color: colors.text },
  buttonTextInverse: { color: colors.textInverse },
});
