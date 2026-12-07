export const TABLE_LIMITS = {
  maxNameLength: 100,
  minCapacity: 1,
  maxCapacity: 1000,
} as const;

export interface TableFormValues {
  name: string;
  capacity: string;
}

export type TableFormErrorCode = 'nameRequired' | 'nameMaxLength' | 'capacityInvalid';

export interface TableFormErrors {
  name?: TableFormErrorCode;
  capacity?: TableFormErrorCode;
}

export function validateTableForm(values: TableFormValues): TableFormErrors {
  const errors: TableFormErrors = {};
  const trimmedName = values.name.trim();

  if (!trimmedName) {
    errors.name = 'nameRequired';
  } else if (trimmedName.length > TABLE_LIMITS.maxNameLength) {
    errors.name = 'nameMaxLength';
  }

  const trimmedCapacity = values.capacity.trim();
  const parsedCapacity = Number(trimmedCapacity);
  if (
    trimmedCapacity === '' ||
    !Number.isInteger(parsedCapacity) ||
    parsedCapacity < TABLE_LIMITS.minCapacity ||
    parsedCapacity > TABLE_LIMITS.maxCapacity
  ) {
    errors.capacity = 'capacityInvalid';
  }

  return errors;
}
