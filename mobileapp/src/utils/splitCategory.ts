export const SPLIT_CATEGORIES: readonly string[] = [
  "Food & Dining",
  "Travel",
  "Accommodation",
  "Shopping",
  "Entertainment",
  "Transportation",
  "Rent & Utilities",
  "Events",
  "Other",
];

/** Values saved by earlier app versions. */
const LEGACY: Record<string, string> = {
  Rent: "Rent & Utilities",
  Utilities: "Rent & Utilities",
};

export function normalizeCategory(value: string | null | undefined): string {
  const name = value?.trim();
  if (!name) return "Other";
  return LEGACY[name] ?? name;
}

/** `null` means no filter. */
export function filterByCategory<T extends { category: string }>(
  splits: T[],
  category: string | null
): T[] {
  if (!category) return splits;
  return splits.filter((s) => normalizeCategory(s.category) === category);
}
