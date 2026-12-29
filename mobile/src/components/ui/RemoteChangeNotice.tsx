// K30: non-blocking notice for an editor whose item changed elsewhere while the user had unsaved changes; the
// local draft stays until "Load their version". The name is resolved from the live `actorId`.
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { fillTemplate } from "../../hooks/useDeleteWithUndo";
import { actorName } from "../../live/actorNames";
import { lastActorOf, subscribeLiveStore } from "../../live/liveStore";
import { localized } from "../../utils/shoppingCategories";
import { borderRadius, colors, fontSize, spacing } from "../../theme";

interface Props {
  resourceType: string;
  resourceId: string | number | null | undefined;
  onReload: () => void;
  testID?: string;
}

export default function RemoteChangeNotice({ resourceType, resourceId, onReload, testID }: Props) {
  const { t, locale } = useTranslation();
  const { user } = useAuth();
  const actorId = useSyncExternalStore(subscribeLiveStore, () => lastActorOf(resourceType, resourceId));
  const instanceId = user?.instanceId ?? null;
  const self = user?.id ?? null;
  const [named, setNamed] = useState<{ id: string; name: string | null } | null>(null);

  useEffect(() => {
    if (!actorId || actorId === self || !instanceId) return undefined;
    let cancelled = false;
    void actorName(instanceId, actorId).then((name) => {
      if (!cancelled) setNamed({ id: actorId, name });
    });
    return () => {
      cancelled = true;
    };
  }, [actorId, self, instanceId]);

  const name = named && named.id === actorId ? named.name : null;
  const message = name
    ? fillTemplate(
        t(
          "live.changedBy",
          localized(
            locale,
            "Changed by {name}. Load their version to discard your changes, or keep editing to overwrite it.",
            "Zmienione przez: {name}. Wczytaj ich wersję, aby porzucić swoje zmiany, albo edytuj dalej, aby ją nadpisać.",
          ),
        ),
        { name },
      )
    : t(
        "live.changed",
        localized(
          locale,
          "Changed elsewhere. Load the new version to discard your changes, or keep editing to overwrite it.",
          "Zmieniono w innym miejscu. Wczytaj nową wersję, aby porzucić swoje zmiany, albo edytuj dalej, aby ją nadpisać.",
        ),
      );

  return (
    <View style={styles.box} testID={testID}>
      <Text style={styles.text} accessibilityLiveRegion="polite">
        {message}
      </Text>
      <TouchableOpacity onPress={onReload} accessibilityRole="button" hitSlop={10} style={styles.button}>
        <Text style={styles.buttonText}>
          {t("live.reloadTheirs", localized(locale, "Load their version", "Wczytaj ich wersję"))}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    padding: spacing.sm,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: borderRadius.md,
    backgroundColor: colors.surface,
  },
  text: { fontSize: fontSize.sm, color: colors.text },
  button: { alignSelf: "flex-start", marginTop: spacing.xs, paddingVertical: spacing.xs },
  buttonText: { fontSize: fontSize.sm, fontWeight: "700", color: colors.primary },
});
