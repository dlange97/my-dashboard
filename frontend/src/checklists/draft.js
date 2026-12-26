// Quick-composer draft: plain data in memory, turned into one template.create on save.
import { LIMITS } from "./model";
import { LOOSE } from "./useTemplateEditor";

let sequence = 0;
const localId = () => `draft-${(sequence += 1)}`;

const newItem = (text) => ({ id: localId(), text, required: true, note: null });
const looseGroup = (items) => ({ key: LOOSE, section: null, title: null, items });

export function createDraft({ title = "", items = [] } = {}) {
  return { title, groups: [looseGroup(items.map(newItem))] };
}

export const hasContent = (draft) => Boolean(draft && (draft.title.trim() || draft.groups.length > 1 || draft.groups[0].items.length));

const itemCount = (draft) => draft.groups.reduce((n, g) => n + g.items.length, 0);

/** `createTemplate` input of the draft. */
export function toTemplateInput(draft) {
  const [loose, ...rest] = draft.groups;
  return {
    title: draft.title.trim(),
    sections: rest.map((g) => ({ key: g.key, title: g.title })),
    items: [...loose.items.map((i) => ({ ...i, sectionKey: null })), ...rest.flatMap((g) => g.items.map((i) => ({ ...i, sectionKey: g.key })))],
  };
}

const moved = (list, from, to) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/**
 * ChecklistEditor model of the draft (same shape as useTemplateEditor).
 * @param {() => object} get current draft @param {(next: object) => void} set
 * @param {(item: object, restore: () => void) => void} onRemoved offers the undo
 */
export function draftEditor(get, set, onRemoved) {
  const mapGroups = (fn) => set({ ...get(), groups: get().groups.map(fn) });
  const find = (id) => {
    for (const group of get().groups) {
      const index = group.items.findIndex((i) => i.id === id);
      if (index >= 0) return { group, index, item: group.items[index] };
    }
    return null;
  };
  const setItems = (key, fn) => mapGroups((g) => (g.key === key ? { ...g, items: fn(g.items) } : g));
  const draft = get();

  return {
    groups: draft.groups,
    total: itemCount(draft),
    sectionCount: draft.groups.length - 1,
    pending: () => false,
    async addItems(groupKey, afterId, texts) {
      const added = texts.map(newItem);
      setItems(groupKey, (items) => {
        const index = afterId ? items.findIndex((i) => i.id === afterId) : -1;
        const at = index < 0 ? items.length : index + 1;
        return [...items.slice(0, at), ...added, ...items.slice(at)];
      });
      return added.at(-1)?.id ?? null;
    },
    async updateItem(id, field, value) {
      const found = find(id);
      if (found) setItems(found.group.key, (items) => items.map((i) => (i.id === id ? { ...i, [field]: value } : i)));
      return Boolean(found);
    },
    async removeItem(id) {
      const found = find(id);
      if (!found) return false;
      const { group, index, item } = found;
      setItems(group.key, (items) => items.filter((i) => i.id !== id));
      onRemoved?.(item, () => setItems(group.key, (items) => [...items.slice(0, index), item, ...items.slice(index)]));
      return true;
    },
    async moveItem(id, delta) {
      const found = find(id);
      const to = found ? found.index + delta : -1;
      if (!found || to < 0 || to >= found.group.items.length) return false;
      setItems(found.group.key, (items) => moved(items, found.index, to));
      return true;
    },
    async moveItemToSection(id, groupKey) {
      const found = find(id);
      if (!found) return false;
      setItems(found.group.key, (items) => items.filter((i) => i.id !== id));
      setItems(groupKey, (items) => [...items, found.item]);
      return true;
    },
    async addSection(title, afterKey) {
      const groups = get().groups;
      if (groups.length - 1 >= LIMITS.sections) return false;
      const key = localId();
      const at = afterKey ? groups.findIndex((g) => g.key === afterKey) + 1 : groups.length;
      set({ ...get(), groups: [...groups.slice(0, at), { key, section: { id: key }, title, items: [] }, ...groups.slice(at)] });
      return key;
    },
    async renameSection(key, title) {
      mapGroups((g) => (g.key === key ? { ...g, title } : g));
      return true;
    },
    async moveSection(key, delta) {
      const groups = get().groups;
      const from = groups.findIndex((g) => g.key === key);
      const to = from + delta;
      if (from < 1 || to < 1 || to >= groups.length) return false;
      set({ ...get(), groups: moved(groups, from, to) });
      return true;
    },
    async removeSection(key) {
      set({ ...get(), groups: get().groups.filter((g) => g.key !== key) });
      return true;
    },
  };
}
