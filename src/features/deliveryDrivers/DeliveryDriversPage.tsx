import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  LayoutGrid,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Table2,
  Users,
} from 'lucide-react';
import { useToast } from '../../components/feedback/ToastContext';
import { Button } from '../../components/ui/Button';
import { CompactStats } from '../../components/ui/CompactStats';
import { DataTable, type Column } from '../../components/ui/DataTable';
import { IconButton } from '../../components/ui/IconButton';
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel';
import { Badge, SegmentedControl, Switch } from '../../components/ui/Primitives';
import { SearchBox } from '../../components/ui/SearchBox';
import { useI18n } from '../../i18n/context';
import { ApiError } from '../../lib/api/errors';
import { cx } from '../../lib/cx';
import { formatNumber } from '../../lib/format';
import { ScopedRequestRunner } from '../../lib/scopedRequest';
import { getStoreName } from '../store/domain/store';
import { useStore } from '../store/session/context';
import {
  createDeliveryDriver,
  getDeliveryDrivers,
  setDeliveryDriverActive,
  updateDeliveryDriver,
} from './api/deliveryDriver.api';
import type { DeliveryDriverData, DeliveryDriverInput } from './api/deliveryDriver.types';
import {
  groupDeliveryDriversByStatus,
  sortDeliveryDrivers,
} from './domain/deliveryDriverOrder';
import { parseMotorcyclePlate } from './domain/motorcyclePlate';
import { DeliveryDriverFormDialog } from './ui/DeliveryDriverFormDialog';
import { DeliveryDriverVisual } from './ui/DeliveryDriverVisual';
import { EgyptianMotoPlate } from './ui/EgyptianMotoPlate';
import styles from './DeliveryDriversPage.module.css';

type StatusFilter = 'all' | 'active' | 'inactive';
type LoadStatus = 'idle' | 'loading' | 'success' | 'error';
export type DeliveryDriversViewMode = 'cards' | 'table';

interface DeliveryDriverCardProps {
  driver: DeliveryDriverData;
  busy: boolean;
  onToggleActive: (driver: DeliveryDriverData, nextActive: boolean) => void;
  onEdit: (driver: DeliveryDriverData) => void;
}

export function DeliveryDriverCard({
  driver,
  busy,
  onToggleActive,
  onEdit,
}: DeliveryDriverCardProps) {
  const { t } = useI18n();
  const plateParts = parseMotorcyclePlate(driver.motorcycleNumber);
  const phone = driver.phoneNumber.trim();

  return (
    <article
      className={cx(styles.driverCard, !driver.isActive && styles.driverCardInactive)}
      data-driver-card-active={driver.isActive ? 'true' : 'false'}
    >
      <div className={styles.cardStage}>
        <div className={styles.cardStageTop}>
          <span className={styles.stageLabel}>{t('deliveryDrivers.plateSectionLabel')}</span>
          <Badge tone={driver.isActive ? 'success' : 'neutral'} dot>
            {driver.isActive
              ? t('deliveryDrivers.statusActive')
              : t('deliveryDrivers.statusInactive')}
          </Badge>
        </div>

        <div className={styles.cardStageVisuals}>
          <div className={styles.scooterWrap}>
            <DeliveryDriverVisual isActive={driver.isActive} size="md" />
          </div>
          <EgyptianMotoPlate
            letters={plateParts.letters}
            numbers={plateParts.numbers}
            isActive={driver.isActive}
            size="md"
          />
        </div>
      </div>

      <div className={styles.cardBody}>
        <div className={styles.cardInfo}>
          <h3 className={styles.cardTitle} dir="auto">
            {driver.name}
          </h3>
          <span className={styles.phoneRow} dir="ltr">
            <Phone size={12.5} strokeWidth={1.85} aria-hidden="true" />
            {phone || t('deliveryDrivers.notProvided')}
          </span>
        </div>

        <div className={styles.actionsCell}>
          <Switch
            checked={driver.isActive}
            disabled={busy}
            label={t('deliveryDrivers.toggleActiveAria', { name: driver.name })}
            onChange={(next) => onToggleActive(driver, next)}
          />
          <IconButton
            label={t('deliveryDrivers.editAria', { name: driver.name })}
            size="sm"
            disabled={busy}
            onClick={() => onEdit(driver)}
          >
            <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </article>
  );
}

