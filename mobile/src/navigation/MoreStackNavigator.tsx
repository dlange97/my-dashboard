import React from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from "react-native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useAuth } from "../context/AuthContext";
import { NOTES_VIEW } from "../auth/permissions";
import { useInbox } from "../context/InboxContext";
import { useTranslation } from "../context/TranslationContext";
import { colors, spacing, fontSize, borderRadius, shadows } from "../theme";
import { useScreenInsets } from "../hooks/useScreenInsets";
import type { MoreStackParamList } from "./types";

import CalendarScreen from "../screens/CalendarScreen";
import MapScreen from "../screens/MapScreen";
import InboxScreen from "../screens/InboxScreen";
import NotesScreen from "../screens/NotesScreen";
import NotesTrashScreen from "../screens/NotesTrashScreen";
import UserManagementScreen from "../screens/UserManagementScreen";
import SettingsScreen from "../screens/SettingsScreen";
import ProfileScreen from "../screens/ProfileScreen";
import ChecklistsScreen from "../screens/checklists/ChecklistsScreen";
import ChecklistTemplateScreen from "../screens/checklists/ChecklistTemplateScreen";
import ChecklistEditScreen from "../screens/checklists/ChecklistEditScreen";
import ChecklistRunScreen from "../screens/checklists/ChecklistRunScreen";
import ChecklistTrashScreen from "../screens/checklists/ChecklistTrashScreen";
import { SyncStatusButton } from "../checklists/ui/SyncStatus";
import { useChecklistText } from "../checklists/i18n";

const Stack = createNativeStackNavigator<MoreStackParamList>();

function HeaderBackButton({
  navigation,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList>;
}) {
  return (
    <TouchableOpacity
      onPress={() => navigation.goBack()}
      style={headerStyles.backButton}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
    >
      <Text style={headerStyles.backButtonText}>‹</Text>
    </TouchableOpacity>
  );
}

