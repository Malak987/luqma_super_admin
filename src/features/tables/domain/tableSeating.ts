import type { TranslationKey } from '../../../i18n/en';
import type { TableData } from '../api/table.types';

export type TableSeatingTier = 'chairs' | 'booth' | 'doubleBooth' | 'banquet';

export const TABLE_SEATING_TIERS: readonly TableSeatingTier[] = [
  'chairs',
  'booth',
  'doubleBooth',
  'banquet',
];

export const TABLE_TIER_LABEL_KEY: Record<TableSeatingTier, TranslationKey> = {
  chairs: 'tables.tierChairs',
  booth: 'tables.tierBooth',
  doubleBooth: 'tables.tierDoubleBooth',
  banquet: 'tables.tierBanquet',
};

export const TABLE_TIER_RANGE_KEY: Record<TableSeatingTier, TranslationKey> = {
  chairs: 'tables.tierRangeChairs',
  booth: 'tables.tierRangeBooth',
  doubleBooth: 'tables.tierRangeDoubleBooth',
  banquet: 'tables.tierRangeBanquet',
};

export const TABLE_TIER_SAMPLE_CAPACITY: Record<TableSeatingTier, number> = {
  chairs: 2,
  booth: 4,
  doubleBooth: 6,
  banquet: 8,
};

const TIER_ORDER: Record<TableSeatingTier, number> = {
  chairs: 0,
  booth: 1,
  doubleBooth: 2,
  banquet: 3,
};

/**
 * Resolves the top-down seating illustration tier from table capacity:
 * - 1–2 seats: bistro table + chairs
 * - 3–4 seats: rectangular table + booth sofa & chairs
 * - 5–6 seats: long table + two opposing sofas (double booth)
 * - 7+ seats: banquet table + two long sofas & end chairs
 */
export function getTableSeatingTier(capacity: number): TableSeatingTier {
  const normalized = Number.isFinite(capacity) ? Math.max(1, Math.floor(capacity)) : 1;
  if (normalized <= 2) {
    return 'chairs';
  }
  if (normalized <= 4) {
    return 'booth';
  }
  if (normalized <= 6) {
    return 'doubleBooth';
  }
  return 'banquet';
}

/**
 * Deterministically orders tables so chairs, booths, double booths, and banquets
 * never appear randomly mixed: tier ascending -> seat capacity ascending ->
 * natural numeric table name order.
 */
export function sortTablesBySeatingOrder(tables: readonly TableData[]): TableData[] {
  return [...tables].sort((a, b) => {
    const tierDiff =
      TIER_ORDER[getTableSeatingTier(a.capacity)] -
      TIER_ORDER[getTableSeatingTier(b.capacity)];
    if (tierDiff !== 0) {
      return tierDiff;
    }

    const capacityDiff = a.capacity - b.capacity;
    if (capacityDiff !== 0) {
      return capacityDiff;
    }

    const nameDiff = a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
    if (nameDiff !== 0) {
      return nameDiff;
    }

    return a.id.localeCompare(b.id);
  });
}

export interface TableSeatingGroup {
  tier: TableSeatingTier;
  tables: TableData[];
}

/**
 * Groups tables into ordered seating sections (`chairs` -> `booth` ->
 * `doubleBooth` -> `banquet`), omitting empty tiers while keeping each group
 * sorted by capacity and natural table name.
 */
export function groupTablesBySeatingTier(tables: readonly TableData[]): TableSeatingGroup[] {
  const sorted = sortTablesBySeatingOrder(tables);
  const buckets: Record<TableSeatingTier, TableData[]> = {
    chairs: [],
    booth: [],
    doubleBooth: [],
    banquet: [],
  };

  for (const table of sorted) {
    buckets[getTableSeatingTier(table.capacity)].push(table);
  }

  return TABLE_SEATING_TIERS.filter((tier) => buckets[tier].length > 0).map((tier) => ({
    tier,
    tables: buckets[tier],
  }));
}
