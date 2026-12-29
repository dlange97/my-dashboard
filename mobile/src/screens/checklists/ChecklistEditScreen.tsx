// New checklist and template editing (checklists.manage only). Every edit is a queued op (offline first).
// Inputs are plain text with the server's limits (C0 2.8); the server validates again.
import React, { useState } from "react";
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { EnqueueInput } from "@mydashboard/sync-core";
import { useChecklists } from "../../checklists/ChecklistsContext";
import { useChecklistText } from "../../checklists/i18n";
import { groupedItems, LIMITS, ops, rankBetween, splitLines, type Item, type Section, type Template } from "../../checklists/model";
import { useSnackbar } from "../../components/ui/Snackbar";
import { ActionButton, Banner, Card, listStyles } from "../../checklists/ui/parts";
import type { MoreStackParamList } from "../../navigation/types";
import { colors, spacing } from "../../theme";
import { useDraftField } from "../../live/useDraftField";

type Nav = NativeStackNavigationProp<MoreStackParamList>;

function useRecord() {
  const checklists = useChecklists();
  const snackbar = useSnackbar();
  const { tx } = useChecklistText();
  return async (input: EnqueueInput) => {
    try {
      const op = await checklists.enqueue(input);
      if (!op) snackbar.show({ message: tx("checklists.errors.notSaved"), variant: "error" });
      return op;
    } catch (error) {
      snackbar.show({ message: checklists.isQueueLimit(error) ? tx("sync.queueLimit") : tx("checklists.errors.generic"), variant: "error" });
      return null;
    }
  };
}

function CreateForm() {
  const navigation = useNavigation<Nav>();
  const { tx } = useChecklistText();
  const record = useRecord();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const name = title.trim();
    const items = splitLines(lines);
    if (!name) return setError(tx("checklists.create.error.name"));
    if (!items.length) return setError(tx("checklists.create.error.items"));
    if (items.length > LIMITS.items) return setError(tx("checklists.create.error.tooMany", { max: LIMITS.items }));
    if (items.some((line) => line.length > LIMITS.itemText)) return setError(tx("checklists.create.error.itemTooLong", { max: LIMITS.itemText }));
    setError(null);
    const { id, input } = ops.createTemplate({ title: name, description: description.trim() || null, lines: items });
    if (await record(input)) navigation.replace("ChecklistTemplate", { templateId: id });
  };

  return (
    <ScrollView style={listStyles.screen} contentContainerStyle={listStyles.content} keyboardShouldPersistTaps="handled" testID="checklist-create">
      <Text style={listStyles.label}>{tx("checklists.create.name")}</Text>
      <TextInput value={title} onChangeText={setTitle} style={listStyles.input} maxLength={LIMITS.title} accessibilityLabel={tx("checklists.create.name")} testID="create-name" />
      <Text style={listStyles.label}>{tx("checklists.create.description")}</Text>
      <TextInput value={description} onChangeText={setDescription} style={listStyles.input} maxLength={LIMITS.description} multiline accessibilityLabel={tx("checklists.create.description")} />
      <Text style={listStyles.label}>{tx("checklists.create.items")}</Text>
      <Text style={listStyles.rowMeta}>{tx("checklists.create.itemsHint")}</Text>
      <TextInput
        value={lines}
        onChangeText={setLines}
        style={[listStyles.input, { minHeight: 160, textAlignVertical: "top" }]}
        multiline
        accessibilityLabel={tx("checklists.create.items")}
        accessibilityHint={tx("checklists.create.itemsHint")}
        testID="create-items"
      />
      {error && (
        <Text style={listStyles.error} accessibilityLiveRegion="assertive" accessibilityRole="alert">
          {error}
        </Text>
      )}
      <ActionButton label={tx("checklists.create.submit")} variant="primary" onPress={submit} style={{ marginTop: spacing.lg }} testID="create-submit" />
    </ScrollView>
  );
}

