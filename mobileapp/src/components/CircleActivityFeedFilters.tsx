import React from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import {
  ACTIVITY_FEED_FILTER_OPTIONS,
  ActivityFeedFilter,
  ActivitySelectionMode,
} from "../types/circle";

interface CircleActivityFeedFiltersProps {
  selectedFilters: ActivityFeedFilter[];
  selectionMode?: ActivitySelectionMode;
  onToggleFilter: (filter: ActivityFeedFilter) => void;
  onRemoveFilter: (filter: ActivityFeedFilter) => void;
  onClearAll: () => void;
}

export function CircleActivityFeedFilters({
  selectedFilters,
  selectionMode = "multi",
  onToggleFilter,
  onRemoveFilter,
  onClearAll,
}: CircleActivityFeedFiltersProps) {
  const hasActiveFilters = selectedFilters.length > 0;

  return (
    <View style={styles.container} testID="circle-activity-filters">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsScroll}
      >
        {/* "All" chip acts as quick reset */}
        <TouchableOpacity
          style={[styles.chip, !hasActiveFilters && styles.chipActive]}
          onPress={onClearAll}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityState={{ selected: !hasActiveFilters }}
          testID="filter-chip-all"
        >
          <Text
            style={[
              styles.chipText,
              !hasActiveFilters && styles.chipTextActive,
            ]}
          >
            All
          </Text>
        </TouchableOpacity>

        {ACTIVITY_FEED_FILTER_OPTIONS.map((option) => {
          const isSelected = selectedFilters.includes(option.value);
          return (
            <TouchableOpacity
              key={option.value}
              style={[styles.chip, isSelected && styles.chipActive]}
              onPress={() => onToggleFilter(option.value)}
              activeOpacity={0.8}
              accessibilityRole={
                selectionMode === "single" ? "radio" : "checkbox"
              }
              accessibilityState={{
                checked: isSelected,
                selected: isSelected,
              }}
              accessibilityLabel={`Filter by ${option.label}`}
              testID={`filter-chip-${option.value}`}
            >
              <Text
                style={[styles.chipText, isSelected && styles.chipTextActive]}
              >
                {option.label}
              </Text>
              {isSelected ? (
                <Ionicons
                  name="checkmark-circle"
                  size={15}
                  color={COLORS.secondary}
                  style={styles.selectedIcon}
                />
              ) : null}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Active filter pills with individual remove controls + Clear all */}
      {hasActiveFilters ? (
        <View style={styles.activeSummaryRow}>
          <View style={styles.activePillsWrap}>
            {selectedFilters.map((filter) => {
              const option = ACTIVITY_FEED_FILTER_OPTIONS.find(
                (item) => item.value === filter
              );
              const label = option?.label ?? filter;
              return (
                <View key={filter} style={styles.activePill}>
                  <Text style={styles.activePillText}>{label}</Text>
                  <TouchableOpacity
                    onPress={() => onRemoveFilter(filter)}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${label} filter`}
                    testID={`remove-filter-${filter}`}
                  >
                    <Ionicons
                      name="close-circle"
                      size={15}
                      color={COLORS.primary}
                    />
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>

          <TouchableOpacity
            onPress={onClearAll}
            style={styles.clearAllBtn}
            accessibilityRole="button"
            accessibilityLabel="Clear all filters"
            testID="clear-all-filters-button"
          >
            <Text style={styles.clearAllText}>Clear all</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
    paddingVertical: 6,
  },
  chipsScroll: {
    paddingHorizontal: 20,
    gap: 8,
    alignItems: "center",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 100,
    borderWidth: 1.5,
    borderColor: "#E5E7EB",
    backgroundColor: COLORS.white,
  },
  chipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  chipText: {
    fontSize: 13,
    fontFamily: "Outfit_500Medium",
    color: COLORS.darkGray,
  },
  chipTextActive: {
    color: COLORS.secondary,
    fontFamily: "Outfit_600SemiBold",
  },
  selectedIcon: {
    marginLeft: 6,
  },
  activeSummaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    gap: 10,
  },
  activePillsWrap: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  activePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#E6F4F1",
    borderRadius: 100,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  activePillText: {
    fontSize: 12,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
  },
  clearAllBtn: {
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  clearAllText: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: "#DC2626",
  },
});
