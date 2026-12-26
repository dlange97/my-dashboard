import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import type { ShoppingCategoryKey } from '../api/contract';
import { categoryKeyOf, categoryLabel, SHOPPING_CATEGORY_KEYS } from '../utils/shoppingCategories';
import { colors, borderRadius, fontSize, spacing } from '../theme';

interface Props {
  /** Selected category; null and "other" both mean "no category" (shown as "Other"). */
  value: ShoppingCategoryKey | null;
  onSelect: (key: ShoppingCategoryKey | null) => void;
  t: (key: string, fallback?: string) => string;
  locale?: string;
  /** Prefix of the accessibility label, e.g. "Category". */
  groupLabel: string;
}

/**
 * Touch picker of the 12 shopping categories as a wrapping row of radio chips.
 * The labels come only from the allowlist; "Other" selects null (canonical "no category").
 */
export default function CategoryPicker({ value, onSelect, t, locale, groupLabel }: Props) {
  const selected = value == null ? 'other' : categoryKeyOf(value);
  return (
    <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel={groupLabel}>
      {SHOPPING_CATEGORY_KEYS.map((key) => {
        const label = categoryLabel(key, t, locale);
        const isSelected = key === selected;
        return (
          <TouchableOpacity
            key={key}
            style={[styles.chip, isSelected && styles.chipSelected]}
            onPress={() => onSelect(key === 'other' ? null : key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: isSelected }}
            accessibilityLabel={label}
            testID={`category-option-${key}`}
          >
            <Text style={[styles.chipText, isSelected && styles.chipTextSelected]}>{label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  chipText: {
    fontSize: fontSize.sm,
    color: colors.text,
  },
  chipTextSelected: {
    color: colors.textInverse,
    fontWeight: '600',
  },
});
