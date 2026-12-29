// K16: "Checklists in progress" tile on the dashboard. Only with at least one run in progress; at most 3 runs.
// Reads the local copy, so it works offline. Plain text only (C30).
import React, { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useOptionalChecklists } from "../ChecklistsContext";
import { useChecklistText } from "../i18n";
import { progress, runItemsOf, runsInProgress } from "../model";
import { borderRadius, colors, fontSize, shadows, spacing } from "../../theme";

const MAX_RUNS = 3;

export default function InProgressTile() {
  const checklists = useOptionalChecklists();
  const navigation = useNavigation<{ navigate: (route: string, params?: unknown) => void }>();
  const { tx } = useChecklistText();
  const state = checklists?.state;
  const running = useMemo(() => (state ? runsInProgress(state) : []), [state]);
  if (!checklists?.enabled || checklists.moduleLost || !state || running.length === 0) return null;

  return (
    <View style={styles.tile} testID="checklists-tile">
      <Pressable onPress={() => navigation.navigate("MoreTab", { screen: "Checklists" })} accessibilityRole="button" style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          {tx("checklists.dashboard.title")}
        </Text>
      </Pressable>
      {running.slice(0, MAX_RUNS).map((run) => {
        const p = progress(runItemsOf(state, run.id));
        const name = run.title || run.templateTitle || tx("checklists.run.untitled");
        const progressText = tx("checklists.run.progressShort", { done: p.done, total: p.total });
        return (
          <Pressable
            key={run.id}
            style={styles.run}
            accessibilityRole="button"
            accessibilityLabel={tx("checklists.dashboard.open", { name, progress: progressText })}
            onPress={() => navigation.navigate("MoreTab", { screen: "ChecklistRun", params: { runId: run.id }, initial: false })}
          >
            <Text style={styles.runName} numberOfLines={1}>
              {name}
            </Text>
            <Text style={styles.runMeta}>{progressText}</Text>
            <View style={styles.bar} importantForAccessibility="no-hide-descendants">
              <View style={[styles.fill, { width: `${p.total ? Math.round((p.done / p.total) * 100) : 0}%` }]} />
            </View>
          </Pressable>
        );
      })}
      {running.length > MAX_RUNS && (
        <Pressable onPress={() => navigation.navigate("MoreTab", { screen: "Checklists" })} accessibilityRole="button" style={styles.more}>
          <Text style={styles.moreText}>{tx("checklists.dashboard.more", { n: running.length - MAX_RUNS })}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { backgroundColor: colors.surface, borderRadius: borderRadius.lg, padding: spacing.lg, marginBottom: spacing.lg, ...shadows.sm },
  header: { minHeight: 44, justifyContent: "center" },
  title: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text },
  run: { minHeight: 56, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, justifyContent: "center" },
  runName: { fontSize: fontSize.md, fontWeight: "600", color: colors.text },
  runMeta: { fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 2 },
  bar: { height: 6, backgroundColor: colors.borderLight, borderRadius: 3, marginTop: spacing.xs, overflow: "hidden" },
  fill: { height: 6, backgroundColor: colors.success },
  more: { minHeight: 44, justifyContent: "center" },
  moreText: { fontSize: fontSize.md, color: colors.primary, fontWeight: "600" },
});
