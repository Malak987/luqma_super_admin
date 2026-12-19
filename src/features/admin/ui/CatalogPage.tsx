import { useCallback, useEffect, useState } from 'react';
import { SafeImage } from '../../../components/ui/SafeImage';
import { useSilentRefresh } from '../../../lib/hooks';
import { ImagePlus, Plus, RefreshCw, Tags } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { resolveAssetUrl } from '../../../lib/api/media';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input, Select } from '../../../components/ui/Field';
import { EmptyState, PageHeader, SectionCard } from '../../../components/ui/Panel';
import { Switch } from '../../../components/ui/Primitives';
import {
  createCuisine,
  createMainCategory,
  getCuisines,
  getMainCategories,
  setCuisineActive,
  setMainCategoryActive,
  updateCuisine,
  updateMainCategory,
  uploadCuisineIcon,
  uploadMainCategoryIcon,
} from '../api/admin.api';
import { appCache } from '../../../lib/cache/swrCache';
import { cacheKeys, TTL } from '../../../lib/cache/policies';
import { catalogName, type CatalogEntry } from '../domain/admin';
import styles from './Admin.module.css';

type Kind = 'main' | 'cuisine';

const EMPTY_FORM = { nameAr: '', nameEn: '', displayOrder: '0', iconUrl: '', mainCategoryId: '' };

