import type { DeliveryDriverData } from '../api/deliveryDriver.types';

export type DeliveryDriverGroupKey = 'active' | 'inactive';

export interface DeliveryDriverGroup {
  key: DeliveryDriverGroupKey;
  drivers: DeliveryDriverData[];
}

/**
 * Deterministically orders delivery drivers so active on-duty drivers appear
 * first, followed by inactive drivers, each sorted by natural numeric name order.
 */
export function sortDeliveryDrivers(
  drivers: readonly DeliveryDriverData[],
): DeliveryDriverData[] {
  return [...drivers].sort((a, b) => {
    if (a.isActive !== b.isActive) {
      return a.isActive ? -1 : 1;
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

/**
 * Groups drivers into ordered `active` and `inactive` sections, omitting empty
 * sections while keeping each section sorted by natural driver name.
 */
export function groupDeliveryDriversByStatus(
  drivers: readonly DeliveryDriverData[],
): DeliveryDriverGroup[] {
  const sorted = sortDeliveryDrivers(drivers);
  const active: DeliveryDriverData[] = [];
  const inactive: DeliveryDriverData[] = [];

  for (const driver of sorted) {
    if (driver.isActive) {
      active.push(driver);
    } else {
      inactive.push(driver);
    }
  }

  const groups: DeliveryDriverGroup[] = [];
  if (active.length > 0) {
    groups.push({ key: 'active', drivers: active });
  }
  if (inactive.length > 0) {
    groups.push({ key: 'inactive', drivers: inactive });
  }
  return groups;
}
