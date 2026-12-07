import { resolveAssetUrl } from '../../../lib/api/media';
import { MENU_ITEM_LIMITS } from '../api/menuItem.api';
import type { MenuItemData, MenuItemInput } from '../api/menuItem.types';

export interface OptionRowDraft {
  key: string;
  nameAr: string;
  nameEn: string;
  price: string;
}

export interface AddonRowDraft {
  key: string;
  nameAr: string;
  nameEn: string;
  price: string;
  imageUrl: string;
}

export interface MenuItemFormValues {
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  price: string;
  compareAtPrice: string;
  imageUrl: string;
  isSoldByWeight: boolean;
  weightMin: string;
  weightMax: string;
  weightStep: string;
  isActive: boolean;
  options: OptionRowDraft[];
  addons: AddonRowDraft[];
}

export type MenuItemFieldErrorCode =
  | 'nameArRequired'
  | 'nameArMaxLength'
  | 'nameEnRequired'
  | 'nameEnMaxLength'
  | 'descriptionMaxLength'
  | 'priceInvalid'
  | 'compareAtPriceInvalid'
  | 'imageUrlInvalid'
  | 'weightMinInvalid'
  | 'weightMaxInvalid'
  | 'weightStepInvalid'
  | 'optionsLimit'
  | 'optionsInvalid'
  | 'addonsLimit'
  | 'addonsInvalid';

export interface MenuItemFormErrors {
  nameAr?: MenuItemFieldErrorCode;
  nameEn?: MenuItemFieldErrorCode;
  descriptionAr?: MenuItemFieldErrorCode;
  descriptionEn?: MenuItemFieldErrorCode;
  price?: MenuItemFieldErrorCode;
  compareAtPrice?: MenuItemFieldErrorCode;
  imageUrl?: MenuItemFieldErrorCode;
  weightMin?: MenuItemFieldErrorCode;
  weightMax?: MenuItemFieldErrorCode;
  weightStep?: MenuItemFieldErrorCode;
  options?: MenuItemFieldErrorCode;
  addons?: MenuItemFieldErrorCode;
}

export function createEmptyOptionRow(key: string): OptionRowDraft {
  return { key, nameAr: '', nameEn: '', price: '' };
}

export function createEmptyAddonRow(key: string): AddonRowDraft {
  return { key, nameAr: '', nameEn: '', price: '', imageUrl: '' };
}

export function createMenuItemFormValues(item?: MenuItemData | null): MenuItemFormValues {
  if (!item) {
    return {
      nameAr: '',
      nameEn: '',
      descriptionAr: '',
      descriptionEn: '',
      price: '',
      compareAtPrice: '',
      imageUrl: '',
      isSoldByWeight: false,
      weightMin: '',
      weightMax: '',
      weightStep: '',
      isActive: true,
      options: [],
      addons: [],
    };
  }

  return {
    nameAr: item.nameAr,
    nameEn: item.nameEn,
    descriptionAr: item.descriptionAr ?? '',
    descriptionEn: item.descriptionEn ?? '',
    price: String(item.price),
    compareAtPrice: item.compareAtPrice !== null ? String(item.compareAtPrice) : '',
    imageUrl: item.imageUrl ?? '',
    isSoldByWeight: item.isSoldByWeight,
    weightMin: item.weight ? String(item.weight.min) : '',
    weightMax: item.weight ? String(item.weight.max) : '',
    weightStep: item.weight ? String(item.weight.step) : '',
    isActive: item.isActive,
    options: item.options.map((opt, idx) => ({
      key: opt.id || `opt-${idx}`,
      nameAr: opt.nameAr,
      nameEn: opt.nameEn,
      price: String(opt.price),
    })),
    addons: item.addons.map((addon, idx) => ({
      key: addon.id || `addon-${idx}`,
      nameAr: addon.nameAr,
      nameEn: addon.nameEn,
      price: String(addon.price),
      imageUrl: addon.imageUrl ?? '',
    })),
  };
}

function isValidOptionalUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return true;
  }
  return trimmed.length <= MENU_ITEM_LIMITS.maxImageUrlLength && resolveAssetUrl(trimmed) !== null;
}

