// UX 2.1 / 3.2: sync indicator in the header (headerRight) and its panel as a bottom sheet (Modal).
// Plain text only (C30). The accessible name carries the full state.
import React, { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { SyncStatus } from "@mydashboard/sync-core";
import { useOptionalChecklists } from "../ChecklistsContext";
import { useChecklistText, type Translate, type TranslatePlural } from "../i18n";
import { attentionText } from "../attentionText";
import { lastMinClientVersion } from "../sync/transport";
import { borderRadius, colors, fontSize, spacing } from "../../theme";

export type SyncKind = "synced" | "syncing" | "offline" | "retrying" | "attention" | "limit" | "paused";
export interface SyncSummary {
  kind: SyncKind;
  pending: number;
  retryInS: number | null;
  attention: number;
}

/** Same rules as the web chip (frontend syncSummary.js). */
export function syncSummary(
  status: SyncStatus | null,
  { attention = 0, online = true, now = Date.now(), queueLimit = 5000 }: { attention?: number; online?: boolean | null; now?: number; queueLimit?: number } = {},
): SyncSummary {
  const pending = status?.pending ?? 0;
  const base = { pending, retryInS: null, attention };
  if (pending >= queueLimit) return { ...base, kind: "limit" };
  if (attention > 0) return { ...base, kind: "attention" };
  if (status?.state === "paused" || status?.state === "stopped") return { ...base, kind: status.reason ? "paused" : "synced" };
  if (online === false || status?.online === false) return { ...base, kind: "offline" };
  if (status?.state === "syncing") return { ...base, kind: "syncing" };
  if (status?.reason === "deferred" && pending > 0) return { ...base, kind: "retrying" };
  if (status?.state === "retrying") {
    const retryInS = status.nextRetryAt ? Math.max(1, Math.ceil((status.nextRetryAt - now) / 1000)) : null;
    return { ...base, kind: "retrying", retryInS };
  }
  return { ...base, kind: pending > 0 ? "syncing" : "synced" };
}

export function syncText(summary: SyncSummary, tx: Translate, tp: TranslatePlural): string {
  const pending = tp("sync.status.pending", summary.pending);
  switch (summary.kind) {
    case "limit":
      return tx("sync.status.limit");
    case "attention":
      return tp("sync.status.attention", summary.attention);
    case "offline":
      return summary.pending > 0 ? tx("sync.status.offlinePending", { pending }) : tx("sync.status.offline");
    case "syncing":
      return tx("sync.status.syncing");
    case "retrying":
      return summary.retryInS ? tx("sync.status.retrying", { s: summary.retryInS }) : tx("sync.status.retryingSoon");
    case "paused":
      return tx("sync.status.paused");
    default:
      return tx("sync.status.synced");
  }
}

const ICON: Record<SyncKind, string> = { synced: "✓", syncing: "↻", offline: "☁", retrying: "!", attention: "!", limit: "!", paused: "!" };

function toneOf(kind: SyncKind): string {
  if (kind === "attention" || kind === "limit") return colors.danger;
  if (kind === "offline" || kind === "retrying" || kind === "paused") return colors.warning;
  return colors.textSecondary;
}

/** Header indicator; opens the panel. */
export function SyncStatusButton() {
  const checklists = useOptionalChecklists();
  const { tx, tp } = useChecklistText();
  const [open, setOpen] = useState(false);
  if (!checklists?.enabled) return null;
  const summary = syncSummary(checklists.status, { attention: checklists.attention.length, online: checklists.online });
  const label = syncText(summary, tx, tp);
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={tx("sync.status.open", { state: label })}
        hitSlop={8}
        style={styles.chip}
        testID="sync-status"
      >
        <Text style={[styles.chipIcon, { color: toneOf(summary.kind) }]} importantForAccessibility="no">
          {ICON[summary.kind]}
        </Text>
        {summary.kind !== "synced" && (
          <Text style={[styles.chipText, { color: toneOf(summary.kind) }]} numberOfLines={1}>
            {summary.pending > 0 && summary.kind !== "attention" ? String(summary.pending) : ""}
          </Text>
        )}
      </Pressable>
      {open && <SyncPanel onClose={() => setOpen(false)} />}
    </>
  );
}

