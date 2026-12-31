import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  Alert,
  Modal,
  RefreshControl,
  AccessibilityInfo,
} from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from '../context/TranslationContext';
import api from '../api/api';
import type { ShoppingCategoryKey } from '../api/contract';
import { apiErrorMessage } from '../api/errors';
import { SHOPPING_MANAGE } from '../auth/permissions';
import { Button } from '../components/ui';
import CategoryPicker from '../components/CategoryPicker';
import { useCategorySuggestion } from '../hooks/useCategorySuggestion';
import {
  categoryKeyOf,
  categoryLabel,
  categoryToWrite,
  groupProductsByCategory,
  localized,
  moveCategory,
} from '../utils/shoppingCategories';
import { colors, borderRadius, fontSize, spacing } from '../theme';
import type { ShoppingList, ShoppingListProduct } from '../types';
import { useLiveResource } from '../live/useLiveResource';
import { LIVE } from '../live/invalidate';

function replaceProduct(
  list: ShoppingList | null,
  productId: string,
  patch: Partial<ShoppingListProduct>,
): ShoppingList | null {
  if (!list) return list;
  return {
    ...list,
    products: list.products.map((p) => (p.id === productId ? { ...p, ...patch } : p)),
  };
}

export default function ShoppingDetailScreen() {
  const route = useRoute<any>();
  const { t, locale } = useTranslation();
  const { hasPermission } = useAuth();
  // K8: ticking products off needs only shopping.view (the screen is behind it);
  // adding, editing, removing products and moving categories needs shopping.manage.
  const canManage = hasPermission(SHOPPING_MANAGE);
  const listId: string = route.params?.listId;
  const tr = (key: string, en: string, pl: string) => t(key, localized(locale, en, pl));

  // L0: "Loading" on the first load only; later refreshes keep the list, rows and the open form (useLiveResource)
  const resource = useLiveResource<ShoppingList | null>({
    keys: [LIVE.shoppingLists, LIVE.shoppingList(String(listId))],
    identity: String(listId),
    fetch: async () => ((await api.getLists()) ?? []).find((l) => String(l.id) === String(listId)) ?? null,
  });
  const list = resource.data ?? null;
  const { mutate, refreshing, refresh: handleRefresh } = resource;
  const setList = useCallback(
    (update: (prev: ShoppingList | null) => ShoppingList | null) => mutate((prev) => update(prev ?? null)),
    [mutate],
  );
  const loading = resource.initialLoading;
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [orderSaving, setOrderSaving] = useState(false);
  // Products whose category PATCH is in flight: a second change waits for the first (no mixed rollbacks).
  const categorySaving = useRef(new Set<ShoppingListProduct['id']>());

  // Add product
  const [showForm, setShowForm] = useState(false);
  const [productName, setProductName] = useState('');
  const [productQty, setProductQty] = useState('');
  // A manual choice (also "Other") always wins over the hint.
  const [manualCategory, setManualCategory] = useState<{ value: ShoppingCategoryKey | null } | null>(null);
  // Edit the category of an existing product
  const [editing, setEditing] = useState<ShoppingListProduct | null>(null);

  // Hints only for users who can add products, and only while the form is open.
  const { suggestion, problem } = useCategorySuggestion(productName, canManage && showForm);
  const hinted = manualCategory === null && suggestion !== null;
  const formCategory: ShoppingCategoryKey | null = manualCategory ? manualCategory.value : suggestion;


  // What the name field holds now (a failed save must not overwrite the next product).
  const typedName = useRef('');
  typedName.current = productName;

  const resetForm = () => {
    typedName.current = '';
    setProductName('');
    setProductQty('');
    setManualCategory(null);
    setShowForm(false);
  };

  /** K8: PATCH …/products/{id}/bought, optimistic with rollback. */
  const toggleBought = async (product: ShoppingListProduct) => {
    if (!list || pending[product.id]) return;
    const next = !product.bought;
    setPending((p) => ({ ...p, [product.id]: true }));
    setList((prev) => replaceProduct(prev, product.id, { bought: next }));
    try {
      const saved = await api.setProductBought(list.id, product.id, next);
      setList((prev) => replaceProduct(prev, product.id, { bought: saved?.bought ?? next }));
    } catch (err: unknown) {
      setList((prev) => replaceProduct(prev, product.id, { bought: product.bought }));
      Alert.alert(
        t('common.error', 'Error'),
        apiErrorMessage(err, t('shopping.product.toggleError', "Couldn't update the product.")),
      );
    } finally {
      setPending((p) => {
        const rest = { ...p };
        delete rest[product.id];
        return rest;
      });
    }
  };

  const addProduct = async () => {
    if (!productName.trim() || !list) return;
    const qty = Number.parseInt(productQty, 10);
    const draft = { productName, productQty, manualCategory };
    // Emptied before the answer, so that the answer cannot wipe what is typed in the meantime.
    resetForm();
    try {
      const created = await api.addProduct(list.id, {
        name: draft.productName.trim(),
        ...(Number.isFinite(qty) && qty > 0 ? { qty } : {}),
        // The server never fills the category in: send the key or an explicit null.
        category: categoryToWrite(formCategory),
      });
      setList((prev) => (prev ? { ...prev, products: [...prev.products, created] } : prev));
    } catch (err: unknown) {
      if (!typedName.current.trim()) {
        setProductName(draft.productName);
        setProductQty(draft.productQty);
        setManualCategory(draft.manualCategory);
        setShowForm(true);
      }
      Alert.alert(
        t('common.error', 'Error'),
        `${draft.productName.trim()}: ${apiErrorMessage(err, t('shopping.product.addError', "Couldn't add the product."))}`,
      );
    }
  };

  /** PATCH …/products/{id}: only the category, optimistic with rollback. */
  const changeCategory = async (product: ShoppingListProduct, key: ShoppingCategoryKey | null) => {
    setEditing(null);
    if (!list || categorySaving.current.has(product.id)) return;
    const next = categoryToWrite(key);
    if (next === categoryToWrite(categoryKeyOf(product.category))) return;
    categorySaving.current.add(product.id);
    setList((prev) => replaceProduct(prev, product.id, { category: next }));
    try {
      await api.updateProduct(list.id, product.id, { category: next });
    } catch (err: unknown) {
      setList((prev) => replaceProduct(prev, product.id, { category: product.category }));
      Alert.alert(
        t('common.error', 'Error'),
        apiErrorMessage(err, tr('shopping.product.updateError', "Couldn't update the product.", 'Nie udało się zaktualizować produktu.')),
      );
    } finally {
      categorySaving.current.delete(product.id);
    }
  };

  const removeProduct = (product: ShoppingListProduct) => {
    if (!list) return;
    Alert.alert(
      t('common.confirmDelete', 'Delete'),
      t('shopping.confirmDeleteProduct', 'Remove this product?'),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('common.delete', 'Delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              await api.removeProduct(list.id, product.id);
              setList((prev) =>
                prev
                  ? { ...prev, products: prev.products.filter((p) => p.id !== product.id) }
                  : prev,
              );
            } catch (err: unknown) {
              Alert.alert(
                t('common.error', 'Error'),
                apiErrorMessage(err, t('shopping.product.deleteError', "Couldn't remove the product.")),
              );
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.statusText}>{t('common.loading', 'Loading…')}</Text>
      </View>
    );
  }

  if (!list) {
    return (
      <View style={styles.center}>
        <Text style={styles.statusText}>{t('shopping.notFound', 'List not found')}</Text>
      </View>
    );
  }

  const products = list.products ?? [];
  const sections = groupProductsByCategory(products, list.categoryOrder);
  const visibleKeys = sections.map((s) => s.key);

  /** Moves a category group one place; optimistic, rolled back with a message when saving fails. */
  const moveSection = async (key: ShoppingCategoryKey, direction: -1 | 1) => {
    if (!canManage || orderSaving) return;
    const next = moveCategory(list.categoryOrder, visibleKeys, key, direction);
    if (!next) return;
    const previous = list.categoryOrder ?? null;
    const nextVisible = groupProductsByCategory(products, next).map((s) => s.key);
    setList((prev) => (prev ? { ...prev, categoryOrder: next } : prev));
    setOrderSaving(true);
    AccessibilityInfo.announceForAccessibility(
      tr('shopping.category.moved', 'Category {name} moved to position {position} of {total}', 'Kategoria {name} przesunięta na pozycję {position} z {total}')
        .replace('{name}', categoryLabel(key, t, locale))
        .replace('{position}', String(nextVisible.indexOf(key) + 1))
        .replace('{total}', String(nextVisible.length)),
    );
    try {
      await api.updateListCategoryOrder(list.id, next);
    } catch (err: unknown) {
      setList((prev) => (prev ? { ...prev, categoryOrder: previous } : prev));
      Alert.alert(
        t('common.error', 'Error'),
        apiErrorMessage(err, tr('shopping.category.moveError', "Couldn't change the category order.", 'Nie udało się zmienić kolejności kategorii.')),
      );
    } finally {
      setOrderSaving(false);
    }
  };

  const suggestedLabel = tr('shopping.category.suggested', 'Suggestion', 'Podpowiedź');

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>{list.name}</Text>
        {canManage && (
          <TouchableOpacity
            onPress={() => (showForm ? resetForm() : setShowForm(true))}
            accessibilityRole="button"
            accessibilityLabel={t('shopping.addProduct', 'Add')}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Text style={styles.addBtn}>+</Text>
          </TouchableOpacity>
        )}
      </View>

      {canManage && showForm && (
        <View style={styles.form}>
          <TextInput
            style={styles.input}
            placeholder={t('shopping.productName', 'Product name')}
            placeholderTextColor={colors.textMuted}
            value={productName}
            onChangeText={setProductName}
            maxLength={100}
            autoFocus
          />
          <TextInput
            style={styles.input}
            placeholder={t('shopping.quantity', 'Quantity')}
            placeholderTextColor={colors.textMuted}
            value={productQty}
            onChangeText={setProductQty}
            keyboardType="numeric"
          />
          <Text style={styles.formLabel}>{tr('shopping.category.label', 'Category', 'Kategoria')}</Text>
          {hinted && (
            <Text style={styles.hintBadge} testID="category-suggested">
              {suggestedLabel}: {categoryLabel(suggestion, t, locale)}
            </Text>
          )}
          {problem && manualCategory === null && (
            <Text style={styles.hintMuted} accessibilityLiveRegion="polite" testID="category-suggest-problem">
              {problem === 'rate_limited'
                ? tr('shopping.category.suggestBusy', 'Suggestions are paused for a moment. Pick a category yourself.', 'Podpowiedzi są chwilowo wstrzymane. Wybierz kategorię sam.')
                : tr('shopping.category.suggestUnavailable', 'No suggestion available. Pick a category yourself.', 'Brak podpowiedzi. Wybierz kategorię sam.')}
            </Text>
          )}
          <CategoryPicker
            value={formCategory}
            onSelect={(key) => setManualCategory({ value: key })}
            t={t}
            locale={locale}
            groupLabel={tr('shopping.category.label', 'Category', 'Kategoria')}
          />
          <View style={styles.formActions}>
            <Button title={t('common.cancel', 'Cancel')} variant="secondary" size="sm" onPress={resetForm} />
            <Button title={t('shopping.addProduct', 'Add')} size="sm" onPress={addProduct} />
          </View>
        </View>
      )}

      <SectionList
        sections={sections}
        keyExtractor={(item) => String(item.id)}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        renderSectionHeader={({ section }) => {
          const label = categoryLabel(section.key, t, locale);
          const index = visibleKeys.indexOf(section.key);
          const upLabel = tr('shopping.category.moveUp', 'Move category {name} up', 'Przesuń kategorię {name} w górę').replace('{name}', label);
          const downLabel = tr('shopping.category.moveDown', 'Move category {name} down', 'Przesuń kategorię {name} w dół').replace('{name}', label);
          return (
            <View style={styles.sectionHeader} testID={`category-section-${section.key}`}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                {label} ({section.data.length})
              </Text>
              {canManage && (
                <View style={styles.sectionActions}>
                  <TouchableOpacity
                    style={styles.moveBtn}
                    onPress={() => moveSection(section.key, -1)}
                    disabled={index <= 0 || orderSaving}
                    accessibilityRole="button"
                    accessibilityLabel={upLabel}
                    accessibilityState={{ disabled: index <= 0 || orderSaving }}
                    hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                    testID={`category-up-${section.key}`}
                  >
                    <Text style={[styles.moveText, (index <= 0 || orderSaving) && styles.moveTextDisabled]}>▲</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.moveBtn}
                    onPress={() => moveSection(section.key, 1)}
                    disabled={index >= visibleKeys.length - 1 || orderSaving}
                    accessibilityRole="button"
                    accessibilityLabel={downLabel}
                    accessibilityState={{ disabled: index >= visibleKeys.length - 1 || orderSaving }}
                    hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                    testID={`category-down-${section.key}`}
                  >
                    <Text style={[styles.moveText, (index >= visibleKeys.length - 1 || orderSaving) && styles.moveTextDisabled]}>▼</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        }}
        renderItem={({ item }) => (
          <View style={styles.productRow}>
            <TouchableOpacity
              style={styles.productToggle}
              onPress={() => toggleBought(item)}
              disabled={!!pending[item.id]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.bought, disabled: !!pending[item.id] }}
              accessibilityLabel={item.name}
              testID={`product-toggle-${item.id}`}
            >
              <Text style={[styles.productName, item.bought && styles.productChecked]}>
                {item.bought ? '☑' : '☐'} {item.name}
              </Text>
            </TouchableOpacity>
            {item.qty != null && (
              <Text style={styles.productQty}>
                {item.qty}
                {item.weight ? ` · ${item.weight}` : ''}
              </Text>
            )}
            {canManage && (
              <TouchableOpacity
                onPress={() => setEditing(item)}
                accessibilityRole="button"
                accessibilityLabel={`${tr('shopping.category.change', 'Change category', 'Zmień kategorię')}: ${item.name}`}
                hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                testID={`product-category-${item.id}`}
              >
                <Text style={styles.productCategory}>{categoryLabel(item.category, t, locale)} ▾</Text>
              </TouchableOpacity>
            )}
            {canManage && (
              <TouchableOpacity
                onPress={() => removeProduct(item)}
                accessibilityRole="button"
                accessibilityLabel={t('common.delete', 'Delete')}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={styles.deleteIcon}>🗑</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        ListEmptyComponent={
          <Text style={styles.statusText}>{t('shopping.emptyProducts', 'No products yet')}</Text>
        }
      />

      <Modal visible={canManage && editing !== null} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>
              {tr('shopping.category.change', 'Change category', 'Zmień kategorię')}
            </Text>
            <Text style={styles.sheetSub}>{editing?.name}</Text>
            {editing && (
              <CategoryPicker
                value={categoryKeyOf(editing.category)}
                onSelect={(key) => void changeCategory(editing, key)}
                t={t}
                locale={locale}
                groupLabel={tr('shopping.category.label', 'Category', 'Kategoria')}
              />
            )}
            <Button title={t('common.cancel', 'Cancel')} variant="secondary" size="sm" onPress={() => setEditing(null)} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontSize: fontSize.xl,
    fontWeight: '700',
    color: colors.text,
    flex: 1,
  },
  addBtn: {
    fontSize: 28,
    color: colors.primary,
    fontWeight: '700',
  },
  form: {
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.md,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  formLabel: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  hintBadge: {
    alignSelf: 'flex-start',
    fontSize: fontSize.xs,
    color: colors.info,
    backgroundColor: '#f0f9ff',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: borderRadius.sm,
    overflow: 'hidden',
    marginBottom: spacing.xs,
  },
  hintMuted: {
    fontSize: fontSize.xs,
    color: colors.textMuted,
    marginBottom: spacing.xs,
  },
  formActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  sectionTitle: {
    flex: 1,
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  sectionActions: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  moveBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveText: {
    fontSize: fontSize.md,
    color: colors.primary,
  },
  moveTextDisabled: {
    color: colors.textMuted,
  },
  productRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    gap: spacing.sm,
  },
  productToggle: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  productName: {
    flex: 1,
    fontSize: fontSize.md,
    color: colors.text,
  },
  productChecked: {
    textDecorationLine: 'line-through',
    color: colors.textMuted,
  },
  productQty: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
  },
  productCategory: {
    fontSize: fontSize.xs,
    color: colors.info,
    backgroundColor: '#f0f9ff',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: borderRadius.sm,
    overflow: 'hidden',
  },
  deleteIcon: {
    fontSize: 16,
  },
  statusText: {
    textAlign: 'center',
    color: colors.textMuted,
    paddingVertical: spacing.xxl,
    fontSize: fontSize.md,
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  sheet: {
    backgroundColor: colors.surface,
    padding: spacing.lg,
    borderTopLeftRadius: borderRadius.lg,
    borderTopRightRadius: borderRadius.lg,
  },
  sheetTitle: {
    fontSize: fontSize.lg,
    fontWeight: '700',
    color: colors.text,
  },
  sheetSub: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
});
