import { useToast } from "../components/ui";
import { useTranslation } from "../context/TranslationContext";
import { UNDO_MS, useChecklists } from "./ChecklistsContext";
import { LIMITS, groupedItems, ops, rankBetween } from "./model";
import { useSend } from "./useSend";

export const LOOSE = "none";

/** ChecklistEditor model of a saved template: every change is one queued operation (works offline). */
export function useTemplateEditor(template) {
  const { state, takeBack } = useChecklists();
  const { t } = useTranslation();
  const toast = useToast();
  const send = useSend();
  const { groups: sections, loose } = groupedItems(state, template.id);
  const groups = [
    { key: LOOSE, section: null, title: null, items: loose },
    ...sections.map(({ section, items }) => ({ key: section.id, section, title: section.title, items })),
  ];
  const itemOf = (id) => state.item.get(id);
  const groupOf = (key) => groups.find((g) => g.key === key) ?? groups[0];
  const groupOfItem = (id) => groups.find((g) => g.items.some((i) => i.id === id));

  const moveTo = (item, position, sectionId) => send(ops.moveItem(item, position, sectionId));

  return {
    groups,
    total: groups.reduce((n, g) => n + g.items.length, 0),
    sectionCount: sections.length,
    pending: (id) => (state.pending.get(id) ?? 0) > 0,

    /** Inserts `texts` after `afterId` (null = at the end). Resolves to the id of the last new item, or false. */
    async addItems(groupKey, afterId, texts) {
      const group = groupOf(groupKey);
      const index = afterId ? group.items.findIndex((i) => i.id === afterId) : -1;
      let lo = index >= 0 ? group.items[index].position : (group.items.at(-1)?.position ?? null);
      const hi = index >= 0 ? (group.items[index + 1]?.position ?? null) : null;
      let lastId = null;
      for (const text of texts) {
        lo = rankBetween(lo, hi);
        const { id, input } = ops.createItem(template.id, { text, sectionId: group.section?.id ?? null, position: lo });
        if ((await send(input)) === false) return false;
        lastId = id;
      }
      return lastId;
    },

    /** `base` is the value the edit started from: a change by someone else in between stays a conflict. */
    async updateItem(id, field, value, base) {
      const item = itemOf(id);
      if (!item) return false;
      return (await send(ops.updateItem({ ...item, [field]: base === undefined ? item[field] : base }, { [field]: value }))) !== false;
    },

    async removeItem(id) {
      const item = itemOf(id);
      if (!item) return false;
      const op = await send(ops.deleteItem(item), { delayMs: UNDO_MS });
      if (op === false) return false;
      toast.success(t("checklists.item.deleted", "Deleted \"{name}\".", { name: item.text }), {
        action: {
          label: t("common.undo", "Undo"),
          onClick: async () => {
            if (op && (await takeBack(op))) return;
            await send(ops.createItem(template.id, { text: item.text, sectionId: item.sectionId, position: item.position, required: item.required, note: item.note }).input);
          },
        },
      });
      return true;
    },

    async moveItem(id, delta) {
      const item = itemOf(id);
      const group = groupOfItem(id);
      if (!item || !group) return false;
      const from = group.items.findIndex((i) => i.id === id);
      const to = from + delta;
      if (to < 0 || to >= group.items.length) return false;
      const rest = group.items.filter((i) => i.id !== id);
      return (await moveTo(item, rankBetween(rest[to - 1]?.position ?? null, rest[to]?.position ?? null))) !== false;
    },

    async moveItemToSection(id, groupKey) {
      const item = itemOf(id);
      const group = groupOf(groupKey);
      if (!item) return false;
      return (await moveTo(item, rankBetween(group.items.at(-1)?.position ?? null, null), group.section?.id ?? null)) !== false;
    },

    /** New section right after `afterKey` (LOOSE = first section; undefined = at the end). */
    async addSection(title, afterKey) {
      if (sections.length >= LIMITS.sections) {
        toast.warning(t("checklists.errors.limit_exceeded.sections", "Not added: the list already has 30 sections."));
        return false;
      }
      const at = afterKey === LOOSE ? -1 : afterKey ? sections.findIndex((s) => s.section.id === afterKey) : sections.length - 1;
      const position = rankBetween(sections[at]?.section.position ?? null, sections[at + 1]?.section.position ?? null);
      const { id, input } = ops.createSection(template.id, title, position);
      return (await send(input)) === false ? false : id;
    },

    async renameSection(key, title, base) {
      const section = state.section.get(key);
      if (!section) return false;
      return (await send(ops.renameSection({ ...section, title: base ?? section.title }, title))) !== false;
    },

    async moveSection(key, delta) {
      const from = sections.findIndex((s) => s.section.id === key);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= sections.length) return false;
      const rest = sections.filter((s) => s.section.id !== key);
      const position = rankBetween(rest[to - 1]?.section.position ?? null, rest[to]?.section.position ?? null);
      return (await send(ops.moveSection(sections[from].section, position))) !== false;
    },

    async removeSection(key) {
      const section = state.section.get(key);
      return section ? (await send(ops.deleteSection(section))) !== false : false;
    },
  };
}
