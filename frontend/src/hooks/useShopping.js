import { useCallback, useMemo, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../api/api";
import { saveErrorMessage } from "../utils/violations";
import { asList } from "../api/lists";
import { useShoppingListsQuery } from "../api/queries";
import { queryKeys } from "../api/queryClient";
import { useSessionWrite } from "../live/useSessionWrite";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { useToast } from "../components/ui";
import { categoryForSave } from "../utils/shoppingCategories";

export { CATEGORIES, groupByCategory } from "../utils/shoppingCategories";

export const UNITS = ["szt", "kg", "g", "l", "ml", "opak"];

export function productsOf(list) {
  return Array.isArray(list?.products) ? list.products.filter((p) => p && typeof p === "object") : [];
}

export function progressOf(list) {
  const products = productsOf(list);
  return { bought: products.filter((p) => p.bought).length, total: products.length };
}

/** PUT payload for the whole product array (the only way to edit products). */
export function productsPayload(products) {
  return products.map((product, index) => ({
    name: product.name,
    qty: product.qty,
    weight: product.weight || null,
    category: categoryForSave(product.category),
    bought: Boolean(product.bought),
    position: index,
  }));
}

function byDueDate(a, b) {
  const da = a.dueDate ? Date.parse(a.dueDate) : Infinity;
  const db = b.dueDate ? Date.parse(b.dueDate) : Infinity;
  if (da !== db) return da - db;
  return String(a.name ?? "").localeCompare(String(b.name ?? ""), "pl");
}


/**
 * Shopping lists of the current instance and every list/product action.
 * Lists and the detail view share one cache entry, so ticking a product
 * updates the index progress at once.
 */
export function useShopping() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const sessionWrite = useSessionWrite();
  const query = useShoppingListsQuery();
  const instanceId = user?.instanceId;
  const key = useMemo(() => queryKeys.shoppingLists(instanceId), [instanceId]);
  const lists = useMemo(() => asList(query.data).slice().sort(byDueDate), [query.data]);

  const write = useCallback(
    // SR-L36: an answer that arrives after logout / instance switch writes nothing.
    (updater) => sessionWrite(key, (prev) => updater(asList(prev))),
    [sessionWrite, key],
  );
  const replaceList = useCallback(
    (updated) => write((all) => all.map((list) => (String(list.id) === String(updated.id) ? updated : list))),
    [write],
  );
  const getList = useCallback(
    (id) => asList(queryClient.getQueryData(key)).find((list) => String(list.id) === String(id)),
    [queryClient, key],
  );
  const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey: ["shopping-lists"] }), [queryClient]);

  const saveError = useCallback(
    (retry, error) =>
      toast.error(saveErrorMessage(error, t("toast.saveError", "Couldn't save changes.")), {
        action: retry ? { label: t("common.retry", "Try again"), onClick: retry } : undefined,
      }),
    [toast, t],
  );

  const createMutation = useMutation({
    mutationFn: ({ name, dueDate }) => api.createList({ name, dueDate: dueDate || null, status: "active", products: [] }),
    onSuccess: (created) => {
      write((all) => [created, ...all]);
      invalidate();
    },
    onError: (error) => toast.error(saveErrorMessage(error, t("shopping.createError", "Couldn't create the list."))),
  });

  const updateMeta = useCallback(
    async (list, { name, dueDate }) => {
      try {
        replaceList(await api.updateList(list.id, { name, dueDate: dueDate || null, status: list.status || "active" }));
        toast.success(t("shopping.toast.saved", "List saved."));
      } catch (error) {
        saveError(undefined, error);
        throw error;
      }
    },
    [replaceList, toast, t, saveError],
  );

  const setStatus = useCallback(
    async (list, status, { undoable = true } = {}) => {
      const previous = list.status || "active";
      replaceList({ ...list, status });
      try {
        replaceList(await api.updateListStatus(list.id, status));
      } catch {
        replaceList(list);
        saveError(() => setStatus(list, status, { undoable }));
        return;
      }
      if (!undoable) return;
      toast.show({
        message:
          status === "archived"
            ? t("shopping.archive.toast", "Moved to the archive.")
            : t("shopping.restore.toast", "Restored from the archive."),
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => setStatus({ ...list, status }, previous, { undoable: false }),
        },
      });
    },
    [replaceList, saveError, toast, t],
  );

  const deleteList = useCallback(
    async (list) => {
      try {
        await api.deleteList(list.id);
        write((all) => all.filter((item) => item.id !== list.id));
        toast.success(t("shopping.delete.toast", "Deleted the list “{name}”.", { name: list.name }));
      } catch (error) {
        toast.error(t("shopping.deleteError", "Couldn't delete the list."));
        throw error;
      }
    },
    [write, toast, t],
  );

  /** K8: PATCH …/products/{id}/bought — needs only shopping.view. */
  const sendBought = useCallback(async (list, changes) => {
    const updatedProducts = await Promise.all(
      changes.map(({ product, bought }) => api.setProductBought(list.id, product.id, bought)),
    );
    const byId = new Map(updatedProducts.filter(Boolean).map((p) => [String(p.id), p]));
    return { ...list, products: productsOf(list).map((p) => byId.get(String(p.id)) ?? p) };
  }, []);

  const setBought = useCallback(
    async (list, changes) => {
      const wanted = new Map(changes.map(({ product, bought }) => [product, bought]));
      replaceList({
        ...list,
        products: productsOf(list).map((p) => (wanted.has(p) ? { ...p, bought: wanted.get(p) } : p)),
      });
      try {
        replaceList(await sendBought(list, changes));
      } catch {
        replaceList(list);
        saveError(() => setBought(list, changes));
      }
    },
    [replaceList, sendBought, saveError],
  );

  const toggleProduct = useCallback(
    (list, product) => setBought(list, [{ product, bought: !product.bought }]),
    [setBought],
  );

  const markAllBought = useCallback(
    (list) =>
      setBought(
        list,
        productsOf(list)
          .filter((p) => !p.bought)
          .map((product) => ({ product, bought: true })),
      ),
    [setBought],
  );

  const addProduct = useCallback(
    async (list, product) => {
      try {
        const created = await api.addProduct(list.id, { ...product, bought: false });
        const current = getList(list.id) ?? list;
        replaceList({ ...current, products: [...productsOf(current), created] });
        return created;
      } catch (error) {
        toast.error(saveErrorMessage(error, t("shopping.addProductError", "Couldn't add the product.")));
        throw error;
      }
    },
    [getList, replaceList, toast, t],
  );

  /** PATCH of a single product (shopping.manage) instead of PUT of the whole array. */
  const updateProduct = useCallback(
    async (list, product, changes) => {
      try {
        const updated = await api.updateProduct(list.id, product.id, changes);
        const current = getList(list.id) ?? list;
        replaceList({
          ...current,
          products: productsOf(current).map((p) => (p.id === product.id ? { ...p, ...changes, ...(updated ?? {}) } : p)),
        });
      } catch (error) {
        saveError(undefined, error);
        throw error;
      }
    },
    [getList, replaceList, saveError],
  );

  /** UX 4.1: product disappears at once, DELETE is sent when the Undo toast closes. */
  const removeProduct = useCallback(
    (list, product) => {
      const putBack = () => {
        const current = getList(list.id) ?? list;
        if (productsOf(current).some((p) => p.id === product.id)) return;
        replaceList({ ...current, products: [...productsOf(current), product] });
      };
      const current = getList(list.id) ?? list;
      replaceList({ ...current, products: productsOf(current).filter((p) => p.id !== product.id) });
      toast.show({
        message: t("shopping.product.deleted", "Deleted “{name}”.", { name: product.name }),
        action: { label: t("common.undo", "Undo"), onClick: putBack },
        onClose: (reason) => {
          if (reason === "action") return;
          api.removeProduct(list.id, product.id).catch(() => {
            putBack();
            toast.error(t("shopping.product.deleteError", "Couldn't delete the product."));
          });
        },
      });
    },
    [getList, replaceList, toast, t],
  );

  /**
   * Saves the order of the visible categories with a PATCH of `categoryOrder` only
   * (never a PUT of the products). Optimistic, and serialized per list: one PATCH
   * in flight at a time; moves made meanwhile show at once and the newest one
   * replaces any waiting one, so a late answer never overwrites a newer order.
   * On failure the order goes back to the last one the server confirmed and a
   * toast offers a retry of what the user last wanted.
   */
  const orderSync = useRef(new Map());
  const reorderCategories = useCallback(
    (list, nextOrder) => {
      const patchOrder = (categoryOrder) => {
        const current = getList(list.id) ?? list;
        replaceList({ ...current, categoryOrder });
      };
      const running = orderSync.current.get(list.id);
      if (running) {
        patchOrder(nextOrder);
        running.queued = nextOrder;
        return running.done;
      }
      const sync = {
        confirmed: getList(list.id)?.categoryOrder ?? list.categoryOrder ?? null,
        queued: null,
        done: null,
      };
      orderSync.current.set(list.id, sync);
      patchOrder(nextOrder);
      sync.done = (async () => {
        let sending = nextOrder;
        try {
          for (;;) {
            try {
              const updated = await api.updateListCategoryOrder(list.id, sending);
              sync.confirmed = Array.isArray(updated?.categoryOrder) ? updated.categoryOrder : sending;
            } catch {
              const wanted = sync.queued ?? sending;
              patchOrder(sync.confirmed);
              toast.error(t("shopping.category.moveError", "Couldn't save the category order."), {
                action: { label: t("common.retry", "Try again"), onClick: () => reorderCategories(list, wanted) },
              });
              return false;
            }
            if (!sync.queued) {
              patchOrder(sync.confirmed);
              return true;
            }
            sending = sync.queued;
            sync.queued = null;
          }
        } finally {
          orderSync.current.delete(list.id);
        }
      })();
      return sync.done;
    },
    [getList, replaceList, toast, t],
  );

  const share = useCallback(
    async (list, userId) => {
      replaceList(await api.shareList(list.id, userId));
    },
    [replaceList],
  );

  return {
    query,
    lists,
    createList: createMutation.mutateAsync,
    updateMeta,
    setStatus,
    deleteList,
    toggleProduct,
    markAllBought,
    addProduct,
    updateProduct,
    removeProduct,
    reorderCategories,
    share,
  };
}