export function validateMenuItemForm(values: MenuItemFormValues): MenuItemFormErrors {
  const errors: MenuItemFormErrors = {};

  const nameAr = values.nameAr.trim();
  if (!nameAr) {
    errors.nameAr = 'nameArRequired';
  } else if (nameAr.length > MENU_ITEM_LIMITS.maxNameLength) {
    errors.nameAr = 'nameArMaxLength';
  }

  const nameEn = values.nameEn.trim();
  if (!nameEn) {
    errors.nameEn = 'nameEnRequired';
  } else if (nameEn.length > MENU_ITEM_LIMITS.maxNameLength) {
    errors.nameEn = 'nameEnMaxLength';
  }

  if (values.descriptionAr.trim().length > MENU_ITEM_LIMITS.maxDescriptionLength) {
    errors.descriptionAr = 'descriptionMaxLength';
  }
  if (values.descriptionEn.trim().length > MENU_ITEM_LIMITS.maxDescriptionLength) {
    errors.descriptionEn = 'descriptionMaxLength';
  }

  const parsedPrice = Number(values.price.trim());
  if (!values.price.trim() || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    errors.price = 'priceInvalid';
  }

  const compareAtText = values.compareAtPrice.trim();
  if (compareAtText !== '') {
    const parsedCompare = Number(compareAtText);
    if (!Number.isFinite(parsedCompare) || parsedCompare <= 0) {
      errors.compareAtPrice = 'compareAtPriceInvalid';
    }
  }

  if (!isValidOptionalUrl(values.imageUrl)) {
    errors.imageUrl = 'imageUrlInvalid';
  }

  if (values.isSoldByWeight) {
    const min = Number(values.weightMin.trim());
    const max = Number(values.weightMax.trim());
    const step = Number(values.weightStep.trim());

    if (!values.weightMin.trim() || !Number.isFinite(min) || min < 0) {
      errors.weightMin = 'weightMinInvalid';
    }
    if (
      !values.weightMax.trim() ||
      !Number.isFinite(max) ||
      (!errors.weightMin && max <= min) ||
      max <= 0
    ) {
      errors.weightMax = 'weightMaxInvalid';
    }
    if (!values.weightStep.trim() || !Number.isFinite(step) || step <= 0) {
      errors.weightStep = 'weightStepInvalid';
    }
  }

  if (values.options.length > MENU_ITEM_LIMITS.maxOptions) {
    errors.options = 'optionsLimit';
  } else {
    const invalidOption = values.options.some((opt) => {
      const p = Number(opt.price.trim());
      return (
        !opt.nameAr.trim() ||
        opt.nameAr.trim().length > MENU_ITEM_LIMITS.maxOptionNameLength ||
        !opt.nameEn.trim() ||
        opt.nameEn.trim().length > MENU_ITEM_LIMITS.maxOptionNameLength ||
        !opt.price.trim() ||
        !Number.isFinite(p) ||
        p < 0
      );
    });
    if (invalidOption) {
      errors.options = 'optionsInvalid';
    }
  }

  if (values.addons.length > MENU_ITEM_LIMITS.maxAddons) {
    errors.addons = 'addonsLimit';
  } else {
    const invalidAddon = values.addons.some((addon) => {
      const p = Number(addon.price.trim());
      return (
        !addon.nameAr.trim() ||
        addon.nameAr.trim().length > MENU_ITEM_LIMITS.maxOptionNameLength ||
        !addon.nameEn.trim() ||
        addon.nameEn.trim().length > MENU_ITEM_LIMITS.maxOptionNameLength ||
        !addon.price.trim() ||
        !Number.isFinite(p) ||
        p < 0 ||
        !isValidOptionalUrl(addon.imageUrl)
      );
    });
    if (invalidAddon) {
      errors.addons = 'addonsInvalid';
    }
  }

  return errors;
}

export function toMenuItemInput(values: MenuItemFormValues): MenuItemInput {
  const compareAtText = values.compareAtPrice.trim();
  const imageText = values.imageUrl.trim();

  return {
    nameAr: values.nameAr.trim(),
    nameEn: values.nameEn.trim(),
    descriptionAr: values.descriptionAr.trim() || null,
    descriptionEn: values.descriptionEn.trim() || null,
    price: Number(values.price.trim()),
    compareAtPrice: compareAtText === '' ? null : Number(compareAtText),
    imageUrl: imageText === '' ? null : imageText,
    isSoldByWeight: values.isSoldByWeight,
    weightMin: values.isSoldByWeight ? Number(values.weightMin.trim()) : null,
    weightMax: values.isSoldByWeight ? Number(values.weightMax.trim()) : null,
    weightStep: values.isSoldByWeight ? Number(values.weightStep.trim()) : null,
    isActive: values.isActive,
    options: values.options.map((opt) => ({
      nameAr: opt.nameAr.trim(),
      nameEn: opt.nameEn.trim(),
      price: Number(opt.price.trim()),
    })),
    addons: values.addons.map((addon) => ({
      nameAr: addon.nameAr.trim(),
      nameEn: addon.nameEn.trim(),
      price: Number(addon.price.trim()),
      imageUrl: addon.imageUrl.trim() || null,
    })),
  };
}
