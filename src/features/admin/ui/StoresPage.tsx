import { useCallback, useEffect, useMemo, useState } from 'react';
import { SafeImage } from '../../../components/ui/SafeImage';
import { useSilentRefresh } from '../../../lib/hooks';
import { appCache } from '../../../lib/cache/swrCache';
import { cacheKeys, TTL } from '../../../lib/cache/policies';
import { Building2, ImagePlus, MapPin, Plus, RefreshCw, Search, Star } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { formatCurrency, formatNumber, formatRating, formatShortDate } from '../../../lib/format';
import { orderStatusMeta } from '../../../lib/status';
import { HorizontalBars } from '../../../components/charts/HorizontalBars';
import { StatusBadge } from '../../../components/ui/Primitives';
import { resolveAssetUrl } from '../../../lib/api/media';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input, Select, Textarea } from '../../../components/ui/Field';
import { StoreLocationPickerDialog } from '../../store/ui/StoreLocationPickerDialog';
import { EmptyState, PageHeader } from '../../../components/ui/Panel';
import { SearchBox } from '../../../components/ui/SearchBox';
import { SegmentedControl, Switch } from '../../../components/ui/Primitives';
import {
  createDeliveryDriver,
  createMenuCategory,
  createMenuItem,
  createStore,
  createTable,
  getAllStores,
  getCuisines,
  getMainCategories,
  getMenuItemsByCategory,
  getPlatformOrders,
  getStoreAdvertisements,
  getStoreByIdAdmin,
  getStoreRatingsAdmin,
  getStoreResource,
  setStoreActive,
  setStoreResourceActive,
  updateDeliveryDriver,
  updateMenuCategory,
  updateMenuItem,
  updateStore,
  updateTable,
  uploadMenuItemIcon,
  uploadStoreIcon,
  type StoreResourceKind,
} from '../api/admin.api';
import {
  adDisplayStatus,
  storeDisplayName,
  type AdminAd,
  type AdminStore,
  type CatalogEntry,
  type NamedEntry,
  type PlatformOrder,
  type StoreRatings,
} from '../domain/admin';
import { itemSalesName, storeSalesSummary, topOrderedItems } from '../domain/analytics';
import styles from './Admin.module.css';

type Filter = 'all' | 'active' | 'inactive' | 'open';
type Tab = 'info' | 'sales' | 'ratings' | 'menu-categories' | 'menu-items' | 'drivers' | 'tables' | 'ads';

const EMPTY_FORM = {
  nameAr: '',
  nameEn: '',
  phoneNumber: '',
  address: '',
  descriptionAr: '',
  descriptionEn: '',
  ownerEmail: '',
  ownerPassword: '',
  deliveryFee: '0',
  taxPercentage: '0',
  deliveryTimeMinutes: '30',
  iconUrl: '',
  openTime: '09:00',
  closeTime: '23:00',
  priceLevel: '2',
  latitude: '',
  longitude: '',
  mainCategoryId: '',
  ownerId: '',
  imagesText: '',
};

