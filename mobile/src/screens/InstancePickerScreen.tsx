import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from "react-native";
import { INSTANCE_NOTICE_LOST, useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import { apiErrorMessage } from "../api/errors";
import type { Instance } from "../types";
import { colors, borderRadius, fontSize, spacing, shadows } from "../theme";
import { PageHeader, ScreenBackdrop, SurfaceCard } from "../components/ui";

function subdomainOf(instance: Instance): string {
  return instance.subdomain ?? instance.slug ?? "";
}

export default function InstancePickerScreen() {
  const { selectInstance, logout, instanceNotice } = useAuth();
  const { t } = useTranslation();
  const [instances, setInstances] = useState<Instance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api
      .getMyInstances()
      .then((data) => setInstances(data ?? []))
      .catch((err: unknown) => setError(err ?? new Error()))
      .finally(() => setLoading(false));
  }, []);

  return (
    <ScreenBackdrop contentStyle={styles.container} scrollable={false}>
      <PageHeader
        eyebrow={t("nav.brand", "My Dashboard")}
        title={t("instance.selectTitle", "Select Instance")}
        subtitle={t(
          "instance.selectSubtitle",
          "Choose which dashboard to open",
        )}
      />

      <SurfaceCard style={styles.card}>
        {instanceNotice === INSTANCE_NOTICE_LOST && (
          <Text style={styles.notice} accessibilityRole="alert">
            {t(
              "instance.accessLost",
              "You no longer have access to the selected instance. Choose another one.",
            )}
          </Text>
        )}
        {loading ? (
          <ActivityIndicator color={colors.primary} style={styles.loader} />
        ) : error ? (
          <Text style={styles.error} accessibilityRole="alert">
            {apiErrorMessage(
              error,
              t("instance.loadError", "Couldn't load your instances."),
            )}
          </Text>
        ) : (
          <FlatList
            data={instances}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.instanceRow}
                onPress={() => selectInstance(item.id)}
                accessibilityRole="button"
                accessibilityLabel={item.name ?? subdomainOf(item)}
              >
                <View style={styles.instanceIcon}>
                  <Text style={styles.instanceIconText}>
                    {(item.name?.[0] ?? subdomainOf(item)[0] ?? "?").toUpperCase()}
                  </Text>
                </View>
                <View style={styles.instanceInfo}>
                  <Text style={styles.instanceName}>
                    {item.name ?? subdomainOf(item)}
                  </Text>
                  <Text style={styles.instanceSlug}>{subdomainOf(item)}</Text>
                </View>
                <Text style={styles.chevron}>›</Text>
              </TouchableOpacity>
            )}
            ListEmptyComponent={
              <Text style={styles.empty}>
                {t("instance.noInstances", "No instances found.")}
              </Text>
            }
          />
        )}

        <TouchableOpacity style={styles.logoutBtn} onPress={logout}>
          <Text style={styles.logoutText}>{t("nav.logout", "Logout")}</Text>
        </TouchableOpacity>
      </SurfaceCard>
    </ScreenBackdrop>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
  },
  card: {
    marginTop: spacing.sm,
  },
  loader: {
    marginVertical: spacing.xxl,
  },
  notice: {
    color: colors.warning,
    marginBottom: spacing.md,
    fontSize: fontSize.sm,
  },
  error: {
    color: colors.danger,
    textAlign: "center",
    marginVertical: spacing.lg,
  },
  instanceRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.sm,
  },
  instanceIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginRight: spacing.md,
  },
  instanceIconText: {
    color: colors.textInverse,
    fontWeight: "700",
    fontSize: fontSize.lg,
  },
  instanceInfo: {
    flex: 1,
  },
  instanceName: {
    fontSize: fontSize.md,
    fontWeight: "600",
    color: colors.text,
  },
  instanceSlug: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
  },
  chevron: {
    fontSize: fontSize.xxl,
    color: colors.textMuted,
  },
  empty: {
    textAlign: "center",
    color: colors.textMuted,
    paddingVertical: spacing.xxl,
  },
  logoutBtn: {
    marginTop: spacing.lg,
    alignItems: "center",
  },
  logoutText: {
    color: colors.danger,
    fontSize: fontSize.md,
    fontWeight: "600",
  },
});
