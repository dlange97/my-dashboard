// Checklist template (UX 3.2): items by section, runs, actions. Mutating actions are hidden without
// checklists.manage (not disabled); share and trash belong to the owner and need a connection.
import React, { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { EnqueueInput } from "@mydashboard/sync-core";
import { UNDO_MS, useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { useChecklistText } from "../../checklists/i18n";
import { groupedItems, ops, runsOf } from "../../checklists/model";
import { attentionText, statusLabel } from "../../checklists/attentionText";
import { checklistsApi } from "../../api/api";
import { useSnackbar } from "../../components/ui/Snackbar";
import ConfirmModal from "../../components/ui/ConfirmModal";
import { ActionButton, Banner, Card, SectionHeader, listStyles } from "../../checklists/ui/parts";
import ShareChecklistModal from "../../checklists/ui/ShareChecklistModal";
import type { MoreStackParamList } from "../../navigation/types";

type Nav = NativeStackNavigationProp<MoreStackParamList>;

export default function ChecklistTemplateScreen() {
  useChecklistsPolling();
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<RouteProp<MoreStackParamList, "ChecklistTemplate">>();
  const { tx, tp } = useChecklistText();
  const snackbar = useSnackbar();
  const checklists = useChecklists();
  const { state, ready, canManage, scope, enqueue, takeBack, isQueued, syncNow, online } = checklists;
  const [sharing, setSharing] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);

  const template = state.template.get(params.templateId);
  if (!ready) return <Text style={[listStyles.muted, listStyles.content]}>{tx("checklists.loading.download")}</Text>;
  if (!template) {
    return (
      <View style={[listStyles.screen, listStyles.content]}>
        <Banner text={tx("checklists.notFound.template")} tone="warning" />
      </View>
    );
  }

  const isOwner = template.ownerUserId === scope?.userId;
  const trashed = Boolean(template.deletedAt);
  const editable = canManage && !trashed;
  const { groups, loose } = groupedItems(state, template.id);
  const itemCount = groups.reduce((n, g) => n + g.items.length, 0) + loose.length;
  const runs = runsOf(state, template.id);
  const active = runs.filter((r) => r.status === "in_progress");
  const history = runs.filter((r) => r.status !== "in_progress").slice(0, 10);
  const waiting = state.pendingRoot.get(template.id) ?? 0;
  const attention = checklists.attention.filter((a) => a.rootId === template.id);

  const run = async (input: EnqueueInput, options?: { delayMs?: number }) => {
    try {
      const op = await enqueue(input, options);
      if (!op) snackbar.show({ message: tx("checklists.errors.notSaved"), variant: "error" });
      return op;
    } catch (error) {
      snackbar.show({ message: checklists.isQueueLimit(error) ? tx("sync.queueLimit") : tx("checklists.errors.generic"), variant: "error" });
      return null;
    }
  };

  const start = async () => {
    const { id, input } = ops.startRun(state, template, `${template.title} · ${new Date().toLocaleDateString()}`);
    if (await run(input)) navigation.navigate("ChecklistRun", { runId: id });
  };

  const trash = async () => {
    setConfirmTrash(false);
    const op = await run(ops.trashTemplate(template), { delayMs: UNDO_MS });
    if (!op || !scope) return;
    navigation.navigate("Checklists");
    const name = template.title;
    snackbar.show({
      message: tx("checklists.trash.moved", { name }),
      duration: UNDO_MS,
      action: {
        label: tx("checklists.undo"),
        onPress: async () => {
          if (await takeBack(op)) return;
          // F7b3-06 / H4-02: restore only once the server confirmed the delete (the op left the queue)
          try {
            await syncNow();
            if (isQueued(op)) {
              snackbar.show({ message: tx("checklists.trash.undoPending") });
              return;
            }
            await checklistsApi.restoreTemplate(scope, template.id);
            syncNow().catch(() => {});
            snackbar.show({ message: tx("checklists.trash.restored", { name }) });
          } catch {
            snackbar.show({ message: tx("checklists.trash.restoreError", { name }), variant: "error" });
          }
        },
      },
    });
  };

  const needsOnline = online === false;

  return (
    <ScrollView style={listStyles.screen} contentContainerStyle={listStyles.content} testID="template-screen">
      <Text style={{ fontSize: 24, fontWeight: "700" }} accessibilityRole="header">
        {template.title}
      </Text>
      {template.description ? <Text style={listStyles.muted}>{template.description}</Text> : null}
      <Text style={listStyles.rowMeta}>
        {`${tp("checklists.itemCount", itemCount)} · ${isOwner ? tx("checklists.template.ownerYou") : tx("checklists.template.sharedByShort")}`}
        {waiting > 0 ? ` · ${tx("sync.status.savedLocally", { pending: tp("sync.status.pending", waiting) })}` : ""}
      </Text>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {editable && <ActionButton label={tx("checklists.template.start")} variant="primary" onPress={start} testID="template-start" />}
        {editable && <ActionButton label={tx("checklists.edit")} onPress={() => navigation.navigate("ChecklistEdit", { templateId: template.id })} testID="template-edit" />}
        {isOwner && editable && (
          <ActionButton label={tx("checklists.template.share")} onPress={() => setSharing(true)} disabled={needsOnline} disabledHint={tx("checklists.share.needsOnline")} testID="template-share" />
        )}
        {isOwner && editable && (
          <ActionButton
            label={tx("checklists.trash.confirm.submit")}
            variant="ghost"
            onPress={() => ((template.shareCount ?? 0) > 0 || active.length > 0 ? setConfirmTrash(true) : trash())}
            testID="template-trash"
          />
        )}
      </View>

      {trashed && <Banner text={tx("checklists.template.inTrash")} tone="warning" />}
      {!canManage && <Banner text={tx("checklists.template.readOnly")} />}
      {attention.map((entry) => (
        <Pressable key={entry.id} onPress={() => checklists.dismissAttention(entry.id)} accessibilityRole="button" accessibilityHint={tx("sync.panel.dismiss")}>
          <Banner text={attentionText(entry, tx)} tone="warning" />
        </Pressable>
      ))}

      {active.length > 0 && <SectionHeader title={tx("checklists.inProgress.title")} />}
      {active.map((r) => (
        <Pressable key={r.id} style={listStyles.row} accessibilityRole="button" onPress={() => navigation.navigate("ChecklistRun", { runId: r.id })}>
          <Text style={listStyles.rowTitle}>{tx("checklists.template.activeBannerShort", { title: r.title })}</Text>
        </Pressable>
      ))}

      {groups.map(({ section, items }) => (
        <Card key={section.id}>
          <Text style={listStyles.rowTitle} accessibilityRole="header">
            {section.title}
          </Text>
          {items.map((item) => (
            <Text key={item.id} style={[listStyles.muted, { marginTop: 6 }]}>
              {`• ${item.text}${item.required === false ? ` ${tx("checklists.item.optional")}` : ""}`}
            </Text>
          ))}
        </Card>
      ))}
      {loose.length > 0 && (
        <Card>
          {groups.length > 0 && (
            <Text style={listStyles.rowTitle} accessibilityRole="header">
              {tx("checklists.section.untitled")}
            </Text>
          )}
          {loose.map((item) => (
            <Text key={item.id} style={[listStyles.muted, { marginTop: 6 }]}>
              {`• ${item.text}${item.required === false ? ` ${tx("checklists.item.optional")}` : ""}`}
            </Text>
          ))}
        </Card>
      )}

      {history.length > 0 && <SectionHeader title={tx("checklists.run.history")} />}
      {history.map((r) => (
        <Pressable key={r.id} style={listStyles.row} accessibilityRole="button" onPress={() => navigation.navigate("ChecklistRun", { runId: r.id })}>
          <Text style={listStyles.rowTitle}>{r.title}</Text>
          <Text style={listStyles.rowMeta}>{`${String(r.startedAt ?? "").slice(0, 10)} · ${statusLabel(tx, r.status)}`}</Text>
        </Pressable>
      ))}

      {sharing && <ShareChecklistModal template={template} onClose={() => setSharing(false)} />}
      <ConfirmModal
        visible={confirmTrash}
        title={tx("checklists.trash.confirm.title", { name: template.title })}
        message={tx("checklists.trash.confirm.bodyShort")}
        confirmLabel={tx("checklists.trash.confirm.submit")}
        cancelLabel={tx("checklists.cancel")}
        danger
        onConfirm={trash}
        onCancel={() => setConfirmTrash(false)}
      />
    </ScrollView>
  );
}
