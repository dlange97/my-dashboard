import api from "./api";

/**
 * K6 soft delete (trash, 30 days): `DELETE` moves an item to the trash,
 * `POST {resource}/{id}/restore` brings it back, `GET {resource}?trash=1`
 * lists the trash (K3 envelope). Deployed in W3 for todos, notes,
 * shopping lists and events.
 */
export const TRASH_RESOURCES = {
  todos: "/dashboard/todos",
  notes: "/dashboard/notes",
  shoppingLists: "/dashboard/shopping-lists",
  events: "/events",
};

/**
 * Deletes (to the trash) and returns a controller for the Undo toast:
 *   const del = await deleteWithUndo({ resource, id, remove });
 *   toast.show({ action: { onClick: del.undo }, onClose: del.settle })
 * `remove()` performs the DELETE; `undo()` restores the item.
 */
export async function deleteWithUndo({ resource, id, remove }) {
  await remove();
  let settled = false;
  let undone = false;
  return {
    mode: "trash",
    async undo() {
      if (settled) return false;
      settled = true;
      undone = true;
      await api.restoreItem(resource, id);
      return true;
    },
    settle() {
      settled = true;
      return Promise.resolve(undone);
    },
  };
}
