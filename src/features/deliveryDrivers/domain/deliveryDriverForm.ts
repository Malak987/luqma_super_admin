export const DELIVERY_DRIVER_LIMITS = {
  maxNameLength: 100,
  minPhoneLength: 6,
  maxPhoneLength: 30,
  maxMotorcycleLength: 50,
} as const;

const PHONE_PATTERN = /^[+\d\s()-]{6,30}$/;

export interface DeliveryDriverFormValues {
  name: string;
  phoneNumber: string;
  motorcycleNumber: string;
}

export type DeliveryDriverFormErrorCode =
  | 'nameRequired'
  | 'nameMaxLength'
  | 'phoneRequired'
  | 'phoneInvalid'
  | 'motorcycleRequired'
  | 'motorcycleMaxLength';

export interface DeliveryDriverFormErrors {
  name?: DeliveryDriverFormErrorCode;
  phoneNumber?: DeliveryDriverFormErrorCode;
  motorcycleNumber?: DeliveryDriverFormErrorCode;
}

export function validateDeliveryDriverForm(
  values: DeliveryDriverFormValues,
): DeliveryDriverFormErrors {
  const errors: DeliveryDriverFormErrors = {};

  const trimmedName = values.name.trim();
  if (!trimmedName) {
    errors.name = 'nameRequired';
  } else if (trimmedName.length > DELIVERY_DRIVER_LIMITS.maxNameLength) {
    errors.name = 'nameMaxLength';
  }

  const trimmedPhone = values.phoneNumber.trim();
  if (!trimmedPhone) {
    errors.phoneNumber = 'phoneRequired';
  } else if (!PHONE_PATTERN.test(trimmedPhone)) {
    errors.phoneNumber = 'phoneInvalid';
  }

  const trimmedMotorcycle = values.motorcycleNumber.trim();
  if (!trimmedMotorcycle) {
    errors.motorcycleNumber = 'motorcycleRequired';
  } else if (trimmedMotorcycle.length > DELIVERY_DRIVER_LIMITS.maxMotorcycleLength) {
    errors.motorcycleNumber = 'motorcycleMaxLength';
  }

  return errors;
}
