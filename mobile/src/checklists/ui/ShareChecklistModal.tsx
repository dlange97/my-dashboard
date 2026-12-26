// UX 1.8 / 3.2: share a template (owner, online only). Candidates come from /auth/users/options of the ACTIVE
// instance (scoped request, C37); names are plain text. The template record arrives through the change feed.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import api, { ApiError, checklistsApi } from "../../api/api";
import type { ShareableUser } from "../../types";
import { useChecklists } from "../ChecklistsContext";
import { useChecklistText } from "../i18n";
import { participantName, type Template } from "../model";
import { ActionButton, listStyles } from "./parts";
import { borderRadius, colors, fontSize, spacing } from "../../theme";

const SHARE_LIMIT = 50;

const fullName = (u: ShareableUser) => `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email;

export default function ShareChecklistModal({ template, onClose }: { template: Template; onClose: () => void }) {
  const { tx } = useChecklistText();
  const { scope, syncNow, online } = useChecklists();
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<ShareableUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState<string[]>(() => template.sharedWithUserIds ?? (template.participants ?? []).filter((p) => p.userId !== template.ownerUserId).map((p) => p.userId));

  useEffect(() => {
    if (!scope) return undefined;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api.getShareableUsersIn(scope, { search, perPage: 25 })
        .then((page) => {
          if (cancelled) return;
          const list = Array.isArray(page) ? page : (page?.items ?? []);
          setUsers(list.filter((u) => u && typeof u.id === "string" && u.id !== scope.userId));
        })
        .catch(() => !cancelled && setUsers([]))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [scope, search]);

  const errorText = (error: unknown) => {
    const e = error as ApiError;
    if (e?.status === 429) return tx("checklists.share.error.rateLimited");
    if (e?.status === 404 || e?.status === 422) return tx("checklists.share.error.target");
    return tx("checklists.share.error.unavailable");
  };

  const nameOfId = (userId: string) => {
    const known = users.find((u) => u.id === userId);
    if (known) return fullName(known);
    return participantName((template.participants ?? []).find((p) => p.userId === userId), { unknown: tx("checklists.unknownUser") });
  };

  const share = async (user: ShareableUser) => {
    if (!scope || busy) return;
    setBusy(true);
    try {
      await checklistsApi.share(scope, template.id, user.id);
      setShared((list) => [...new Set([...list, user.id])]);
      setMessage({ text: tx("checklists.share.done", { name: fullName(user) }), error: false });
      syncNow().catch(() => {});
    } catch (error) {
      setMessage({ text: errorText(error), error: true });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (userId: string) => {
    if (!scope || busy) return;
    setBusy(true);
    const name = nameOfId(userId);
    try {
      await checklistsApi.unshare(scope, template.id, userId);
      setShared((list) => list.filter((id) => id !== userId));
      setMessage({ text: tx("checklists.share.revoked", { name }), error: false });
      syncNow().catch(() => {});
    } catch (error) {
      setMessage({ text: errorText(error), error: true });
    } finally {
      setBusy(false);
    }
  };

  const candidates = users.filter((u) => !shared.includes(u.id));
  const full = shared.length >= SHARE_LIMIT;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={styles.screen} accessibilityViewIsModal>
        <Text style={styles.title} accessibilityRole="header">
          {tx("checklists.share.title", { name: template.title })}
        </Text>
        <Text style={listStyles.muted}>{tx("checklists.share.body")}</Text>
        {online === false && <Text style={[listStyles.error, { marginTop: 8 }]}>{tx("checklists.share.needsOnline")}</Text>}
        {message && (
          <Text style={[styles.message, message.error && { color: colors.danger }]} accessibilityLiveRegion="polite">
            {message.text}
          </Text>
        )}

        <Text style={listStyles.label}>{tx("checklists.share.people", { n: shared.length })}</Text>
        {shared.map((userId) => (
          <View key={userId} style={styles.person}>
            <Text style={styles.personName} numberOfLines={1}>
              {nameOfId(userId)}
            </Text>
            <ActionButton label={tx("checklists.share.revoke")} accessibilityLabel={tx("checklists.share.revokeName", { name: nameOfId(userId) })} variant="ghost" onPress={() => revoke(userId)} disabled={busy || online === false} />
          </View>
        ))}
        {full && <Text style={listStyles.muted}>{tx("checklists.share.limit")}</Text>}

        <Text style={listStyles.label}>{tx("checklists.share.search")}</Text>
        <TextInput
          value={search}
          onChangeText={setSearch}
          style={listStyles.input}
          accessibilityLabel={tx("checklists.share.search")}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={100}
        />
        {loading ? (
          <ActivityIndicator style={{ marginTop: 12 }} />
        ) : (
          <FlatList
            data={candidates}
            keyExtractor={(u) => u.id}
            style={{ flex: 1, marginTop: 8 }}
            ListEmptyComponent={<Text style={listStyles.muted}>{tx("checklists.share.none")}</Text>}
            renderItem={({ item }) => (
              <Pressable
                style={styles.person}
                onPress={() => share(item)}
                disabled={busy || full || online === false}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy || full || online === false }}
                accessibilityLabel={tx("checklists.share.add", { name: fullName(item) })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.personName} numberOfLines={1}>
                    {fullName(item)}
                  </Text>
                  <Text style={listStyles.rowMeta} numberOfLines={1}>
                    {item.email}
                  </Text>
                </View>
                <Text style={styles.add}>+</Text>
              </Pressable>
            )}
          />
        )}
        <ActionButton label={tx("checklists.close")} onPress={onClose} style={{ marginTop: 12 }} testID="share-close" />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: spacing.lg, backgroundColor: colors.background },
  title: { fontSize: fontSize.xl, fontWeight: "700", color: colors.text, marginBottom: spacing.sm },
  message: { marginTop: spacing.sm, fontSize: fontSize.md, color: colors.success },
  person: { flexDirection: "row", alignItems: "center", minHeight: 56, backgroundColor: colors.surface, borderRadius: borderRadius.md, paddingHorizontal: spacing.md, marginTop: spacing.xs },
  personName: { flex: 1, fontSize: fontSize.md, color: colors.text },
  add: { fontSize: fontSize.xl, color: colors.primary, paddingHorizontal: spacing.md },
});