function ChangedElsewhere({ show }: { show: boolean }) {
  const { tx } = useChecklistText();
  if (!show) return null;
  return (
    <Text style={listStyles.rowMeta} accessibilityLiveRegion="polite">
      {tx("checklists.edit.changedElsewhere")}
    </Text>
  );
}

// L0: a sync that brings a newer text never overwrites what the user is typing (useDraftField).
function ItemEditor({ item, record }: { item: Item; record: ReturnType<typeof useRecord> }) {
  const { tx } = useChecklistText();
  const field = useDraftField(item.text);
  const save = async () => {
    field.onBlur();
    const next = field.value.trim();
    if (next && next !== item.text) {
      if (await record(ops.updateItem(item, { text: next }))) field.settle(next); // not recorded: the draft stays
    } else field.settle();
  };
  return (
    <View>
      <View style={styles.item}>
        <TextInput value={field.value} onChangeText={field.setValue} onFocus={field.onFocus} onEndEditing={save} style={[listStyles.input, { flex: 1 }]} maxLength={LIMITS.itemText} accessibilityLabel={tx("checklists.item.edit", { name: item.text })} />
        <View style={styles.required}>
          <Text style={listStyles.rowMeta}>{tx("checklists.item.required")}</Text>
          <Switch value={item.required !== false} onValueChange={(required) => {
            record(ops.updateItem(item, { required }));
          }} accessibilityLabel={`${tx("checklists.item.required")}: ${item.text}`} />
        </View>
        <ActionButton label="✕" variant="ghost" accessibilityLabel={tx("checklists.item.delete", { name: item.text })} onPress={() => record(ops.deleteItem(item))} />
      </View>
      <ChangedElsewhere show={field.changedElsewhere} />
    </View>
  );
}

function AddItem({ template, section, after, record }: { template: Template; section: Section | null; after: string | null; record: ReturnType<typeof useRecord> }) {
  const { tx } = useChecklistText();
  const [text, setText] = useState("");
  const add = async () => {
    const value = text.trim();
    if (!value) return;
    const { input } = ops.createItem(template.id, { text: value, sectionId: section?.id ?? null, position: rankBetween(after, null) });
    if (await record(input)) setText("");
  };
  const label = section ? tx("checklists.item.add", { section: section.title }) : tx("checklists.item.addShort");
  return (
    <View style={styles.item}>
      <TextInput value={text} onChangeText={setText} onSubmitEditing={add} placeholder={tx("checklists.item.addShort")} style={[listStyles.input, { flex: 1 }]} maxLength={LIMITS.itemText} accessibilityLabel={label} returnKeyType="done" />
      <ActionButton label="+" accessibilityLabel={label} onPress={add} />
    </View>
  );
}

function SectionTitle({ section, record }: { section: Section; record: ReturnType<typeof useRecord> }) {
  const { tx } = useChecklistText();
  const field = useDraftField(section.title);
  const save = async () => {
    field.onBlur();
    const next = field.value.trim();
    if (next && next !== section.title) {
      if (await record(ops.renameSection(section, next))) field.settle(next); // not recorded: the draft stays
    } else field.settle();
  };
  return (
    <View>
      <View style={styles.item}>
        <TextInput value={field.value} onChangeText={field.setValue} onFocus={field.onFocus} onEndEditing={save} style={[listStyles.input, { flex: 1, fontWeight: "700" }]} maxLength={LIMITS.sectionTitle} accessibilityLabel={tx("checklists.section.title")} />
        <ActionButton label="✕" variant="ghost" accessibilityLabel={`${tx("checklists.section.delete", { name: section.title })}. ${tx("checklists.section.items")}`} onPress={() => record(ops.deleteSection(section))} />
      </View>
      <ChangedElsewhere show={field.changedElsewhere} />
    </View>
  );
}

