// Checklist run (UX 1.5 / 3.2): tick, skip, conflicts, finish (with the "required left" dialog), abandon, "Undo".
// Works offline: every change is queued locally and sent by sync-core. Ticking needs only checklists.view.
import React, { useCallback, useMemo, useState } from "react";
import { Modal, Pressable, SectionList, StyleSheet, Text, TextInput, View, type AccessibilityActionEvent } from "react-native";
import { useRoute, type RouteProp } from "@react-navigation/native";
import type { EnqueueInput, QueuedOperation } from "@mydashboard/sync-core";
import { UNDO_MS, useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { useChecklistText } from "../../checklists/i18n";
import { groupedRunItems, LIMITS, nameOf, ops, progress, rankBetween, runItemsOf, type ItemState, type Run, type RunItem } from "../../checklists/model";
import { attentionText, statusLabel } from "../../checklists/attentionText";
import { useSnackbar } from "../../components/ui/Snackbar";
import ConfirmModal from "../../components/ui/ConfirmModal";
import { ActionButton, Banner, listStyles } from "../../checklists/ui/parts";
import type { MoreStackParamList } from "../../navigation/types";
import { borderRadius, colors, fontSize, spacing } from "../../theme";

const MISSING_SHOWN = 5;

function RunItemRow({
  item,
  pending,
  editable,
  skippedBy,
  onToggle,
  onSkip,
  tx,
}: {
  item: RunItem;
  pending: boolean;
  editable: boolean;
  skippedBy: string | null;
  onToggle: (item: RunItem) => void;
  onSkip: (item: RunItem) => void;
  tx: ReturnType<typeof useChecklistText>["tx"];
}) {
  const checked = item.state === "checked";
  const skipped = item.state === "skipped";
  const meta = [
    item.required === false ? tx("checklists.item.optional") : null,
    item.adHoc ? tx("checklists.run.adHoc") : null,
    skipped && skippedBy ? tx("checklists.run.skippedByShort", { name: skippedBy }) : null,
    pending ? tx("sync.item.pending") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const onAction = (event: AccessibilityActionEvent) => {
    if (!editable) return;
    if (event.nativeEvent.actionName === "activate") onToggle(item);
    if (event.nativeEvent.actionName === "skip") onSkip(item);
  };
  return (
    <View style={styles.row}>
      <Pressable
        style={styles.rowMain}
        onPress={editable ? () => onToggle(item) : undefined}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: skipped ? "mixed" : checked, disabled: !editable }}
        accessibilityLabel={item.text}
        accessibilityHint={skipped ? tx("checklists.state.skipped") : undefined}
        accessibilityActions={editable ? [{ name: "activate" }, { name: "skip", label: tx("checklists.run.skipLabel", { name: item.text }) }] : []}
        onAccessibilityAction={onAction}
        testID={`run-item-${item.id}`}
      >
        <View style={[styles.box, checked && styles.boxChecked, skipped && styles.boxSkipped]} importantForAccessibility="no-hide-descendants">
          <Text style={styles.boxMark}>{checked ? "✓" : skipped ? "–" : ""}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.itemText, (checked || skipped) && styles.itemDone]}>{item.text}</Text>
          {item.note ? <Text style={listStyles.rowMeta}>{item.note}</Text> : null}
          {meta ? <Text style={listStyles.rowMeta}>{meta}</Text> : null}
        </View>
      </Pressable>
      {editable && (
        <Pressable
          style={[styles.skip, skipped && styles.skipSelected]}
          onPress={() => onSkip(item)}
          accessibilityRole="button"
          accessibilityState={{ selected: skipped }}
          accessibilityLabel={tx("checklists.run.skipLabel", { name: item.text })}
          testID={`run-skip-${item.id}`}
        >
          <Text style={[styles.skipText, skipped && styles.skipTextSelected]}>{tx("checklists.run.skip")}</Text>
        </Pressable>
      )}
    </View>
  );
}