export default function StoresPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const [stores, setStores] = useState<AdminStore[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminStore | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<AdminStore | null>(null);
  const [tab, setTab] = useState<Tab>('info');
  const [ratings, setRatings] = useState<StoreRatings | null>(null);
  const [resource, setResource] = useState<NamedEntry[]>([]);
  const [resourceLoading, setResourceLoading] = useState(false);
  const [cuisineOptions, setCuisineOptions] = useState<CatalogEntry[]>([]);
  const [mainCategoryOptions, setMainCategoryOptions] = useState<CatalogEntry[]>([]);
  const [selectedCuisines, setSelectedCuisines] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [iconUploading, setIconUploading] = useState(false);
  const [formActive, setFormActive] = useState(true);
  const [newCategory, setNewCategory] = useState({ nameAr: '', nameEn: '' });
  const [newDriver, setNewDriver] = useState({ name: '', phoneNumber: '', motorcycleNumber: '' });
  const [newTable, setNewTable] = useState({ name: '', capacity: '4' });
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<NamedEntry | null>(null);
  const [itemCategories, setItemCategories] = useState<NamedEntry[]>([]);
  const [itemForm, setItemForm] = useState({
    menuCategoryId: '',
    nameAr: '',
    nameEn: '',
    price: '',
    compareAtPrice: '',
    imageUrl: '',
  });
  const [itemActive, setItemActive] = useState(true);
  const [itemSaving, setItemSaving] = useState(false);
  const [storeAds, setStoreAds] = useState<AdminAd[]>([]);
  const [storeOrders, setStoreOrders] = useState<PlatformOrder[]>([]);
  const [menuCategoryFilter, setMenuCategoryFilter] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editingDriverId, setEditingDriverId] = useState<string | null>(null);
  const [editingTableId, setEditingTableId] = useState<string | null>(null);

  useEffect(() => {
    if (!selected || tab !== 'menu-items') return;
    getStoreResource(selected.id, 'menu-categories')
      .then(setItemCategories)
      .catch(() => undefined);
  }, [selected, tab]);

  useEffect(() => {
    if (!selected || tab !== 'menu-items' || menuCategoryFilter === '') return;
    let active = true;
    setResourceLoading(true);
    getMenuItemsByCategory(menuCategoryFilter)
      .then((rows) => {
        if (active) setResource(rows);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setResourceLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selected, tab, menuCategoryFilter]);

  useEffect(() => {
    getMainCategories()
      .then(setMainCategoryOptions)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    if (!form.mainCategoryId) {
      setCuisineOptions([]);
      setSelectedCuisines([]);
      return () => {
        active = false;
      };
    }

    setCuisineOptions([]);
    setSelectedCuisines([]);
    getCuisines({ mainCategoryId: form.mainCategoryId })
      .then((cuisines) => {
        if (active) setCuisineOptions(cuisines);
      })
      .catch(() => {
        if (active) setCuisineOptions([]);
      });
    return () => {
      active = false;
    };
  }, [form.mainCategoryId]);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(false);
    }
    try {
      // SWR: a fresh cache entry (10 min) answers the 60s silent tick with
      // ZERO requests; stale entries revalidate in the background.
      const page = await appCache.revalidate(
        cacheKeys.stores(filter === 'all' || filter === 'open' ? 'all' : filter),
        () =>
          getAllStores({
            isActive: filter === 'all' || filter === 'open' ? undefined : filter === 'active',
            pageSize: 100,
          }),
        { ttlMs: TTL.stores },
      );
      setStores(page.items);
      if (silent) setError(false);
    } catch {
      if (!silent) setError(true);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent 60s background refresh — list, scroll and open dialogs stay put.
  useSilentRefresh(() => load(true), { paused: loading || formOpen });

  const visible = useMemo(() => {
    const byOpen = filter === 'open' ? stores.filter((store) => store.isActive && store.isOpenNow === true) : stores;
    const needle = search.trim().toLowerCase();
    if (!needle) return byOpen;
    return byOpen.filter((store) =>
      [store.nameAr, store.nameEn, store.phoneNumber, store.address]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [stores, search, filter]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setSelectedCuisines([]);
    setFormActive(true);
    setFormOpen(true);
  };

  const openEdit = (store: AdminStore) => {
    setEditing(store);
    setForm({
      nameAr: store.nameAr ?? '',
      nameEn: store.nameEn ?? '',
      phoneNumber: store.phoneNumber ?? '',
      address: store.address ?? '',
      descriptionAr: store.descriptionAr ?? '',
      descriptionEn: store.descriptionEn ?? '',
      ownerEmail: '',
      ownerPassword: '',
      deliveryFee: String(store.deliveryFee ?? 0),
      taxPercentage: String(store.taxPercentage ?? 0),
      deliveryTimeMinutes: String(store.deliveryTimeMinutes ?? 30),
      iconUrl: store.iconUrl ?? '',
      openTime: (store.openTime ?? '09:00').slice(0, 5),
      closeTime: (store.closeTime ?? '23:00').slice(0, 5),
      priceLevel: String(store.priceLevel ?? 2),
      latitude: store.latitude !== null ? String(store.latitude) : '',
      longitude: store.longitude !== null ? String(store.longitude) : '',
      mainCategoryId: store.mainCategoryId ?? '',
      ownerId: '',
      imagesText: store.images.join('\n'),
    });
    setSelectedCuisines([]);
    setFormActive(store.isActive);
    setFormOpen(true);
  };

  const parsedLatitude = Number(form.latitude);
  const parsedLongitude = Number(form.longitude);
  const hasCoordinates =
    form.latitude.trim() !== '' &&
    form.longitude.trim() !== '' &&
    Number.isFinite(parsedLatitude) &&
    Number.isFinite(parsedLongitude) &&
    Math.abs(parsedLatitude) <= 90 &&
    Math.abs(parsedLongitude) <= 180;

  const handleIconFile = async (file: File | null) => {
    if (!file) return;
    setIconUploading(true);
    try {
      const path = await uploadStoreIcon(file);
      if (path) {
        setForm((current) => ({ ...current, iconUrl: path }));
        toast(t('admin.imageUploaded'), 'success');
      } else {
        toast(t('admin.uploadFailed'), 'error');
      }
    } catch {
      toast(t('admin.uploadFailed'), 'error');
    } finally {
      setIconUploading(false);
    }
  };

  const save = async () => {
    // Live-verified backend validation: Store/Create requires an icon and
    // a main category — fail fast with a clear message instead of a 400.
    if (!editing && form.iconUrl.trim() === '') {
      toast(t('admin.store.iconRequired'), 'error');
      return;
    }
    if (form.mainCategoryId === '' && !editing?.mainCategoryId) {
      toast(t('admin.store.mainCategoryRequired'), 'error');
      return;
    }
    if (!editing && (form.ownerEmail.trim() === '' || form.ownerPassword.trim() === '')) {
      toast(t('admin.store.ownerRequired'), 'error');
      return;
    }
    if (
      editing &&
      form.ownerId.trim() === '' &&
      (form.ownerEmail.trim() === '') !== (form.ownerPassword.trim() === '')
    ) {
      // Live-verified semantics: email+password are replaced together.
      toast(t('admin.store.ownerRequired'), 'error');
      return;
    }
    const ownerRelinked =
      editing !== null &&
      (form.ownerEmail.trim() !== '' ||
        form.ownerPassword.trim() !== '' ||
        form.ownerId.trim() !== '');
    setSaving(true);
    try {
      const payload = {
        nameAr: form.nameAr.trim(),
        nameEn: form.nameEn.trim(),
        phoneNumber: form.phoneNumber.trim(),
        address: form.address.trim(),
        descriptionAr: form.descriptionAr.trim(),
        descriptionEn: form.descriptionEn.trim(),
        mainCategoryId: form.mainCategoryId || editing?.mainCategoryId || null,
        deliveryFee: Number(form.deliveryFee) || 0,
        taxPercentage: Math.min(100, Math.max(0, Number(form.taxPercentage) || 0)),
        deliveryTimeMinutes: Number(form.deliveryTimeMinutes) || 0,
        iconUrl: form.iconUrl.trim() === '' ? null : form.iconUrl.trim(),
        // The API binds TimeSpan and rejects "08:00" — it requires
        // "08:00:00" (live-verified 400 on the short format).
        openTime: form.openTime === '' ? null : form.openTime.length === 5 ? `${form.openTime}:00` : form.openTime,
        closeTime: form.closeTime === '' ? null : form.closeTime.length === 5 ? `${form.closeTime}:00` : form.closeTime,
        priceLevel: Number(form.priceLevel) || null,
        latitude: hasCoordinates ? parsedLatitude : null,
        longitude: hasCoordinates ? parsedLongitude : null,
        cuisineIds: selectedCuisines,
        isActive: formActive,
        imageUrls: form.imagesText
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line !== ''),
      };
      if (editing) {
        await updateStore(editing.id, {
          ...payload,
          ownerEmail: form.ownerEmail,
          ownerPassword: form.ownerPassword,
          ownerId: form.ownerId,
        });
        toast(ownerRelinked ? t('admin.store.ownerUpdated') : t('admin.store.updated'), 'success');
      } else {
        await createStore({
          ...payload,
          ownerEmail: form.ownerEmail.trim(),
          ownerPassword: form.ownerPassword,
        });
        toast(t('admin.store.created'), 'success');
      }
      setFormOpen(false);
      await load();
    } catch {
      toast(t('admin.store.actionError'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleStore = async (store: AdminStore) => {
    try {
      await setStoreActive(store.id, !store.isActive);
      toast(store.isActive ? t('admin.store.toggledOff') : t('admin.store.toggledOn'), 'success');
      setStores((current) =>
        current.map((row) => (row.id === store.id ? { ...row, isActive: !row.isActive } : row)),
      );
      setSelected((current) =>
        current && current.id === store.id ? { ...current, isActive: !current.isActive } : current,
      );
    } catch {
      toast(t('admin.store.actionError'), 'error');
    }
  };

  const openDetails = async (store: AdminStore) => {
    setSelected(store);
    setTab('info');
    setRatings(null);
    setResource([]);
    try {
      setSelected(await getStoreByIdAdmin(store.id));
    } catch {
      /* keep the list copy */
    }
  };

  useEffect(() => {
    if (!selected || tab === 'info') return;
    let active = true;
    setResourceLoading(true);
    const request =
      tab === 'ratings'
        ? getStoreRatingsAdmin(selected.id).then((data) => {
            if (active) setRatings(data);
          })
        : tab === 'ads'
          ? getStoreAdvertisements(selected.id).then((rows) => {
              if (active) setStoreAds(rows);
            })
          : tab === 'sales'
            ? getPlatformOrders({ storeId: selected.id, pageSize: 100 }).then((page) => {
                if (active) setStoreOrders(page.items);
              })
          : getStoreResource(selected.id, tab as StoreResourceKind).then((rows) => {
              if (active) setResource(rows);
            });
    request
      .catch(() => undefined)
      .finally(() => {
        if (active) setResourceLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selected, tab]);

  const toggleResource = async (kind: StoreResourceKind, entry: NamedEntry) => {
    try {
      await setStoreResourceActive(kind, entry.id, !entry.isActive);
      setResource((current) =>
        current.map((row) => (row.id === entry.id ? { ...row, isActive: !row.isActive } : row)),
      );
    } catch {
      toast(t('admin.store.toggleError'), 'error');
    }
  };

  const reloadResource = useCallback(async () => {
    if (!selected || tab === 'info' || tab === 'ratings' || tab === 'ads' || tab === 'sales') return;
    setResourceLoading(true);
    try {
      setResource(await getStoreResource(selected.id, tab as StoreResourceKind));
    } catch {
      /* keep current rows */
    } finally {
      setResourceLoading(false);
    }
  }, [selected, tab]);

  const addCategory = async () => {
    if (!selected || (newCategory.nameAr.trim() === '' && newCategory.nameEn.trim() === '')) return;
    try {
      const body = {
        storeId: selected.id,
        nameAr: newCategory.nameAr.trim(),
        nameEn: newCategory.nameEn.trim(),
        imageUrl: null,
        displayOrder: 0,
        isActive: true,
      };
      if (editingCategoryId) {
        await updateMenuCategory(editingCategoryId, body);
        toast(t('admin.catalog.updated'), 'success');
      } else {
        await createMenuCategory(body);
        toast(t('admin.category.created'), 'success');
      }
      setEditingCategoryId(null);
      setNewCategory({ nameAr: '', nameEn: '' });
      await reloadResource();
    } catch {
      toast(t('admin.store.actionError'), 'error');
    }
  };

  const addDriver = async () => {
    if (!selected || newDriver.name.trim() === '') return;
    try {
      if (editingDriverId) {
        await updateDeliveryDriver(editingDriverId, newDriver);
        toast(t('admin.catalog.updated'), 'success');
      } else {
        await createDeliveryDriver({ storeId: selected.id, ...newDriver });
        toast(t('admin.driver.created'), 'success');
      }
      setEditingDriverId(null);
      setNewDriver({ name: '', phoneNumber: '', motorcycleNumber: '' });
      await reloadResource();
    } catch {
      toast(t('admin.store.actionError'), 'error');
    }
  };

  const addTable = async () => {
    if (!selected || newTable.name.trim() === '') return;
    try {
      const body = { name: newTable.name.trim(), capacity: Number(newTable.capacity) || 0 };
      if (editingTableId) {
        await updateTable(editingTableId, body);
        toast(t('admin.catalog.updated'), 'success');
      } else {
        await createTable({ storeId: selected.id, ...body });
        toast(t('admin.table.created'), 'success');
      }
      setEditingTableId(null);
      setNewTable({ name: '', capacity: '4' });
      await reloadResource();
    } catch {
      toast(t('admin.store.actionError'), 'error');
    }
  };

  const openItemDialog = async (entry: NamedEntry | null) => {
    if (!selected) return;
    setEditingItem(entry);
    setItemCategories(await getStoreResource(selected.id, 'menu-categories').catch(() => []));
    setItemForm({
      menuCategoryId: entry?.categoryId ?? '',
      nameAr: entry?.nameAr ?? '',
      nameEn: entry?.nameEn ?? '',
      price: entry?.price !== null && entry?.price !== undefined ? String(entry.price) : '',
      compareAtPrice:
        entry?.compareAtPrice !== null && entry?.compareAtPrice !== undefined
          ? String(entry.compareAtPrice)
          : '',
      imageUrl: entry?.imageUrl ?? '',
    });
    setItemActive(entry?.isActive ?? true);
    setItemDialogOpen(true);
  };

  const saveItem = async () => {
    if (!selected || itemForm.menuCategoryId === '') return;
    setItemSaving(true);
    try {
      const body = {
        menuCategoryId: itemForm.menuCategoryId,
        nameAr: itemForm.nameAr.trim(),
        nameEn: itemForm.nameEn.trim(),
        descriptionAr: '',
        descriptionEn: '',
        price: Number(itemForm.price) || 0,
        compareAtPrice: itemForm.compareAtPrice.trim() === '' ? null : Number(itemForm.compareAtPrice),
        imageUrl: itemForm.imageUrl.trim() === '' ? null : itemForm.imageUrl.trim(),
        isActive: itemActive,
      };
      if (editingItem) {
        await updateMenuItem(editingItem.id, body);
        toast(t('admin.item.updated'), 'success');
      } else {
        await createMenuItem(body);
        toast(t('admin.item.created'), 'success');
      }
      setItemDialogOpen(false);
      await reloadResource();
    } catch {
      toast(t('admin.store.actionError'), 'error');
    } finally {
      setItemSaving(false);
    }
  };

  const handleItemImage = async (file: File | null) => {
    if (!file) return;
    try {
      const path = await uploadMenuItemIcon(file);
      if (path) {
        setItemForm((current) => ({ ...current, imageUrl: path }));
        toast(t('admin.imageUploaded'), 'success');
      } else {
        toast(t('admin.uploadFailed'), 'error');
      }
    } catch {
      toast(t('admin.uploadFailed'), 'error');
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.stores.title')}
        description={t('admin.stores.subtitle')}
        actions={
          <>
            <Button
              variant="secondary"
              loading={loading}
              icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void load()}
            >
              {t('orders.refresh')}
            </Button>
            <Button
              variant="primary"
              icon={<Plus size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={openCreate}
            >
              {t('admin.stores.new')}
            </Button>
          </>
        }
      />

      <div className={styles.toolbar}>
        <span className={styles.searchWrap}>
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t('admin.stores.search')}
            ariaLabel={t('admin.stores.search')}
          />
        </span>
        <span className={styles.toolbarSpacer} />
        <SegmentedControl<Filter>
          size="sm"
          ariaLabel={t('admin.stores.status')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('admin.stores.filterAll') },
            { value: 'active', label: t('admin.stores.filterActive') },
            { value: 'inactive', label: t('admin.stores.filterInactive') },
            { value: 'open', label: t('admin.stores.filterOpen') },
          ]}
        />
      </div>

      {error ? (
        <EmptyState
          icon={<Building2 size={22} aria-hidden="true" />}
          title={t('admin.loadError')}
          body=""
          action={
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : !loading && visible.length === 0 ? (
        <EmptyState icon={<Search size={22} aria-hidden="true" />} title={t('admin.stores.empty')} body="" />
      ) : (
        <ul className={styles.list}>
          {visible.map((store) => {
            const src = store.iconUrl ? resolveAssetUrl(store.iconUrl) : null;
            return (
              <li className={styles.listItem} key={store.id}>
                {src ? (
                  <SafeImage
                    className={styles.thumb}
                    src={src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    fallback={
                      <span className={styles.thumbFallback} aria-hidden="true">
                        <Building2 size={18} strokeWidth={1.7} />
                      </span>
                    }
                  />
                ) : (
                  <span className={styles.thumbFallback} aria-hidden="true">
                    <Building2 size={18} strokeWidth={1.7} />
                  </span>
                )}
                <div className={styles.listMain}>
                  <span className={styles.listTitle}>{storeDisplayName(store, locale)}</span>
                  <span className={styles.listMeta}>
                    {[store.phoneNumber, store.address].filter(Boolean).join(' · ') || store.id}
                  </span>
                </div>
                <span className={styles.amount}>
                  <Star size={13} strokeWidth={2} aria-hidden="true" />{' '}
                  {store.averageRating === null ? '—' : formatRating(store.averageRating, locale)}
                  {store.ratingsCount !== null ? ` (${formatNumber(store.ratingsCount, locale)})` : ''}
                </span>
                <span
                  className={`${styles.pill} ${store.isActive ? styles.pillSuccess : styles.pillWarning}`}
                >
                  {store.isActive ? t('admin.stores.active') : t('admin.stores.inactive')}
                </span>
                {store.isActive && store.isOpenNow !== null && (
                  <span
                    className={`${styles.pill} ${store.isOpenNow ? styles.pillSuccess : styles.pillMuted}`}
                  >
                    {store.isOpenNow ? t('admin.stores.openNow') : t('admin.stores.closedNow')}
                  </span>
                )}
                <Switch
                  checked={store.isActive}
                  label={storeDisplayName(store, locale)}
                  onChange={() => void toggleStore(store)}
                />
                <Button variant="secondary" size="sm" onClick={() => void openDetails(store)}>
                  {t('admin.stores.view')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openEdit(store)}>
                  {t('common.edit')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? t('admin.store.editTitle') : t('admin.store.createTitle')}
        closeLabel={t('common.close')}
        size="lg"
      >
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>1</span>
            <span className={styles.formSectionTitle}>{t('admin.store.stepBasic')}</span>
          </div>
          <div className={styles.formGrid}>
          <Input label={t('admin.store.nameAr')} value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} />
          <Input label={t('admin.store.nameEn')} value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
          <Input label={t('admin.stores.phone')} value={form.phoneNumber} onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })} />
          <Input label={t('admin.store.address')} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>2</span>
            <span className={styles.formSectionTitle}>{t('admin.store.stepDesc')}</span>
          </div>
          <div className={styles.formGrid}>
          <Select
            label={t('store.mainCategory')}
            value={form.mainCategoryId}
            onChange={(e) => setForm({ ...form, mainCategoryId: e.target.value })}
            options={[
              { value: '', label: '—' },
              ...mainCategoryOptions.map((category) => ({
                value: category.id,
                label:
                  (locale === 'ar'
                    ? category.nameAr || category.nameEn
                    : category.nameEn || category.nameAr) ?? category.id,
              })),
            ]}
          />
          <Textarea label={t('admin.store.descriptionAr')} value={form.descriptionAr} onChange={(e) => setForm({ ...form, descriptionAr: e.target.value })} />
          <Textarea label={t('admin.store.descriptionEn')} value={form.descriptionEn} onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })} />
          <div className={styles.formFull}>
            <p className={styles.listTitle}>{t('admin.store.cuisines')}</p>
            <div className={styles.heroChips} style={{ marginTop: 8 }}>
              {cuisineOptions.map((cuisine) => {
                const checked = selectedCuisines.includes(cuisine.id);
                return (
                  <label
                    key={cuisine.id}
                    className={styles.pill}
                    style={{
                      cursor: 'pointer',
                      background: checked ? '#7b1e28' : undefined,
                      color: checked ? '#fff' : undefined,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedCuisines((current) =>
                          checked
                            ? current.filter((id) => id !== cuisine.id)
                            : [...current, cuisine.id],
                        )
                      }
                    />
                    {(locale === 'ar' ? cuisine.nameAr || cuisine.nameEn : cuisine.nameEn || cuisine.nameAr) ?? cuisine.id}
                  </label>
                );
              })}
            </div>
          </div>
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>3</span>
            <span className={styles.formSectionTitle}>{t('admin.store.ownerSection')}</span>
          </div>
          <p className={styles.formSectionHint}>{t('admin.store.ownerLinkNote')}</p>
          <div className={styles.formGrid}>
          <Input
            label={editing ? t('admin.store.ownerEmailKeep') : t('admin.store.ownerEmail')}
            type="email"
            autoComplete="off"
            value={form.ownerEmail}
            onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })}
          />
          <Input
            label={editing ? t('admin.store.ownerPasswordKeep') : t('admin.store.ownerPassword')}
            type="password"
            autoComplete="new-password"
            value={form.ownerPassword}
            onChange={(e) => setForm({ ...form, ownerPassword: e.target.value })}
          />
          {editing && (
            <Input
              label={t('admin.store.ownerId')}
              value={form.ownerId}
              onChange={(e) => setForm({ ...form, ownerId: e.target.value })}
            />
          )}
          <div>
            <span className={styles.listTitle}>{t('admin.stores.active')}</span>
            <Switch checked={formActive} label={t('admin.stores.active')} onChange={() => setFormActive((v) => !v)} />
          </div>
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>4</span>
            <span className={styles.formSectionTitle}>{t('admin.store.stepGallery')}</span>
          </div>
          <div className={styles.formGrid}>
          <Textarea
            label={t('admin.store.images')}
            value={form.imagesText}
            onChange={(e) => setForm({ ...form, imagesText: e.target.value })}
          />
          <div>
            <Input
              label={t('admin.store.icon')}
              value={form.iconUrl}
              onChange={(e) => setForm({ ...form, iconUrl: e.target.value })}
              placeholder="https://…"
            />
            <label className={styles.pill} style={{ cursor: 'pointer', marginTop: 8 }}>
              <ImagePlus size={13} strokeWidth={1.9} aria-hidden="true" />
              {iconUploading ? t('common.loading') : t('admin.store.uploadIcon')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => void handleIconFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {form.iconUrl.trim() !== '' && resolveAssetUrl(form.iconUrl) && (
              <SafeImage
                className={styles.thumb}
                src={resolveAssetUrl(form.iconUrl) ?? ''}
                alt=""
                style={{ marginTop: 8 }}
              />
            )}
          </div>
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>5</span>
            <span className={styles.formSectionTitle}>{t('admin.store.stepOps')}</span>
          </div>
          <div className={styles.formGrid}>
          <Input label={t('admin.store.deliveryFee')} type="number" min="0" value={form.deliveryFee} onChange={(e) => setForm({ ...form, deliveryFee: e.target.value })} />
          <Input label={t('admin.store.servicePercentage')} type="number" min="0" max="100" step="0.5" value={form.taxPercentage} onChange={(e) => setForm({ ...form, taxPercentage: e.target.value })} />
          <Input label={t('admin.store.deliveryTime')} type="number" min="0" value={form.deliveryTimeMinutes} onChange={(e) => setForm({ ...form, deliveryTimeMinutes: e.target.value })} />
          <Input label={t('admin.store.openTime')} type="time" value={form.openTime} onChange={(e) => setForm({ ...form, openTime: e.target.value })} />
          <Input label={t('admin.store.closeTime')} type="time" value={form.closeTime} onChange={(e) => setForm({ ...form, closeTime: e.target.value })} />
          <Select
            label={t('admin.store.priceLevel')}
            value={form.priceLevel}
            onChange={(e) => setForm({ ...form, priceLevel: e.target.value })}
            options={[
              { value: '1', label: '$' },
              { value: '2', label: '$$' },
              { value: '3', label: '$$$' },
            ]}
          />
          <div className={styles.formFull}>
            <p className={styles.listTitle}>
              <MapPin size={14} strokeWidth={1.9} aria-hidden="true" /> {t('admin.store.location')}
            </p>
            <p className={styles.listMeta}>
              {hasCoordinates
                ? t('admin.store.locationSet', {
                    lat: String(parsedLatitude),
                    lng: String(parsedLongitude),
                  })
                : t('admin.store.noLocation')}
            </p>
            <div className={styles.formGrid} style={{ marginTop: 10 }}>
              <Input label={t('admin.store.latitude')} type="number" step="any" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} />
              <Input label={t('admin.store.longitude')} type="number" step="any" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} />
            </div>
            <div style={{ marginTop: 10 }}>
              <Button
                variant="secondary"
                size="sm"
                icon={<MapPin size={14} strokeWidth={1.9} aria-hidden="true" />}
                onClick={() => setPickerOpen(true)}
              >
                {t('admin.store.pickLocation')}
              </Button>
            </div>
          </div>
          </div>
        </section>
        <StoreLocationPickerDialog
          open={pickerOpen}
          savedCoordinates={hasCoordinates ? { latitude: parsedLatitude, longitude: parsedLongitude } : null}
          draftCoordinates={null}
          onClose={() => setPickerOpen(false)}
          onConfirm={(draft) => {
            setForm((current) => ({
              ...current,
              latitude: String(draft.latitude),
              longitude: String(draft.longitude),
            }));
            setPickerOpen(false);
          }}
        />
        <div className={styles.dialogActions}>
          <Button variant="ghost" onClick={() => setFormOpen(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected ? storeDisplayName(selected, locale) : ''}
        closeLabel={t('common.close')}
        size="lg"
      >
        {selected && (
          <>
            <div className={styles.tabs}>
              {(
                [
                  ['info', t('admin.store.tabInfo')],
                  ['sales', t('admin.store.tabSales')],
                  ['ratings', t('admin.store.tabRatings')],
                  ['menu-categories', t('admin.store.tabCategories')],
                  ['menu-items', t('admin.store.tabMenu')],
                  ['drivers', t('admin.store.tabDrivers')],
                  ['tables', t('admin.store.tabTables')],
                  ['ads', t('admin.nav.ads')],
                ] as [Tab, string][]
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="sm"
                  variant={tab === value ? 'primary' : 'secondary'}
                  onClick={() => setTab(value)}
                >
                  {label}
                </Button>
              ))}
            </div>

            {tab === 'info' && (
              <ul className={styles.list}>
                <li className={styles.listItem}>
                  <div className={styles.listMain}>
                    <span className={styles.listTitle}>{t('admin.stores.status')}</span>
                    <span className={styles.listMeta}>
                      {selected.isActive ? t('admin.stores.active') : t('admin.stores.inactive')}
                      {selected.isOpenNow !== null
                        ? ` · ${selected.isOpenNow ? t('admin.stores.openNow') : t('admin.stores.closedNow')}`
                        : ''}
                    </span>
                  </div>
                  <Switch
                    checked={selected.isActive}
                    label={storeDisplayName(selected, locale)}
                    onChange={() => void toggleStore(selected)}
                  />
                </li>
                <li className={styles.listItem}>
                  <div className={styles.listMain}>
                    <span className={styles.listTitle}>{t('admin.stores.phone')}</span>
                    <span className={styles.listMeta}>{selected.phoneNumber ?? '—'}</span>
                  </div>
                  <div className={styles.listMain}>
                    <span className={styles.listTitle}>{t('admin.store.address')}</span>
                    <span className={styles.listMeta}>{selected.address ?? '—'}</span>
                  </div>
                </li>
                <li className={styles.listItem}>
                  <div className={styles.listMain}>
                    <span className={styles.listTitle}>{t('store.mainCategory')}</span>
                    <span className={styles.listMeta}>
                      {(locale === 'ar'
                        ? selected.mainCategoryNameAr || selected.mainCategoryNameEn
                        : selected.mainCategoryNameEn || selected.mainCategoryNameAr) ?? '—'}
                    </span>
                  </div>
                  <div className={styles.listMain}>
                    <span className={styles.listTitle}>{t('admin.store.hours')}</span>
                    <span className={styles.listMeta}>
                      {selected.openTime ?? '—'} – {selected.closeTime ?? '—'}
                    </span>
                  </div>
                </li>
                <li className={styles.listItem}>
                  <div className={styles.listMain}>
                    <span className={styles.listTitle}>{t('admin.store.location')}</span>
                    <span className={styles.listMeta}>
                      {selected.latitude !== null && selected.longitude !== null
                        ? `${selected.latitude}, ${selected.longitude}`
                        : t('admin.store.noLocation')}
                    </span>
                  </div>
                  {selected.latitude !== null && selected.longitude !== null && (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${selected.latitude},${selected.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t('admin.store.viewOnMap')}
                    </a>
                  )}
                  <Button variant="secondary" size="sm" onClick={() => openEdit(selected)}>
                    {t('common.edit')}
                  </Button>
                </li>
              </ul>
            )}

            {tab === 'ratings' &&
              (resourceLoading ? (
                <div className={styles.skeleton} />
              ) : !ratings || ratings.entries.length === 0 ? (
                <EmptyState icon={<Star size={22} aria-hidden="true" />} title={t('admin.store.ratingsEmpty')} body="" />
              ) : (
                <>
                  <p className={styles.amount}>
                    {t('admin.stores.rating')}: {ratings.average === null ? '—' : formatRating(ratings.average, locale)}
                    {ratings.count !== null ? ` · ${formatNumber(ratings.count, locale)}` : ''}
                  </p>
                  <ul className={styles.list}>
                    {ratings.entries.map((entry) => (
                      <li className={styles.listItem} key={entry.id}>
                        <div className={styles.listMain}>
                          <span className={styles.listTitle}>{entry.userName ?? '—'}</span>
                          <span className={styles.listMeta}>{entry.comment ?? ''}</span>
                        </div>
                        <span className={styles.amount}>
                          <Star size={13} strokeWidth={2} aria-hidden="true" />{' '}
                          {entry.rating === null ? '—' : formatNumber(entry.rating, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ))}

            {tab === 'ads' &&
              (resourceLoading ? (
                <div className={styles.skeleton} />
              ) : storeAds.length === 0 ? (
                <EmptyState icon={<Building2 size={22} aria-hidden="true" />} title={t('admin.store.listEmpty')} body="" />
              ) : (
                <ul className={styles.list}>
                  {storeAds.map((ad) => {
                    const src = ad.imageUrl ? resolveAssetUrl(ad.imageUrl) : null;
                    const status = adDisplayStatus(ad);
                    return (
                      <li className={styles.listItem} key={ad.id}>
                        {src ? (
                          <SafeImage
                            className={styles.thumb}
                            src={src}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            fallback={
                              <span className={styles.thumbFallback} aria-hidden="true">
                                <Building2 size={18} strokeWidth={1.7} />
                              </span>
                            }
                          />
                        ) : (
                          <span className={styles.thumbFallback} aria-hidden="true">
                            <Building2 size={18} strokeWidth={1.7} />
                          </span>
                        )}
                        <div className={styles.listMain}>
                          <span className={styles.listTitle}>{ad.description || ad.id}</span>
                          <span className={styles.listMeta}>{ad.id}</span>
                        </div>
                        <span
                          className={`${styles.pill} ${
                            status === 'pending'
                              ? styles.pillWarning
                              : status === 'live'
                                ? styles.pillSuccess
                                : styles.pillMuted
                          }`}
                        >
                          {status === 'pending'
                            ? t('admin.ads.statusPending')
                            : status === 'live'
                              ? t('admin.ads.statusLive')
                              : t('admin.ads.statusOff')}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ))}

            {tab === 'sales' &&
              (resourceLoading ? (
                <div className={styles.skeleton} />
              ) : storeOrders.length === 0 ? (
                <EmptyState icon={<Building2 size={22} aria-hidden="true" />} title={t('admin.store.salesEmpty')} body="" />
              ) : (
                <>
                  {(() => {
                    const sales = storeSalesSummary(storeOrders);
                    const topItems = topOrderedItems(storeOrders, 5);
                    return (
                      <>
                        <div className={styles.statsGrid}>
                          <div className={styles.listItem}>
                            <div className={styles.listMain}>
                              <span className={styles.listMeta}>{t('admin.store.salesOrders')}</span>
                              <span className={styles.listTitle}>{formatNumber(sales.ordersCount, locale)}</span>
                            </div>
                          </div>
                          <div className={styles.listItem}>
                            <div className={styles.listMain}>
                              <span className={styles.listMeta}>{t('admin.store.salesRevenue')}</span>
                              <span className={styles.listTitle}>{formatCurrency(sales.revenue, locale)}</span>
                            </div>
                          </div>
                          <div className={styles.listItem}>
                            <div className={styles.listMain}>
                              <span className={styles.listMeta}>{t('admin.store.salesAvg')}</span>
                              <span className={styles.listTitle}>
                                {sales.averageOrderValue === null ? '—' : formatCurrency(sales.averageOrderValue, locale)}
                              </span>
                            </div>
                          </div>
                          <div className={styles.listItem}>
                            <div className={styles.listMain}>
                              <span className={styles.listMeta}>{t('admin.store.salesCommission')}</span>
                              <span className={styles.listTitle}>{formatCurrency(sales.commissionEarned, locale)}</span>
                            </div>
                          </div>
                        </div>

                        {topItems.length > 0 && (
                          <>
                            <h3 className={styles.detailHeading}>{t('admin.store.salesTopItems')}</h3>
                            <HorizontalBars
                              locale={locale}
                              items={topItems.map((item) => ({
                                label: itemSalesName(item, locale),
                                value: item.quantity,
                                share: topItems[0].quantity > 0 ? (item.quantity / topItems[0].quantity) * 100 : 0,
                              }))}
                            />
                          </>
                        )}

                        <h3 className={styles.detailHeading}>{t('admin.store.salesRecent')}</h3>
                        <ul className={styles.list}>
                          {storeOrders.slice(0, 8).map((order) => (
                            <li className={styles.listItem} key={order.id}>
                              <div className={styles.listMain}>
                                <span className={styles.listTitle}>{order.customerName || '—'}</span>
                                <span className={styles.listMeta}>
                                  {order.createdAt ? formatShortDate(order.createdAt, locale) : ''}
                                </span>
                              </div>
                              <span className={styles.amount}>{formatCurrency(order.total, locale)}</span>
                              <StatusBadge meta={orderStatusMeta[order.status]} />
                            </li>
                          ))}
                        </ul>
                      </>
                    );
                  })()}
                </>
              ))}

            {tab !== 'info' && tab !== 'ratings' && tab !== 'ads' && tab !== 'sales' && (
              <>
                {tab === 'menu-categories' && (
                  <div className={styles.formGrid} style={{ marginBottom: 14 }}>
                    <Input label={t('admin.catalog.nameAr')} value={newCategory.nameAr} onChange={(e) => setNewCategory({ ...newCategory, nameAr: e.target.value })} />
                    <Input label={t('admin.catalog.nameEn')} value={newCategory.nameEn} onChange={(e) => setNewCategory({ ...newCategory, nameEn: e.target.value })} />
                    <div>
                      <Button variant="primary" size="sm" onClick={() => void addCategory()}>
                        {t('admin.catalog.new')}
                      </Button>
                    </div>
                  </div>
                )}
                {tab === 'menu-items' && (
                  <div className={styles.formGrid} style={{ marginBottom: 14 }}>
                    <Select
                      label={t('admin.item.category')}
                      value={menuCategoryFilter}
                      onChange={(e) => setMenuCategoryFilter(e.target.value)}
                      options={[
                        { value: '', label: t('common.all') },
                        ...itemCategories.map((category) => ({
                          value: category.id,
                          label: category.name ?? category.id,
                        })),
                      ]}
                    />
                    <div>
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<Plus size={14} strokeWidth={1.9} aria-hidden="true" />}
                        onClick={() => void openItemDialog(null)}
                      >
                        {t('admin.item.new')}
                      </Button>
                    </div>
                  </div>
                )}
                {tab === 'drivers' && (
                  <div className={styles.formGrid} style={{ marginBottom: 14 }}>
                    <Input label={t('admin.driver.name')} value={newDriver.name} onChange={(e) => setNewDriver({ ...newDriver, name: e.target.value })} />
                    <Input label={t('admin.driver.phone')} value={newDriver.phoneNumber} onChange={(e) => setNewDriver({ ...newDriver, phoneNumber: e.target.value })} />
                    <Input label={t('admin.driver.motorcycle')} value={newDriver.motorcycleNumber} onChange={(e) => setNewDriver({ ...newDriver, motorcycleNumber: e.target.value })} />
                    <div>
                      <Button variant="primary" size="sm" onClick={() => void addDriver()}>
                        {t('admin.catalog.new')}
                      </Button>
                    </div>
                  </div>
                )}
                {tab === 'tables' && (
                  <div className={styles.formGrid} style={{ marginBottom: 14 }}>
                    <Input label={t('admin.table.name')} value={newTable.name} onChange={(e) => setNewTable({ ...newTable, name: e.target.value })} />
                    <Input label={t('admin.table.capacity')} type="number" min="1" value={newTable.capacity} onChange={(e) => setNewTable({ ...newTable, capacity: e.target.value })} />
                    <div>
                      <Button variant="primary" size="sm" onClick={() => void addTable()}>
                        {t('admin.catalog.new')}
                      </Button>
                    </div>
                  </div>
                )}

                {resourceLoading ? (
                  <div className={styles.skeleton} />
                ) : resource.length === 0 ? (
                  <EmptyState icon={<Building2 size={22} aria-hidden="true" />} title={t('admin.store.listEmpty')} body="" />
                ) : (
                  <ul className={styles.list}>
                    {resource.map((entry) => (
                      <li className={styles.listItem} key={entry.id}>
                        <div className={styles.listMain}>
                          <span className={styles.listTitle}>{entry.name ?? entry.id}</span>
                          <span className={styles.listMeta}>{entry.detail ?? ''}</span>
                        </div>
                        <span className={`${styles.pill} ${entry.isActive ? styles.pillSuccess : styles.pillMuted}`}>
                          {entry.isActive ? t('admin.stores.active') : t('admin.stores.inactive')}
                        </span>
                        <Switch
                          checked={entry.isActive}
                          label={entry.name ?? entry.id}
                          onChange={() => void toggleResource(tab as StoreResourceKind, entry)}
                        />
                        {tab === 'menu-items' && (
                          <Button variant="ghost" size="sm" onClick={() => void openItemDialog(entry)}>
                            {t('common.edit')}
                          </Button>
                        )}
                        {tab === 'menu-categories' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingCategoryId(entry.id);
                              setNewCategory({ nameAr: entry.nameAr ?? '', nameEn: entry.nameEn ?? '' });
                            }}
                          >
                            {t('common.edit')}
                          </Button>
                        )}
                        {tab === 'drivers' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingDriverId(entry.id);
                              setNewDriver({
                                name: entry.name ?? '',
                                phoneNumber: entry.phoneNumber ?? '',
                                motorcycleNumber: entry.motorcycleNumber ?? '',
                              });
                            }}
                          >
                            {t('common.edit')}
                          </Button>
                        )}
                        {tab === 'tables' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingTableId(entry.id);
                              setNewTable({
                                name: entry.name ?? '',
                                capacity: String(entry.capacity ?? 4),
                              });
                            }}
                          >
                            {t('common.edit')}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}
      </Dialog>

      <Dialog
        open={itemDialogOpen}
        onClose={() => setItemDialogOpen(false)}
        title={editingItem ? t('admin.item.edit') : t('admin.item.new')}
        closeLabel={t('common.close')}
        size="lg"
      >
        <div className={styles.formGrid}>
          <Select
            label={t('admin.item.category')}
            value={itemForm.menuCategoryId}
            onChange={(e) => setItemForm({ ...itemForm, menuCategoryId: e.target.value })}
            options={[
              { value: '', label: '—' },
              ...itemCategories.map((category) => ({
                value: category.id,
                label: category.name ?? category.id,
              })),
            ]}
          />
          <Input label={t('admin.item.price')} type="number" min="0" step="any" value={itemForm.price} onChange={(e) => setItemForm({ ...itemForm, price: e.target.value })} />
          <Input label={t('admin.catalog.nameAr')} value={itemForm.nameAr} onChange={(e) => setItemForm({ ...itemForm, nameAr: e.target.value })} />
          <Input label={t('admin.catalog.nameEn')} value={itemForm.nameEn} onChange={(e) => setItemForm({ ...itemForm, nameEn: e.target.value })} />
          <Input label={t('admin.item.compareAt')} type="number" min="0" step="any" value={itemForm.compareAtPrice} onChange={(e) => setItemForm({ ...itemForm, compareAtPrice: e.target.value })} />
          <div>
            <Input label={t('admin.item.image')} value={itemForm.imageUrl} onChange={(e) => setItemForm({ ...itemForm, imageUrl: e.target.value })} placeholder="https://…" />
            <label className={styles.pill} style={{ cursor: 'pointer', marginTop: 8 }}>
              <ImagePlus size={13} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.store.uploadIcon')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => void handleItemImage(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
          <div>
            <span className={styles.listTitle}>{t('admin.stores.active')}</span>
            <Switch checked={itemActive} label={t('admin.stores.active')} onChange={() => setItemActive((v) => !v)} />
          </div>
        </div>
        <div className={styles.dialogActions}>
          <Button variant="ghost" onClick={() => setItemDialogOpen(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={itemSaving} onClick={() => void saveItem()}>
            {t('common.save')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