/* ─── More Hub Menu ─── */
function MoreMenuScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const { hasPermission, user, switchInstance } = useAuth();
  const { unreadCount } = useInbox();
  const { t } = useTranslation();
  const insets = useScreenInsets();
  const hasSeveralInstances = (user?.instances?.length ?? 0) > 1;

  const items: Array<{
    key: keyof MoreStackParamList | "SwitchInstance";
    icon: string;
    label: string;
    permission?: string;
    badge?: number;
    onPress?: () => void;
  }> = [
    // K16: checklists first in "More"
    {
      key: "Checklists",
      icon: "☑️",
      label: t("nav.checklists", "Checklists"),
      permission: "checklists.view",
    },
    { key: "Profile", icon: "👤", label: t("nav.profile", "Profile") },
    {
      key: "Notes",
      icon: "📝",
      label: t("nav.notes", "Notes"),
      permission: NOTES_VIEW,
    },
    {
      key: "Calendar",
      icon: "📅",
      label: t("nav.calendar", "Calendar"),
      permission: "events.view",
    },
    {
      key: "Map",
      icon: "🗺️",
      label: t("nav.map", "Map"),
      permission: "map.view",
    },
    {
      key: "Inbox",
      icon: "📬",
      label: t("nav.inbox", "Inbox"),
      badge: unreadCount,
    },
    {
      key: "Users",
      icon: "👥",
      label: t("nav.users", "Users"),
      permission: "users.view",
    },
    {
      key: "Settings",
      icon: "⚙️",
      label: t("nav.settings", "Settings"),
      permission: "settings.view",
    },
    ...(hasSeveralInstances
      ? [
          {
            key: "SwitchInstance" as const,
            icon: "🔀",
            label: t("instance.switch", "Switch instance"),
            onPress: switchInstance,
          },
        ]
      : []),
  ];

  const visible = items.filter(
    (i) => !i.permission || hasPermission(i.permission),
  );

  return (
    <ScrollView
      style={menuStyles.container}
      contentContainerStyle={[menuStyles.content, { paddingTop: spacing.lg + insets.top }]}
    >
      <Text style={menuStyles.heading}>{t("nav.more", "More")}</Text>
      {visible.map((item) => (
        <TouchableOpacity
          key={item.key}
          style={menuStyles.row}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={
            item.badge ? `${item.label}, ${item.badge}` : item.label
          }
          onPress={() =>
            item.onPress ? item.onPress() : navigation.navigate(item.key as any)
          }
        >
          <Text style={menuStyles.icon}>{item.icon}</Text>
          <Text style={menuStyles.label}>{item.label}</Text>
          {item.badge != null && item.badge > 0 && (
            <View style={menuStyles.badge}>
              <Text style={menuStyles.badgeText}>{item.badge}</Text>
            </View>
          )}
          <Text style={menuStyles.chevron}>›</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const menuStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg },
  heading: {
    fontSize: fontSize.xxl,
    fontWeight: "700",
    color: colors.text,
    marginBottom: spacing.lg,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.sm,
    ...shadows.sm,
  },
  icon: { fontSize: 24, marginRight: spacing.md },
  label: {
    flex: 1,
    fontSize: fontSize.md,
    fontWeight: "600",
    color: colors.text,
  },
  badge: {
    backgroundColor: colors.danger,
    borderRadius: borderRadius.full,
    minWidth: 22,
    height: 22,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 6,
    marginRight: spacing.sm,
  },
  badgeText: { color: "#fff", fontSize: fontSize.xs, fontWeight: "700" },
  chevron: { fontSize: fontSize.xl, color: colors.textMuted },
});

/* ─── Stack Navigator ─── */
const syncHeader = () => <SyncStatusButton />;

export default function MoreStackNavigator() {
  const { tx } = useChecklistText();
  return (
    <Stack.Navigator
      screenOptions={({ navigation }) => ({
        headerShown: true,
        headerShadowVisible: false,
        headerTitleStyle: headerStyles.title,
        headerStyle: headerStyles.header,
        headerTintColor: colors.text,
        headerLeft: () => <HeaderBackButton navigation={navigation as any} />,
      })}
    >
      <Stack.Screen
        name="MoreMenu"
        component={MoreMenuScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Calendar"
        component={CalendarScreen}
        options={{ title: "Calendar" }}
      />
      <Stack.Screen
        name="Map"
        component={MapScreen}
        options={{ title: "Map" }}
      />
      <Stack.Screen
        name="Notes"
        component={NotesScreen}
        options={{ title: "Notes" }}
      />
      <Stack.Screen
        name="NotesTrash"
        component={NotesTrashScreen}
        options={{ title: "Trash" }}
      />
      <Stack.Screen
        name="Inbox"
        component={InboxScreen}
        options={{ title: "Inbox" }}
      />
      <Stack.Screen
        name="Users"
        component={UserManagementScreen}
        options={{ title: "Users" }}
      />
      <Stack.Screen
        name="Settings"
        component={SettingsScreen}
        options={{ title: "Settings" }}
      />
      <Stack.Screen
        name="Profile"
        component={ProfileScreen}
        options={{ title: "Profile" }}
      />
      <Stack.Screen
        name="Checklists"
        component={ChecklistsScreen}
        options={{ title: tx("checklists.title"), headerRight: syncHeader }}
      />
      <Stack.Screen
        name="ChecklistTemplate"
        component={ChecklistTemplateScreen}
        options={{ title: tx("checklists.template.back"), headerRight: syncHeader }}
      />
      <Stack.Screen
        name="ChecklistEdit"
        component={ChecklistEditScreen}
        options={({ route }) => ({
          title: route.params?.templateId ? tx("checklists.edit.title") : tx("checklists.create.title"),
          headerRight: syncHeader,
        })}
      />
      <Stack.Screen
        name="ChecklistRun"
        component={ChecklistRunScreen}
        options={{ title: tx("checklists.run.untitled"), headerRight: syncHeader }}
      />
      <Stack.Screen
        name="ChecklistTrash"
        component={ChecklistTrashScreen}
        options={{ title: tx("checklists.trash.title"), headerRight: syncHeader }}
      />
    </Stack.Navigator>
  );
}

const headerStyles = StyleSheet.create({
  header: {
    backgroundColor: colors.surface,
  },
  title: {
    fontSize: fontSize.lg,
    fontWeight: "800",
    color: colors.text,
  },
  backButton: {
    marginLeft: -4,
    marginRight: 4,
    width: 34,
    height: 34,
    borderRadius: borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.sm,
  },
  backButtonText: {
    fontSize: 28,
    lineHeight: 28,
    color: colors.text,
    marginTop: -2,
  },
});
