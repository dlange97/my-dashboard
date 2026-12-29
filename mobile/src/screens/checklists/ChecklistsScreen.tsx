// Checklists index (UX 3.2): runs in progress first, then the templates. Works offline from the local copy.
import React, { useMemo } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { useChecklistText } from "../../checklists/i18n";
import { itemsOf, lastRunOf, nameOf, progress, runItemsOf, runsInProgress, templates } from "../../checklists/model";
import { statusLabel } from "../../checklists/attentionText";
import { ActionButton, Banner, SectionHeader, listStyles } from "../../checklists/ui/parts";
import type { MoreStackParamList } from "../../navigation/types";

type Nav = NativeStackNavigationProp<MoreStackParamList>;

export default function ChecklistsScreen() {
  useChecklistsPolling();
  const navigation = useNavigation<Nav>();
  const { tx, tp } = useChecklistText();
  const { state, ready, canManage, scope, moduleLost, online } = useChecklists();
  const me = scope?.userId ?? null;

  const running = useMemo(() => runsInProgress(state), [state]);
  const list = useMemo(() => templates(state), [state]);

  if (moduleLost) {
    return (
      <View style={[listStyles.screen, listStyles.content]}>
        <Banner text={tx("checklists.moduleLost")} tone="warning" />
      </View>
    );
  }

  return (
    <ScrollView style={listStyles.screen} contentContainerStyle={listStyles.content} testID="checklists-screen">
      <Text style={listStyles.muted}>{tx("checklists.subtitle")}</Text>
      {canManage && (
        <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
          <ActionButton label={tx("checklists.new")} variant="primary" onPress={() => navigation.navigate("ChecklistEdit")} testID="checklists-new" />
          <ActionButton
            label={tx("checklists.trash.link")}
            onPress={() => navigation.navigate("ChecklistTrash")}
            disabled={online === false}
            disabledHint={tx("checklists.share.needsOnline")}
            testID="checklists-trash"
          />
        </View>
      )}

      {!ready && (
        <View style={{ paddingVertical: 24 }} accessibilityLiveRegion="polite">
          <ActivityIndicator />
          <Text style={[listStyles.muted, { textAlign: "center", marginTop: 8 }]}>{tx("checklists.loading.download")}</Text>
        </View>
      )}

      {running.length > 0 && (
        <>
          <SectionHeader title={tx("checklists.inProgress.title")} />
          {running.map((run) => {
            const p = progress(runItemsOf(state, run.id));
            const title = run.title || run.templateTitle || tx("checklists.run.untitled");
            const progressText = tx("checklists.run.progressShort", { done: p.done, total: p.total });
            return (
              <Pressable
                key={run.id}
                style={listStyles.row}
                accessibilityRole="button"
                accessibilityLabel={tx("checklists.dashboard.open", { name: title, progress: progressText })}
                onPress={() => navigation.navigate("ChecklistRun", { runId: run.id })}
              >
                <Text style={listStyles.rowTitle} numberOfLines={2}>
                  {title}
                </Text>
                <Text style={listStyles.rowMeta}>
                  {progressText}
                  {state.pendingRoot.get(run.templateId) ? ` · ${tx("sync.item.pending")}` : ""}
                </Text>
              </Pressable>
            );
          })}
        </>
      )}

      {ready && (
        <>
          <SectionHeader title={tx("checklists.templates.title")} />
          {list.length === 0 && (
            <View accessibilityRole="text">
              <Text style={listStyles.rowTitle}>{tx("checklists.empty.title")}</Text>
              <Text style={listStyles.muted}>{canManage ? tx("checklists.empty.body") : tx("checklists.empty.readOnly")}</Text>
            </View>
          )}
          {list.map((template) => {
            const count = itemsOf(state, template.id).length;
            const last = lastRunOf(state, template.id);
            const owner = template.ownerUserId === me ? tx("checklists.template.ownerYou") : tx("checklists.sharedBy", { name: nameOf(template.ownerUserId, template.participants, tx("checklists.unknownUser")) });
            const lastText = last ? tx("checklists.lastRun", { date: String(last.startedAt ?? "").slice(0, 10), status: statusLabel(tx, last.status) }) : tx("checklists.neverRun");
            return (
              <Pressable
                key={template.id}
                style={listStyles.row}
                accessibilityRole="button"
                onPress={() => navigation.navigate("ChecklistTemplate", { templateId: template.id })}
              >
                <Text style={listStyles.rowTitle} numberOfLines={2}>
                  {template.title}
                </Text>
                <Text style={listStyles.rowMeta}>{`${tp("checklists.itemCount", count)} · ${owner}`}</Text>
                <Text style={listStyles.rowMeta}>
                  {lastText}
                  {state.pending.get(template.id) ? ` · ${tx("sync.item.pending")}` : ""}
                </Text>
              </Pressable>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}