/** Platform catalog — MainCategory + Cuisine administration. */
export default function CatalogPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const [mainCategories, setMainCategories] = useState<CatalogEntry[]>([]);
  const [cuisines, setCuisines] = useState<CatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogKind, setDialogKind] = useState<Kind | null>(null);
  const [editing, setEditing] = useState<CatalogEntry | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      // SWR-cached catalog lists — the 60s silent tick is free while fresh.
      const [main, cuisineRows] = await Promise.all([
        appCache.revalidate(cacheKeys.mainCategories(), () => getMainCategories(), {
          ttlMs: TTL.categories,
        }),
        appCache.revalidate(cacheKeys.cuisines(), () => getCuisines(), { ttlMs: TTL.categories }),
      ]);
      setMainCategories(main);
      setCuisines(cuisineRows);
    } catch {
      if (!silent) toast(t('admin.loadError'), 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [t, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent 60s background refresh — lists and scroll stay put.
  useSilentRefresh(() => load(true), { paused: loading || busy || dialogKind !== null });

  const openCreate = (kind: Kind) => {
    setDialogKind(kind);
    setEditing(null);
    setForm(EMPTY_FORM);
  };

  const openEdit = (kind: Kind, entry: CatalogEntry) => {
    setDialogKind(kind);
    setEditing(entry);
    setForm({
      nameAr: entry.nameAr ?? '',
      nameEn: entry.nameEn ?? '',
      displayOrder: String(entry.displayOrder ?? 0),
      iconUrl: entry.iconUrl ?? '',
      mainCategoryId: entry.mainCategoryId ?? '',
    });
  };

  const handleIconFile = async (file: File | null) => {
    if (!file || !dialogKind) return;
    try {
      const path =
        dialogKind === 'main' ? await uploadMainCategoryIcon(file) : await uploadCuisineIcon(file);
      if (path) {
        setForm((current) => ({ ...current, iconUrl: path }));
        toast(t('admin.imageUploaded'), 'success');
      } else {
        toast(t('admin.uploadFailed'), 'error');
      }
    } catch {
      toast(t('admin.uploadFailed'), 'error');
    }
  };

  const save = async () => {
    if (!dialogKind) return;
    setBusy(true);
    try {
      const displayOrder = Number(form.displayOrder) || 0;
      const isActive = editing?.isActive ?? true;
      if (dialogKind === 'main') {
        const body = {
          nameAr: form.nameAr.trim(),
          nameEn: form.nameEn.trim(),
          iconUrl: form.iconUrl.trim() === '' ? null : form.iconUrl.trim(),
          displayOrder,
          isActive,
        };
        if (editing) {
          // Keep edits on the Update route so they cannot silently create duplicates.
          try {
            await updateMainCategory(editing.id, body);
            toast(t('admin.catalog.updated'), 'success');
          } catch {
            toast(t('admin.catalog.mainEditUnsupported'), 'error');
            setBusy(false);
            return;
          }
        } else {
          await createMainCategory(body);
          toast(t('admin.catalog.created'), 'success');
        }
      } else {
        if (!mainCategories.some((category) => category.id === form.mainCategoryId)) {
          toast(t('admin.catalog.chooseMainCategory'), 'error');
          return;
        }
        const body = {
          nameAr: form.nameAr.trim(),
          nameEn: form.nameEn.trim(),
          imageUrl: form.iconUrl.trim() === '' ? null : form.iconUrl.trim(),
          displayOrder,
          isActive,
          mainCategoryId: form.mainCategoryId,
        };
        if (editing) {
          await updateCuisine(editing.id, body);
          toast(t('admin.catalog.updated'), 'success');
        } else {
          await createCuisine(body);
          toast(t('admin.catalog.created'), 'success');
        }
      }
      setDialogKind(null);
      await load();
    } catch {
      toast(t('admin.catalog.actionError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (kind: Kind, entry: CatalogEntry) => {
    try {
      if (kind === 'main') await setMainCategoryActive(entry.id, !entry.isActive);
      else await setCuisineActive(entry.id, !entry.isActive);
      const apply = (rows: CatalogEntry[]) =>
        rows.map((row) => (row.id === entry.id ? { ...row, isActive: !row.isActive } : row));
      if (kind === 'main') setMainCategories(apply);
      else setCuisines(apply);
    } catch {
      toast(t('admin.catalog.actionError'), 'error');
    }
  };

  const renderList = (kind: Kind, rows: CatalogEntry[]) =>
    rows.length === 0 ? (
      <EmptyState icon={<Tags size={22} aria-hidden="true" />} title={t('admin.catalog.empty')} body="" />
    ) : (
      <ul className={styles.cardsGrid}>
        {rows.map((entry) => {
          const src = entry.iconUrl ? resolveAssetUrl(entry.iconUrl) : null;
          const parentCategory = mainCategories.find((category) => category.id === entry.mainCategoryId);
          const name = catalogName(entry, locale);
          return (
            <li className={styles.entityCard} key={entry.id}>
              <div className={styles.cardTop}>
                {src ? (
                  <SafeImage
                    className={styles.logoThumb}
                    src={src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    fallback={
                      <span className={styles.logoFallback} aria-hidden="true">
                        <Tags size={18} strokeWidth={1.7} />
                      </span>
                    }
                  />
                ) : (
                  <span className={styles.logoFallback} aria-hidden="true">
                    <Tags size={20} strokeWidth={1.7} />
                  </span>
                )}
                <div className={styles.cardIdentity}>
                  <span className={styles.cardTitle}>{name}</span>
                  <span className={styles.cardSub}>
                    {entry.nameAr && entry.nameEn ? `${entry.nameAr} · ${entry.nameEn}` : ''}
                  </span>
                  {kind === 'cuisine' && (
                    <span className={styles.cardSub}>
                      {t('admin.catalog.belongsToCategory')}: {parentCategory ? catalogName(parentCategory, locale) : t('admin.catalog.categoryUnknown')}
                    </span>
                  )}
                </div>
                <span className={`${styles.pill} ${entry.isActive ? styles.pillSuccess : styles.pillMuted}`}>
                  {entry.isActive ? t('admin.stores.active') : t('admin.stores.inactive')}
                </span>
              </div>
              <div className={styles.cardActions}>
                <Switch
                  checked={entry.isActive}
                  label={name}
                  onChange={() => void toggle(kind, entry)}
                />
                <span className={styles.listMeta}>{t('admin.stores.active')}</span>
                <Button variant="ghost" size="sm" onClick={() => openEdit(kind, entry)}>
                  {t('common.edit')}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    );

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.catalog.title')}
        description={t('admin.catalog.subtitle')}
        actions={
          <Button
            variant="secondary"
            loading={loading}
            icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void load()}
          >
            {t('orders.refresh')}
          </Button>
        }
      />

      <SectionCard
        title={t('admin.catalog.mainCategories')}
        subtitle={t('admin.catalog.mainSubtitle')}
        action={
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => openCreate('main')}
          >
            {t('admin.catalog.new')}
          </Button>
        }
      >
        {renderList('main', mainCategories)}
      </SectionCard>

      <SectionCard
        title={t('admin.catalog.cuisines')}
        subtitle={t('admin.catalog.cuisinesSubtitle')}
        action={
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => openCreate('cuisine')}
          >
            {t('admin.catalog.new')}
          </Button>
        }
      >
        {renderList('cuisine', cuisines)}
      </SectionCard>

      <Dialog
        open={dialogKind !== null}
        onClose={() => setDialogKind(null)}
        title={dialogKind === 'main' ? t('admin.catalog.mainCategories') : t('admin.catalog.cuisines')}
        closeLabel={t('common.close')}
      >
        {dialogKind === 'main' && editing && (
          <p className={styles.banner} role="note" style={{ marginBottom: 12 }}>
            <Tags size={14} strokeWidth={1.9} aria-hidden="true" />
            {t('admin.catalog.mainEditNote')}
          </p>
        )}
        <div className={styles.formGrid}>
          <Input label={t('admin.catalog.nameAr')} value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} />
          <Input label={t('admin.catalog.nameEn')} value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
          {dialogKind === 'cuisine' && (
            <Select
              label={t('admin.catalog.mainCategory')}
              required
              value={form.mainCategoryId}
              onChange={(e) => setForm({ ...form, mainCategoryId: e.target.value })}
              options={[
                { value: '', label: t('admin.catalog.chooseMainCategory') },
                ...mainCategories.map((category) => ({ value: category.id, label: catalogName(category, locale) })),
              ]}
            />
          )}
          <Input label={t('admin.catalog.order')} type="number" value={form.displayOrder} onChange={(e) => setForm({ ...form, displayOrder: e.target.value })} />
          <div>
            <Input label={t('admin.item.image')} value={form.iconUrl} onChange={(e) => setForm({ ...form, iconUrl: e.target.value })} placeholder="https://…" />
            <label className={styles.pill} style={{ cursor: 'pointer', marginTop: 8 }}>
              <ImagePlus size={13} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.store.uploadIcon')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => void handleIconFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {form.iconUrl.trim() !== '' && resolveAssetUrl(form.iconUrl) && (
              <SafeImage className={styles.thumb} src={resolveAssetUrl(form.iconUrl) ?? ''} alt="" style={{ marginTop: 8 }} />
            )}
          </div>
        </div>
        <div className={styles.dialogActions}>
          <Button variant="ghost" onClick={() => setDialogKind(null)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