function EditForm({ template }: { template: Template }) {
  const navigation = useNavigation<Nav>();
  const { tx } = useChecklistText();
  const { state } = useChecklists();
  const record = useRecord();
  const titleField = useDraftField(template.title);
  const [sectionTitle, setSectionTitle] = useState("");
  const { groups, loose } = groupedItems(state, template.id);

  const saveTitle = async () => {
    titleField.onBlur();
    const next = titleField.value.trim();
    if (next && next !== template.title) {
      if (await record(ops.updateTemplate(template, { title: next }))) titleField.settle(next);
    } else titleField.settle();
  };

  const addSection = async () => {
    const value = sectionTitle.trim();
    if (!value) return;
    const last = groups[groups.length - 1]?.section.position ?? null;
    const { input } = ops.createSection(template.id, value, rankBetween(last, null));
    if (await record(input)) setSectionTitle("");
  };

  return (
    <ScrollView style={listStyles.screen} contentContainerStyle={listStyles.content} keyboardShouldPersistTaps="handled" testID="checklist-edit">
      <Text style={listStyles.label}>{tx("checklists.create.name")}</Text>
      <TextInput value={titleField.value} onChangeText={titleField.setValue} onFocus={titleField.onFocus} onEndEditing={saveTitle} style={listStyles.input} maxLength={LIMITS.title} accessibilityLabel={tx("checklists.create.name")} />
      <ChangedElsewhere show={titleField.changedElsewhere} />
      {groups.map(({ section, items }) => (
        <Card key={section.id}>
          <SectionTitle section={section} record={record} />
          {items.map((item) => (
            <ItemEditor key={item.id} item={item} record={record} />
          ))}
          <AddItem template={template} section={section} after={items[items.length - 1]?.position ?? null} record={record} />
        </Card>
      ))}
      <Card>
        {groups.length > 0 && <Text style={listStyles.rowTitle}>{tx("checklists.section.untitled")}</Text>}
        {loose.map((item) => (
          <ItemEditor key={item.id} item={item} record={record} />
        ))}
        <AddItem template={template} section={null} after={loose[loose.length - 1]?.position ?? null} record={record} />
      </Card>
      <Text style={listStyles.label}>{tx("checklists.section.add")}</Text>
      <View style={styles.item}>
        <TextInput value={sectionTitle} onChangeText={setSectionTitle} onSubmitEditing={addSection} style={[listStyles.input, { flex: 1 }]} maxLength={LIMITS.sectionTitle} accessibilityLabel={tx("checklists.section.add")} />
        <ActionButton label="+" accessibilityLabel={tx("checklists.section.add")} onPress={addSection} />
      </View>
      <ActionButton label={tx("checklists.edit.done")} variant="primary" onPress={() => navigation.goBack()} style={{ marginTop: spacing.lg }} />
    </ScrollView>
  );
}

export default function ChecklistEditScreen() {
  const { params } = useRoute<RouteProp<MoreStackParamList, "ChecklistEdit">>();
  const { tx } = useChecklistText();
  const { state, ready, canManage } = useChecklists();
  // Hidden for view-only users (UX 3.2); a deep link without permission ends here.
  if (!canManage) {
    return (
      <View style={[listStyles.screen, listStyles.content]}>
        <Banner text={tx("checklists.template.readOnly")} />
      </View>
    );
  }
  if (!params?.templateId) return <CreateForm />;
  if (!ready) return <Text style={[listStyles.muted, listStyles.content]}>{tx("checklists.loading.download")}</Text>;
  const template = state.template.get(params.templateId);
  if (!template || template.deletedAt) {
    return (
      <View style={[listStyles.screen, listStyles.content]}>
        <Banner text={tx("checklists.notFound.template")} tone="warning" />
      </View>
    );
  }
  return <EditForm template={template} />;
}

const styles = StyleSheet.create({
  item: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm },
  required: { alignItems: "center", borderLeftWidth: 1, borderLeftColor: colors.border, paddingLeft: spacing.xs },
});
