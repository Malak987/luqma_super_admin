import { useCallback, useEffect, useMemo, useState } from 'react';
import { SafeImage } from '../../../components/ui/SafeImage';
import { useSilentRefresh } from '../../../lib/hooks';
import { Download, HandCoins, RefreshCw, Wallet } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { formatCurrency, formatNumber, formatShortDate } from '../../../lib/format';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input, Textarea } from '../../../components/ui/Field';
import { EmptyState, PageHeader, SectionCard } from '../../../components/ui/Panel';
import { StatCard } from '../../../components/ui/StatCard';
import { resolveAssetUrl } from '../../../lib/api/media';
import {
  collectCommission,
  getAllStores,
  getCommissionCollections,
  getCommissionRate,
  getStoresCommissionSummary,
  updateCommissionRate,
} from '../api/admin.api';
import type { AdminStore, CommissionCollection, CommissionStoreSummary } from '../domain/admin';
import styles from './Admin.module.css';

/**
 * Platform commissions — the Super Admin side of "تحصيل لقمة":
 * per-store pending amounts, Collect, collection history, and the rate.
 */
export default function AdminCommissionPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const [summaries, setSummaries] = useState<CommissionStoreSummary[]>([]);
  const [storesById, setStoresById] = useState<Map<string, AdminStore>>(new Map());
  const [collections, setCollections] = useState<CommissionCollection[]>([]);
  const [rate, setRate] = useState<number | null>(null);
  const [rateInput, setRateInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [collecting, setCollecting] = useState<CommissionStoreSummary | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [rows, history, currentRate, storesPage] = await Promise.all([
        getStoresCommissionSummary(),
        getCommissionCollections().catch(() => []),
        getCommissionRate().catch(() => null),
        // Store logos/names for the per-store cards — best-effort only.
        getAllStores({ pageNumber: 1, pageSize: 200 }).catch(() => null),
      ]);
      setSummaries(rows);
      if (storesPage) {
        setStoresById(new Map(storesPage.items.map((store) => [store.id, store])));
      }
      setCollections(history);
      setRate(currentRate);
      // Never clobber a rate the admin is mid-edit on a background tick.
      if (currentRate !== null && !silent) setRateInput(String(currentRate));
    } catch {
      if (!silent) toast(t('admin.loadError'), 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [t, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent 60s background refresh — cards and scroll stay put.
  useSilentRefresh(() => load(true), { paused: loading || busy });

  const pendingTotal = useMemo(
    () => summaries.reduce((sum, row) => sum + row.pendingCommission, 0),
    [summaries],
  );
  const collectedTotal = useMemo(
    () => summaries.reduce((sum, row) => sum + row.totalCollectedCommission, 0),
    [summaries],
  );
  const sortedSummaries = useMemo(
    () =>
      [...summaries].sort(
        (a, b) => b.pendingCommission - a.pendingCommission || b.totalCollectedCommission - a.totalCollectedCommission,
      ),
    [summaries],
  );

  const downloadReport = async () => {
    try {
      const { downloadCommissionExcel } = await import('../domain/commissionExcel');
      await downloadCommissionExcel({
        summaries,
        collections,
        rate,
        generatedAt: new Date(),
      });
    } catch {
      toast(t('admin.commission.downloadError'), 'error');
    }
  };

  const downloadStoreReport = async (row: CommissionStoreSummary) => {
    try {
      const { downloadSingleStoreCommissionExcel } = await import('../domain/commissionExcel');
      await downloadSingleStoreCommissionExcel({
        summary: row,
        collections,
        rate,
        storeName: storeName(row),
        generatedAt: new Date(),
      });
    } catch {
      toast(t('admin.commission.downloadError'), 'error');
    }
  };

  const saveRate = async () => {
    const value = Number(rateInput);
    if (!Number.isFinite(value) || value < 0 || value > 100) return;
    setBusy(true);
    try {
      await updateCommissionRate(value);
      setRate(value);
      toast(t('admin.commission.rateSaved'), 'success');
    } catch {
      toast(t('admin.commission.actionError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const collect = async () => {
    if (!collecting) return;
    setBusy(true);
    try {
      await collectCommission(collecting.storeId, notes);
      toast(t('admin.commission.collected'), 'success');
      setCollecting(null);
      setNotes('');
      await load();
    } catch {
      toast(t('admin.commission.actionError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const storeName = (row: { storeNameAr: string | null; storeNameEn: string | null; storeId?: string | null }) =>
    (locale === 'ar' ? row.storeNameAr || row.storeNameEn : row.storeNameEn || row.storeNameAr) ??
    row.storeId ??
    '—';

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.commission.title')}
        description={t('admin.commission.subtitle')}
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
              icon={<Download size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void downloadReport()}
            >
              {t('admin.commission.download')}
            </Button>
          </>
        }
      />

      <div className={styles.statsGrid}>
        <StatCard
          label={t('admin.commission.pendingTotal')}
          value={formatCurrency(pendingTotal, locale)}
          delta={0}
          icon={<Wallet size={18} strokeWidth={1.8} aria-hidden="true" />}
          tone="primary"
        />
        <StatCard
          label={t('admin.commission.totalCollected')}
          value={formatCurrency(collectedTotal, locale)}
          delta={0}
          icon={<HandCoins size={18} strokeWidth={1.8} aria-hidden="true" />}
          tone="success"
        />
        <StatCard
          label={t('admin.commission.rate')}
          value={rate === null ? '—' : `${formatNumber(rate, locale)}%`}
          delta={0}
          icon={<HandCoins size={18} strokeWidth={1.8} aria-hidden="true" />}
          tone="accent"
        />
      </div>

      <SectionCard title={t('admin.commission.rate')} subtitle={t('admin.commission.rateSubtitle')}>
        <div className={styles.toolbar}>
          <Input
            label={t('admin.commission.rate')}
            type="number"
            min="0"
            max="100"
            step="0.5"
            value={rateInput}
            onChange={(event) => setRateInput(event.target.value)}
          />
          <Button variant="primary" loading={busy} onClick={() => void saveRate()}>
            {t('admin.commission.rateSave')}
          </Button>
        </div>
      </SectionCard>

      <SectionCard title={t('admin.commission.perStore')} subtitle={t('admin.commission.perStoreSubtitle')}>
        {!loading && sortedSummaries.length === 0 ? (
          <EmptyState icon={<Wallet size={22} aria-hidden="true" />} title={t('admin.commission.empty')} body="" />
        ) : (
          <ul className={styles.cardsGrid}>
            {sortedSummaries.map((row) => {
              const store = storesById.get(row.storeId);
              const logoSrc = store?.iconUrl ? resolveAssetUrl(store.iconUrl) : null;
              const name = storeName(row);
              return (
                <li className={styles.entityCard} key={row.storeId}>
                  <div className={styles.cardTop}>
                    {logoSrc ? (
                      <SafeImage
                        className={styles.logoThumb}
                        src={logoSrc}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        fallback={
                          <span className={styles.logoFallback} aria-hidden="true">
                            {(name || '?').trim().charAt(0)}
                          </span>
                        }
                      />
                    ) : (
                      <span className={styles.logoFallback} aria-hidden="true">
                        {(name || '?').trim().charAt(0)}
                      </span>
                    )}
                    <div className={styles.cardIdentity}>
                      <span className={styles.cardTitle}>{name}</span>
                      <span className={styles.cardSub}>
                        {t('admin.commission.pending')}: {formatCurrency(row.pendingCommission, locale)}
                      </span>
                    </div>
                    <span
                      className={`${styles.pill} ${row.pendingCommission > 0 ? styles.pillWarning : styles.pillSuccess}`}
                    >
                      {row.pendingCommission > 0 ? t('admin.commission.owes') : t('admin.commission.allCollected')}
                    </span>
                  </div>
                  <div className={styles.cardStats}>
                    <div className={styles.cardStat}>
                      <span className={styles.cardStatLabel}>{t('admin.commission.pending')}</span>
                      <span className={styles.cardStatValue}>{formatCurrency(row.pendingCommission, locale)}</span>
                    </div>
                    <div className={styles.cardStat}>
                      <span className={styles.cardStatLabel}>{t('admin.commission.ordersCount')}</span>
                      <span className={styles.cardStatValue}>{formatNumber(row.pendingOrdersCount, locale)}</span>
                    </div>
                    <div className={styles.cardStat}>
                      <span className={styles.cardStatLabel}>{t('admin.commission.totalCollected')}</span>
                      <span className={styles.cardStatValue}>
                        {formatCurrency(row.totalCollectedCommission, locale)}
                      </span>
                    </div>
                    <div className={styles.cardStat}>
                      <span className={styles.cardStatLabel}>{t('admin.commission.collectionsCount')}</span>
                      <span className={styles.cardStatValue}>{formatNumber(row.collectionsCount, locale)}</span>
                    </div>
                    <div className={styles.cardStat}>
                      <span className={styles.cardStatLabel}>{t('admin.commission.lastCollected')}</span>
                      <span className={styles.cardStatValue}>
                        {row.lastCollectedAt ? formatShortDate(row.lastCollectedAt, locale) : '—'}
                      </span>
                    </div>
                    <div className={styles.cardStat}>
                      <span className={styles.cardStatLabel}>{t('admin.commission.rate')}</span>
                      <span className={styles.cardStatValue}>{rate === null ? '—' : `${formatNumber(rate, locale)}%`}</span>
                    </div>
                  </div>
                  <div className={styles.cardActions}>
                    {row.pendingCommission > 0 && (
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<HandCoins size={14} strokeWidth={1.8} aria-hidden="true" />}
                        onClick={() => setCollecting(row)}
                      >
                        {t('admin.commission.collect')}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Download size={14} strokeWidth={1.8} aria-hidden="true" />}
                      onClick={() => void downloadStoreReport(row)}
                    >
                      {t('admin.commission.downloadStore')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      <SectionCard title={t('admin.commission.history')} subtitle={t('admin.commission.historySubtitle')}>
        {collections.length === 0 ? (
          <EmptyState
            icon={<HandCoins size={22} aria-hidden="true" />}
            title={t('admin.commission.historyEmpty')}
            body=""
          />
        ) : (
          <ul className={styles.list}>
            {collections.map((entry) => (
              <li className={styles.listItem} key={entry.id}>
                <div className={styles.listMain}>
                  <span className={styles.listTitle}>{storeName(entry)}</span>
                  <span className={styles.listMeta}>
                    {[
                      entry.ordersCount !== null
                        ? `${t('admin.commission.collectedOrders')}: ${formatNumber(entry.ordersCount, locale)}`
                        : null,
                      entry.notes,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                {entry.collectedAt && (
                  <span className={styles.listMeta}>{formatShortDate(entry.collectedAt, locale)}</span>
                )}
                <span className={styles.amount}>
                  {entry.amount === null ? '—' : formatCurrency(entry.amount, locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <Dialog
        open={collecting !== null}
        onClose={() => setCollecting(null)}
        title={
          collecting
            ? t('admin.commission.collectTitle', { name: storeName(collecting) })
            : t('admin.commission.collect')
        }
        closeLabel={t('common.close')}
      >
        {collecting && (
          <>
            <p className={styles.amount}>{formatCurrency(collecting.pendingCommission, locale)}</p>
            <Textarea
              label={t('admin.commission.notes')}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
            <div className={styles.dialogActions}>
              <Button variant="ghost" onClick={() => setCollecting(null)}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void collect()}>
                {t('admin.commission.collect')}
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}
