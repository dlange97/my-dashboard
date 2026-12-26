// Checklist trash (K6, UX 3.2): online only, scoped to the active instance (C37). Restored records come back
// through the change feed (sync after restore).
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { checklistsApi } from "../../api/api";
import { useChecklists } from "../../checklists/ChecklistsContext";
import { useChecklistText } from "../../checklists/i18n";
import { useSnackbar } from "../../components/ui/Snackbar";
import { ActionButton, Banner, listStyles } from "../../checklists/ui/parts";
import { borderRadius, colors, fontSize, spacing } from "../../theme";

type Tab = "templates" | "runs";
interface TrashEntry {
  id: string;
  title: string;
  deletedAt: string | null;
}

const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function toEntries(data: unknown, tab: Tab): TrashEntry[] {
  const list = Array.isArray(data) ? data : Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown[] }).items : [];
  return list
    .filter((v): v is Record<string, unknown> => v !== null && typeof v === "object" && typeof (v as { id?: unknown }).id === "string")
    .map((v) => ({
      id: v.id as string,
      title: String((tab === "runs" ? v.title || v.templateTitle : v.title) ?? ""),
      deletedAt: typeof v.deletedAt === "string" ? v.deletedAt : null,
    }));
}

export default function ChecklistTrashScreen() {
  const { tx } = useChecklistText();
  const snackbar = useSnackbar();
  const { scope, online, syncNow, canManage } = useChecklists();
  const [tab, setTab] = useState<Tab>("templates");
  const [data, setData] = useState<Record<Tab, TrashEntry[]>>({ templates: [], runs: [] });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!scope || online === false) return;
    setLoading(true);
    setFailed(false);
    try {
      const [templates, runs] = await Promise.all([checklistsApi.templateTrash(scope), checklistsApi.runTrash(scope)]);
      setData({ templates: toEntries(templates, "templates"), runs: toEntries(runs, "runs") });
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [scope, online]);

  useEffect(() => {
    load();
  }, [load]);

  const restore = async (entry: TrashEntry) => {
    if (!scope) return;
    const name = entry.title || tx("checklists.unknown");
    try {
      if (tab === "templates") await checklistsApi.restoreTemplate(scope, entry.id);
      else await checklistsApi.restoreRun(scope, entry.id);
      setData((current) => ({ ...current, [tab]: current[tab].filter((e) => e.id !== entry.id) }));
      snackbar.show({ message: tx("checklists.trash.restored", { name }) });
      syncNow().catch(() => {});
    } catch {
      snackbar.show({ message: tx("checklists.trash.restoreError", { name }), variant: "error" });
    }
  };

  if (online === false) {
    return (
      <View style={[listStyles.screen, listStyles.content]}>
        <Banner text={tx("checklists.trash.offline")} tone="warning" />
      </View>
    );
  }

  const daysLeft = (deletedAt: string | null) => {
    const at = deletedAt ? Date.parse(deletedAt) : NaN;
    return Number.isFinite(at) ? Math.max(0, RETENTION_DAYS - Math.floor((Date.now() - at) / DAY_MS)) : RETENTION_DAYS;
  };

  return (
    <View style={listStyles.screen} testID="trash-screen">
      <View style={[listStyles.content, { paddingBottom: 0 }]}>
        <Text style={listStyles.muted}>{tx("checklists.trash.body")}</Text>
        <View style={styles.tabs} accessibilityRole="tablist">
          {(["templates", "runs"] as Tab[]).map((key) => (
            <Pressable
              key={key}
              onPress={() => setTab(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === key }}
              style={[styles.tab, tab === key && styles.tabActive]}
            >
              <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{tx(`checklists.trash.tab.${key}`, { n: data[key].length })}</Text>
            </Pressable>
          ))}
        </View>
        {failed && (
          <View>
            <Banner text={tx("checklists.share.error.unavailable")} tone="warning" />
            <ActionButton label={tx("checklists.retry")} onPress={load} />
          </View>
        )}
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: spacing.lg }} />
      ) : (
        <FlatList
          data={data[tab]}
          keyExtractor={(e) => e.id}
          contentContainerStyle={listStyles.content}
          ListEmptyComponent={<Text style={listStyles.muted}>{tx("checklists.trash.empty")}</Text>}
          renderItem={({ item }) => (
            <View style={[listStyles.row, styles.entry]}>
              <View style={{ flex: 1 }}>
                <Text style={listStyles.rowTitle}>{item.title || tx("checklists.unknown")}</Text>
                <Text style={listStyles.rowMeta}>{tx("checklists.trash.deletedAt", { date: String(item.deletedAt ?? "").slice(0, 10), days: daysLeft(item.deletedAt) })}</Text>
              </View>
              {canManage && (
                <ActionButton
                  label={tx("checklists.trash.restore")}
                  accessibilityLabel={tx("checklists.trash.restoreName", { name: item.title || tx("checklists.unknown") })}
                  onPress={() => restore(item)}
                />
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: "row", marginTop: spacing.md, backgroundColor: colors.borderLight, borderRadius: borderRadius.md, padding: 2 },
  tab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: borderRadius.md },
  tabActive: { backgroundColor: colors.surface },
  tabText: { fontSize: fontSize.md, color: colors.textSecondary },
  tabTextActive: { color: colors.text, fontWeight: "700" },
  entry: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
});