export default function ChecklistRunScreen() {
  useChecklistsPolling();
  const { params } = useRoute<RouteProp<MoreStackParamList, "ChecklistRun">>();
  const { tx, tp } = useChecklistText();
  const snackbar = useSnackbar();
  const checklists = useChecklists();
  const { state, ready, canManage, scope, enqueue, takeBack } = checklists;
  const [missingOpen, setMissingOpen] = useState(false);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [adHoc, setAdHoc] = useState("");

  const run = state.run.get(params.runId);
  const items = useMemo(() => (run ? runItemsOf(state, run.id) : []), [state, run]);
  const groups = useMemo(() => groupedRunItems(items), [items]);
  const p = useMemo(() => progress(items), [items]);

  const record = useCallback(
    async (input: EnqueueInput, options?: { delayMs?: number }): Promise<QueuedOperation | null> => {
      try {
        const op = await enqueue(input, options);
        if (!op) snackbar.show({ message: tx("checklists.errors.notSaved"), variant: "error" });
        return op;
      } catch (error) {
        snackbar.show({ message: checklists.isQueueLimit(error) ? tx("sync.queueLimit") : tx("checklists.errors.generic"), variant: "error" });
        return null;
      }
    },
    [enqueue, snackbar, tx, checklists],
  );

  if (!ready) return <Text style={[listStyles.muted, listStyles.content]}>{tx("checklists.loading.download")}</Text>;
  if (!run || run.deletedAt) {
    return (
      <View style={[listStyles.screen, listStyles.content]}>
        <Banner text={tx("checklists.notFound.run")} tone="warning" />
      </View>
    );
  }

  const inProgress = run.status === "in_progress";
  const template = state.template.get(run.templateId);
  const ids = new Set([run.id, ...items.map((i) => i.id)]);
  const attention = checklists.attention.filter((a) => ids.has(a.entityId));
  const title = run.title || run.templateTitle || tx("checklists.run.untitled");
  const unknown = tx("checklists.unknownUser");

  const setItem = (item: RunItem, next: ItemState) => record(ops.setItemState(run, item, next));
  const toggle = (item: RunItem) => setItem(item, item.state === "checked" ? "unchecked" : "checked");
  const skip = (item: RunItem) => setItem(item, item.state === "skipped" ? "unchecked" : "skipped");

  /** "Finish" / "Abandon" wait UNDO_MS in the queue; "Undo" takes them back, or reopens once they were sent. */
  const endRun = async (input: EnqueueInput, message: string) => {
    setMissingOpen(false);
    setConfirmAbandon(false);
    const op = await record(input, { delayMs: UNDO_MS });
    if (!op) return;
    snackbar.show({
      message,
      duration: UNDO_MS,
      action: {
        label: tx("checklists.undo"),
        onPress: async () => {
          if (await takeBack(op)) return;
          if (!canManage) {
            snackbar.show({ message: tx("checklists.run.reopenNeedsManage") });
            return;
          }
          const current = checklists.state.run.get(run.id) ?? run;
          await record(ops.reopenRun({ ...current, status: input.type === "run.complete" ? "completed" : "abandoned" } as Run));
        },
      },
    });
  };

  const finish = () => {
    if (p.missing.length > 0 && !missingOpen) {
      setMissingOpen(true);
      return;
    }
    endRun(ops.completeRun(run), tx("checklists.run.finished"));
  };

  const addAdHoc = async () => {
    const text = adHoc.trim();
    if (!text) return;
    const last = items[items.length - 1]?.position ?? null;
    const { input } = ops.addAdHocItem(run, { text: text.slice(0, LIMITS.itemText), position: rankBetween(last, null) });
    if (await record(input)) setAdHoc("");
  };

  const header = (
    <View>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {template && template.title !== title ? <Text style={listStyles.rowMeta}>{tx("checklists.run.fromTemplate", { name: template.title })}</Text> : null}
      {!inProgress && <Banner text={`${tx("checklists.run.readOnly")} (${statusLabel(tx, run.status)})`} />}
      {template?.deletedAt ? <Banner text={tx("checklists.run.templateInTrash")} /> : null}
      {template && typeof run.templateVersionAtStart === "number" && typeof template.version === "number" && template.version > run.templateVersionAtStart ? (
        <Banner text={tx("checklists.run.templateChanged")} />
      ) : null}
      {attention.map((entry) => (
        <Pressable key={entry.id} onPress={() => checklists.dismissAttention(entry.id)} accessibilityRole="button" accessibilityHint={tx("sync.panel.dismiss")}>
          <Banner text={attentionText(entry, tx)} tone="warning" />
        </Pressable>
      ))}
    </View>
  );

  const footerList = inProgress && canManage ? (
    <View style={styles.adHoc}>
      <TextInput
        value={adHoc}
        onChangeText={setAdHoc}
        placeholder={tx("checklists.run.adHoc.add")}
        accessibilityLabel={tx("checklists.run.adHoc.add")}
        style={[listStyles.input, { flex: 1 }]}
        maxLength={LIMITS.itemText}
        onSubmitEditing={addAdHoc}
        returnKeyType="done"
      />
      <ActionButton label="+" accessibilityLabel={tx("checklists.run.adHoc.add")} onPress={addAdHoc} />
    </View>
  ) : null;

  return (
    <View style={listStyles.screen} testID="run-screen">
      <SectionList
        sections={groups.map((g) => ({ key: g.id ?? "none", title: g.title, data: g.items }))}
        keyExtractor={(item) => item.id}
        initialNumToRender={20}
        windowSize={7}
        contentContainerStyle={listStyles.content}
        ListHeaderComponent={header}
        ListFooterComponent={footerList ?? undefined}
        renderSectionHeader={({ section }) =>
          section.title ? (
            <Text style={styles.section} accessibilityRole="header">
              {section.title}
            </Text>
          ) : null
        }
        renderItem={({ item }) => (
          <RunItemRow
            item={item}
            pending={Boolean(state.pending.get(item.id))}
            editable={inProgress}
            skippedBy={item.state === "skipped" ? (item.stateChangedByUserId === scope?.userId ? tx("checklists.run.you") : nameOf(item.stateChangedByUserId, run.participants, unknown)) : null}
            onToggle={toggle}
            onSkip={skip}
            tx={tx}
          />
        )}
      />

      <View style={styles.footer}>
        <Text style={styles.progress} accessibilityLiveRegion="polite">
          {tx("checklists.run.progress", { done: p.done, total: p.total, reqDone: p.reqDone, reqTotal: p.reqTotal })}
        </Text>
        {inProgress ? (
          <View style={styles.footerActions}>
            <ActionButton label={tx("checklists.run.abandon")} variant="ghost" onPress={() => setConfirmAbandon(true)} testID="run-abandon" />
            <ActionButton label={tx("checklists.run.finish")} variant="primary" onPress={finish} testID="run-finish" />
          </View>
        ) : (
          canManage && <ActionButton label={tx("checklists.run.reopen")} onPress={() => record(ops.reopenRun(run))} testID="run-reopen" />
        )}
      </View>

      {missingOpen && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setMissingOpen(false)}>
          <View style={styles.overlay}>
            <View style={styles.card} accessibilityViewIsModal>
              <Text style={styles.cardTitle} accessibilityRole="header">
                {tp("checklists.run.finish.missing.title", p.missing.length)}
              </Text>
              {p.missing.slice(0, MISSING_SHOWN).map((item) => (
                <Text key={item.id} style={listStyles.muted}>
                  {`• ${item.text}`}
                </Text>
              ))}
              {p.missing.length > MISSING_SHOWN && <Text style={listStyles.muted}>{tx("checklists.run.finish.missing.more", { n: p.missing.length - MISSING_SHOWN })}</Text>}
              <View style={styles.cardActions}>
                <ActionButton label={tx("checklists.run.finish.back")} onPress={() => setMissingOpen(false)} testID="missing-back" />
                <ActionButton label={tx("checklists.run.finish.anyway")} variant="primary" onPress={() => endRun(ops.completeRun(run), tx("checklists.run.finished"))} testID="missing-finish" />
              </View>
            </View>
          </View>
        </Modal>
      )}
      <ConfirmModal
        visible={confirmAbandon}
        title={tx("checklists.run.abandon.confirm", { name: title })}
        message={tx("checklists.run.abandon.body")}
        confirmLabel={tx("checklists.run.abandon")}
        cancelLabel={tx("checklists.cancel")}
        danger
        onConfirm={() => endRun(ops.abandonRun(run), tx("checklists.run.abandoned"))}
        onCancel={() => setConfirmAbandon(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xxl, fontWeight: "700", color: colors.text, marginBottom: spacing.xs },
  section: { fontSize: fontSize.md, fontWeight: "700", color: colors.textSecondary, marginTop: spacing.lg, marginBottom: spacing.xs, textTransform: "uppercase" },
  row: { flexDirection: "row", alignItems: "center", backgroundColor: colors.surface, borderRadius: borderRadius.md, marginBottom: spacing.xs },
  rowMain: { flex: 1, flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  box: { width: 28, height: 28, borderRadius: 6, borderWidth: 2, borderColor: colors.secondary, alignItems: "center", justifyContent: "center", marginRight: spacing.md },
  boxChecked: { backgroundColor: colors.success, borderColor: colors.success },
  boxSkipped: { backgroundColor: colors.borderLight, borderColor: colors.textMuted },
  boxMark: { color: colors.textInverse, fontWeight: "800", fontSize: fontSize.md },
  itemText: { fontSize: fontSize.md, color: colors.text },
  itemDone: { color: colors.textSecondary },
  skip: { minWidth: 44, minHeight: 44, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center", marginRight: spacing.xs, borderRadius: borderRadius.md },
  skipSelected: { backgroundColor: colors.borderLight },
  skipText: { fontSize: fontSize.sm, color: colors.primary, fontWeight: "600" },
  skipTextSelected: { color: colors.text },
  adHoc: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md, alignItems: "center" },
  footer: { borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface, padding: spacing.md },
  progress: { fontSize: fontSize.sm, color: colors.text, marginBottom: spacing.sm },
  footerActions: { flexDirection: "row", justifyContent: "space-between" },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "center", padding: spacing.lg },
  card: { backgroundColor: colors.surface, borderRadius: borderRadius.lg, padding: spacing.lg },
  cardTitle: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text, marginBottom: spacing.sm },
  cardActions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm, marginTop: spacing.md, flexWrap: "wrap" },
});