/**
 * Owner-facing Delivery Drivers management page scoped strictly to the
 * authenticated Owner's trusted Store scope (`useStore().scope`). Defaults to
 * visual scooter cards grouped by active/inactive status with a quick switcher
 * to table view. Supports list, create, edit, and activate/deactivate, always
 * refreshing via GetAll after mutations. Delete is not exposed.
 */
export default function DeliveryDriversPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const { scope, store } = useStore();

  const [drivers, setDrivers] = useState<DeliveryDriverData[]>([]);
  const [status, setStatus] = useState<LoadStatus>('idle');
  const [error, setError] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [viewMode, setViewMode] = useState<DeliveryDriversViewMode>('cards');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<'create' | 'edit'>('create');
  const [editingDriver, setEditingDriver] = useState<DeliveryDriverData | null>(null);

  const runnerRef = useRef<ScopedRequestRunner | null>(null);
  if (!runnerRef.current) {
    runnerRef.current = new ScopedRequestRunner();
  }
  const togglingRef = useRef(false);

  const scopeKey = scope ? `${scope.ownerId}:${scope.storeId}` : null;
  const activeScopeKeyRef = useRef<string | null>(scopeKey);
  activeScopeKeyRef.current = scopeKey;

  const loadDrivers = useCallback(
    (force = false): Promise<void> => {
      const runner = runnerRef.current!;
      if (!scope) {
        runner.cancel();
        setDrivers([]);
        setStatus('idle');
        setError(null);
        return Promise.resolve();
      }

      const expectedScopeKey = `${scope.ownerId}:${scope.storeId}`;
      return runner.run(
        (signal) => getDeliveryDrivers(scope, undefined, signal),
        {
          onStart: () => {
            setStatus((current) => (current === 'success' ? current : 'loading'));
            setError(null);
          },
          onSuccess: (list) => {
            if (activeScopeKeyRef.current !== expectedScopeKey) {
              return;
            }
            setDrivers(list);
            setStatus('success');
          },
          onError: (caught) => {
            if (activeScopeKeyRef.current !== expectedScopeKey) {
              return;
            }
            setDrivers([]);
            setError(caught);
            setStatus('error');
          },
        },
        { dedupe: !force },
      );
    },
    [scope],
  );

  useEffect(() => {
    const runner = runnerRef.current!;
    runner.cancel();
    togglingRef.current = false;

    setDrivers([]);
    setError(null);
    setSearch('');
    setFilter('all');
    setDialogOpen(false);
    setEditingDriver(null);
    setTogglingId(null);

    if (!scope) {
      setStatus('idle');
      return;
    }

    setStatus('loading');
    void loadDrivers(true);

    return () => {
      runner.cancel();
    };
  }, [loadDrivers, scope]);

  const activeCount = useMemo(
    () => drivers.filter((item) => item.isActive).length,
    [drivers],
  );
  const inactiveCount = drivers.length - activeCount;

  const filteredDrivers = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matched = drivers.filter((item) => {
      if (filter === 'active' && !item.isActive) {
        return false;
      }
      if (filter === 'inactive' && item.isActive) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(query) ||
        item.phoneNumber.toLowerCase().includes(query) ||
        item.motorcycleNumber.toLowerCase().includes(query)
      );
    });
    return sortDeliveryDrivers(matched);
  }, [drivers, filter, search]);

  const groupedDrivers = useMemo(
    () => groupDeliveryDriversByStatus(filteredDrivers),
    [filteredDrivers],
  );

  const openCreate = () => {
    setDialogMode('create');
    setEditingDriver(null);
    setDialogOpen(true);
  };

  const openEdit = (driver: DeliveryDriverData) => {
    setDialogMode('edit');
    setEditingDriver(driver);
    setDialogOpen(true);
  };

  const handleSave = async (input: DeliveryDriverInput) => {
    if (!scope) {
      return;
    }

    const requestScopeKey = `${scope.ownerId}:${scope.storeId}`;

    if (dialogMode === 'create') {
      await createDeliveryDriver(scope, input);
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      toast(t('deliveryDrivers.createSuccess'), 'success');
    } else if (dialogMode === 'edit' && editingDriver) {
      await updateDeliveryDriver(scope, editingDriver.id, input);
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      toast(t('deliveryDrivers.updateSuccess'), 'success');
    } else {
      return;
    }

    setDialogOpen(false);
    setEditingDriver(null);
    await loadDrivers(true);
  };

  const handleToggleActive = async (driver: DeliveryDriverData, nextActive: boolean) => {
    if (!scope || togglingRef.current || togglingId !== null) {
      return;
    }

    const requestScopeKey = `${scope.ownerId}:${scope.storeId}`;
    togglingRef.current = true;
    setTogglingId(driver.id);

    try {
      await setDeliveryDriverActive(scope, driver.id, nextActive);
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      toast(
        nextActive
          ? t('deliveryDrivers.toggleSuccessActive')
          : t('deliveryDrivers.toggleSuccessInactive'),
        'success',
      );
      await loadDrivers(true);
    } catch (caught) {
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      const forbidden =
        caught instanceof ApiError &&
        (caught.kind === 'forbidden' || caught.kind === 'ownership-unverified');
      toast(
        forbidden ? t('deliveryDrivers.forbiddenError') : t('deliveryDrivers.toggleError'),
        'error',
      );
    } finally {
      if (activeScopeKeyRef.current === requestScopeKey) {
        togglingRef.current = false;
        setTogglingId(null);
      }
    }
  };

  const columns: Column<DeliveryDriverData>[] = [
    {
      key: 'name',
      header: t('deliveryDrivers.colName'),
      render: (driver) => (
        <div className={styles.nameCell}>
          <DeliveryDriverVisual isActive={driver.isActive} size="sm" decorative />
          <span className={styles.driverName} dir="auto">
            {driver.name}
          </span>
        </div>
      ),
    },
    {
      key: 'phoneNumber',
      header: t('deliveryDrivers.colPhone'),
      render: (driver) => (
        <span className={styles.metaCell} dir="ltr">
          <Phone size={13} strokeWidth={1.8} aria-hidden="true" />
          {driver.phoneNumber || t('deliveryDrivers.notProvided')}
        </span>
      ),
    },
    {
      key: 'motorcycleNumber',
      header: t('deliveryDrivers.colMotorcycle'),
      render: (driver) => {
        const parts = parseMotorcyclePlate(driver.motorcycleNumber);
        if (!parts.letters && !parts.numbers) {
          return <span className={styles.metaCell}>{t('deliveryDrivers.notProvided')}</span>;
        }
        return (
          <EgyptianMotoPlate
            letters={parts.letters}
            numbers={parts.numbers}
            isActive={driver.isActive}
            size="sm"
          />
        );
      },
    },
    {
      key: 'status',
      header: t('deliveryDrivers.colStatus'),
      render: (driver) => (
        <Badge tone={driver.isActive ? 'success' : 'neutral'} dot>
          {driver.isActive
            ? t('deliveryDrivers.statusActive')
            : t('deliveryDrivers.statusInactive')}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: t('deliveryDrivers.colActions'),
      align: 'end',
      render: (driver) => (
        <div className={styles.actionsCell}>
          <Switch
            checked={driver.isActive}
            disabled={togglingId !== null}
            label={t('deliveryDrivers.toggleActiveAria', { name: driver.name })}
            onChange={(next) => void handleToggleActive(driver, next)}
          />
          <IconButton
            label={t('deliveryDrivers.editAria', { name: driver.name })}
            size="sm"
            disabled={togglingId !== null}
            onClick={() => openEdit(driver)}
          >
            <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        </div>
      ),
    },
  ];

  const storeName = store ? getStoreName(store, locale) : null;
  const isForbiddenError =
    error instanceof ApiError &&
    (error.kind === 'forbidden' || error.kind === 'ownership-unverified');

  return (
    <div>
      <PageHeader
        eyebrow={t('deliveryDrivers.eyebrow')}
        title={t('deliveryDrivers.title')}
        description={t('deliveryDrivers.subtitle')}
        meta={storeName ? <Badge tone="accent">{storeName}</Badge> : undefined}
        actions={
          scope ? (
            <Button
              size="sm"
              icon={<Plus size={15} strokeWidth={2} aria-hidden="true" />}
              onClick={openCreate}
            >
              {t('deliveryDrivers.newDriver')}
            </Button>
          ) : undefined
        }
      />

      {status === 'loading' || status === 'idle' ? (
        <div
          className={viewMode === 'cards' ? styles.loadingGrid : styles.loadingList}
          aria-busy="true"
          aria-label={t('deliveryDrivers.loading')}
        >
          {[0, 1, 2, 3].map((slot) => (
            <div
              className={viewMode === 'cards' ? styles.skeletonCard : styles.skeletonRow}
              key={slot}
            />
          ))}
        </div>
      ) : status === 'error' ? (
        <Panel>
          <div className={styles.errorState} role="alert">
            <div className={styles.errorCopy}>
              <span className={styles.errorIcon} aria-hidden="true">
                <AlertTriangle size={18} strokeWidth={1.8} />
              </span>
              <div>
                <h2 className={styles.errorTitle}>{t('deliveryDrivers.loadErrorTitle')}</h2>
                <p className={styles.errorBody}>
                  {isForbiddenError
                    ? t('deliveryDrivers.forbiddenError')
                    : t('deliveryDrivers.loadErrorBody')}
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void loadDrivers(true)}
            >
              {t('common.retry')}
            </Button>
          </div>
        </Panel>
      ) : (
        <>
          <CompactStats
            className={styles.stats}
            items={[
              {
                icon: <Bike size={16} strokeWidth={1.8} />,
                label: t('deliveryDrivers.statTotal'),
                value: formatNumber(drivers.length, locale),
                tone: 'primary',
              },
              {
                icon: <CheckCircle2 size={16} strokeWidth={1.8} />,
                label: t('deliveryDrivers.statActive'),
                value: formatNumber(activeCount, locale),
                tone: 'success',
              },
              {
                icon: <Users size={16} strokeWidth={1.8} />,
                label: t('deliveryDrivers.statInactive'),
                value: formatNumber(inactiveCount, locale),
                tone: 'accent',
              },
            ]}
          />

          {drivers.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<Bike size={22} strokeWidth={1.8} aria-hidden="true" />}
                title={t('deliveryDrivers.emptyTitle')}
                body={t('deliveryDrivers.emptyBody')}
                action={
                  scope ? (
                    <Button
                      size="sm"
                      icon={<Plus size={15} strokeWidth={2} aria-hidden="true" />}
                      onClick={openCreate}
                    >
                      {t('deliveryDrivers.newDriver')}
                    </Button>
                  ) : undefined
                }
              />
            </Panel>
          ) : (
            <>
              <div className={styles.toolbar}>
                <SearchBox
                  className={styles.search}
                  value={search}
                  onChange={setSearch}
                  placeholder={t('deliveryDrivers.searchPlaceholder')}
                  ariaLabel={t('deliveryDrivers.searchPlaceholder')}
                />

                <div className={styles.toolbarControls}>
                  <SegmentedControl
                    size="sm"
                    ariaLabel={t('a11y.status')}
                    value={filter}
                    onChange={setFilter}
                    options={[
                      {
                        value: 'all',
                        label: t('deliveryDrivers.filterAll'),
                        count: drivers.length,
                      },
                      {
                        value: 'active',
                        label: t('deliveryDrivers.filterActive'),
                        count: activeCount,
                      },
                      {
                        value: 'inactive',
                        label: t('deliveryDrivers.filterInactive'),
                        count: inactiveCount,
                      },
                    ]}
                  />

                  <div
                    className={styles.viewToggle}
                    role="group"
                    aria-label={t('deliveryDrivers.viewModeAria')}
                  >
                    <button
                      type="button"
                      className={cx(
                        styles.viewToggleBtn,
                        viewMode === 'cards' && styles.viewToggleBtnActive,
                      )}
                      aria-pressed={viewMode === 'cards'}
                      onClick={() => setViewMode('cards')}
                    >
                      <LayoutGrid size={14} strokeWidth={1.9} aria-hidden="true" />
                      <span>{t('deliveryDrivers.viewCards')}</span>
                    </button>
                    <button
                      type="button"
                      className={cx(
                        styles.viewToggleBtn,
                        viewMode === 'table' && styles.viewToggleBtnActive,
                      )}
                      aria-pressed={viewMode === 'table'}
                      onClick={() => setViewMode('table')}
                    >
                      <Table2 size={14} strokeWidth={1.9} aria-hidden="true" />
                      <span>{t('deliveryDrivers.viewTable')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {filteredDrivers.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<Bike size={20} strokeWidth={1.8} aria-hidden="true" />}
                    title={t('deliveryDrivers.noMatchesTitle')}
                    body={t('deliveryDrivers.noMatchesBody')}
                  />
                </Panel>
              ) : viewMode === 'cards' ? (
                <div className={styles.groupSections}>
                  {groupedDrivers.map((group) => (
                    <section
                      key={group.key}
                      className={styles.groupSection}
                      data-driver-group={group.key}
                    >
                      <header className={styles.groupHeader}>
                        <div className={styles.groupHeading}>
                          <DeliveryDriverVisual
                            isActive={group.key === 'active'}
                            size="sm"
                            decorative
                          />
                          <h2 className={styles.groupTitle}>
                            {group.key === 'active'
                              ? t('deliveryDrivers.groupActive')
                              : t('deliveryDrivers.groupInactive')}
                          </h2>
                        </div>
                        <span className={styles.groupDivider} aria-hidden="true" />
                        <span className={styles.groupCount}>
                          {t('deliveryDrivers.groupCount', {
                            count: formatNumber(group.drivers.length, locale),
                          })}
                        </span>
                      </header>

                      <div className={styles.cardsGrid}>
                        {group.drivers.map((driver) => (
                          <DeliveryDriverCard
                            key={driver.id}
                            driver={driver}
                            busy={togglingId !== null}
                            onToggleActive={(item, next) => void handleToggleActive(item, next)}
                            onEdit={openEdit}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : (
                <Panel className={styles.tablePanel}>
                  <DataTable
                    columns={columns}
                    rows={filteredDrivers}
                    rowKey={(driver) => driver.id}
                    caption={t('deliveryDrivers.title')}
                    mobileCard={(driver) => (
                      <div className={styles.mobileCard}>
                        <div className={styles.mobileCardTop}>
                          <div className={styles.nameCell}>
                            <DeliveryDriverVisual
                              isActive={driver.isActive}
                              size="sm"
                              decorative
                            />
                            <span className={styles.driverName} dir="auto">
                              {driver.name}
                            </span>
                          </div>
                          <Badge tone={driver.isActive ? 'success' : 'neutral'} dot>
                            {driver.isActive
                              ? t('deliveryDrivers.statusActive')
                              : t('deliveryDrivers.statusInactive')}
                          </Badge>
                        </div>

                        <div className={styles.mobileMeta}>
                          <span className={styles.metaCell} dir="ltr">
                            <Phone size={13} strokeWidth={1.8} aria-hidden="true" />
                            {driver.phoneNumber || t('deliveryDrivers.notProvided')}
                          </span>
                          {(() => {
                            const parts = parseMotorcyclePlate(driver.motorcycleNumber);
                            return parts.letters || parts.numbers ? (
                              <EgyptianMotoPlate
                                letters={parts.letters}
                                numbers={parts.numbers}
                                isActive={driver.isActive}
                                size="sm"
                              />
                            ) : (
                              <span className={styles.metaCell}>
                                {t('deliveryDrivers.notProvided')}
                              </span>
                            );
                          })()}
                        </div>

                        <div className={styles.mobileCardBottom}>
                          <Switch
                            checked={driver.isActive}
                            disabled={togglingId !== null}
                            label={t('deliveryDrivers.toggleActiveAria', { name: driver.name })}
                            onChange={(next) => void handleToggleActive(driver, next)}
                          />
                          <IconButton
                            label={t('deliveryDrivers.editAria', { name: driver.name })}
                            size="sm"
                            disabled={togglingId !== null}
                            onClick={() => openEdit(driver)}
                          >
                            <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
                          </IconButton>
                        </div>
                      </div>
                    )}
                  />
                </Panel>
              )}
            </>
          )}
        </>
      )}

      {scope && (
        <DeliveryDriverFormDialog
          open={dialogOpen}
          mode={dialogMode}
          driver={editingDriver}
          onClose={() => {
            setDialogOpen(false);
            setEditingDriver(null);
          }}
          onSubmit={handleSave}
        />
      )}
    </div>
  );
}