export function SyncPanel({ onClose }: { onClose: () => void }) {
  const checklists = useOptionalChecklists();
  const { tx, tp } = useChecklistText();
  if (!checklists) return null;
  const { status, attention, online } = checklists;
  const summary = syncSummary(status, { attention: attention.length, online });
  const last = status?.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString() : null;
  const outdated = status?.reason === "client_outdated";
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose} accessibilityRole="button" accessibilityLabel={tx("checklists.close")} />
      <View style={styles.sheet} accessibilityViewIsModal>
        <Text style={styles.title} accessibilityRole="header">
          {tx("sync.panel.title")}
        </Text>
        <Text style={styles.line}>{syncText(summary, tx, tp)}</Text>
        {outdated && (
          <Text style={[styles.line, styles.warn]}>
            {tx("checklists.errors.clientOutdatedMobile")}
            {lastMinClientVersion() ? ` (${lastMinClientVersion()})` : ""}
          </Text>
        )}
        {online === false && <Text style={styles.line}>{tx("sync.panel.offline")}</Text>}
        <Text style={styles.line}>{last ? tx("sync.panel.last", { when: last }) : tx("sync.panel.never")}</Text>
        <Text style={styles.line}>{(status?.pending ?? 0) > 0 ? tx("sync.panel.pending", { n: status?.pending ?? 0 }) : tx("sync.panel.pendingNone")}</Text>
        <Text style={styles.subtitle} accessibilityRole="header">
          {attention.length ? tx("sync.panel.attention", { n: attention.length }) : tx("sync.panel.attentionNone")}
        </Text>
        <ScrollView style={styles.list}>
          {attention.map((entry) => (
            <View key={entry.id} style={styles.attention}>
              <Text style={styles.attentionText}>{attentionText(entry, tx)}</Text>
              <Pressable
                onPress={() => checklists.dismissAttention(entry.id)}
                accessibilityRole="button"
                accessibilityLabel={`${tx("sync.panel.dismiss")}: ${attentionText(entry, tx)}`}
                style={styles.dismiss}
              >
                <Text style={styles.link}>{tx("sync.panel.dismiss")}</Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
        <View style={styles.actions}>
          <Pressable
            onPress={() => {
              checklists.syncNow().catch(() => {});
            }}
            accessibilityRole="button"
            style={[styles.button, styles.primary]}
          >
            <Text style={styles.primaryText}>{tx("sync.panel.now")}</Text>
          </Pressable>
          <Pressable onPress={onClose} accessibilityRole="button" style={styles.button}>
            <Text style={styles.link}>{tx("checklists.close")}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", minWidth: 44, minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs },
  chipIcon: { fontSize: fontSize.lg, fontWeight: "700" },
  chipText: { fontSize: fontSize.sm, fontWeight: "700", marginLeft: 2 },
  overlay: { flex: 1, backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.surface, padding: spacing.lg, borderTopLeftRadius: borderRadius.xl, borderTopRightRadius: borderRadius.xl, maxHeight: "75%" },
  title: { fontSize: fontSize.xl, fontWeight: "700", color: colors.text, marginBottom: spacing.sm },
  subtitle: { fontSize: fontSize.md, fontWeight: "700", color: colors.text, marginTop: spacing.md },
  line: { fontSize: fontSize.md, color: colors.text, marginTop: spacing.xs },
  warn: { color: colors.warning },
  list: { marginTop: spacing.sm },
  attention: { paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  attentionText: { fontSize: fontSize.md, color: colors.text },
  dismiss: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  link: { color: colors.primary, fontSize: fontSize.md, fontWeight: "600" },
  actions: { flexDirection: "row", justifyContent: "space-between", marginTop: spacing.md },
  button: { minHeight: 44, paddingHorizontal: spacing.lg, justifyContent: "center", borderRadius: borderRadius.md },
  primary: { backgroundColor: colors.primary },
  primaryText: { color: colors.textInverse, fontWeight: "700", fontSize: fontSize.md },
});
