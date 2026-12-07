import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  CheckCircle2,
  LayoutGrid,
  Pencil,
  Plus,
  RefreshCw,
  Table2,
  Users,
  Timer,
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
  createTable,
  getTables,
  setTableActive,
  updateTable,
} from './api/table.api';
import type { TableData, TableInput } from './api/table.types';
import {
  TABLE_TIER_LABEL_KEY,
  TABLE_TIER_RANGE_KEY,
  TABLE_TIER_SAMPLE_CAPACITY,
  getTableSeatingTier,
  groupTablesBySeatingTier,
  sortTablesBySeatingOrder,
} from './domain/tableSeating';
import { TableFormDialog } from './ui/TableFormDialog';
import { TableVisual } from './ui/TableVisual';
import { formatCountdown, remainingMs } from './domain/tableTimer';
import { useTableTimers } from './ui/useTableTimers';
import styles from './TablesPage.module.css';

type StatusFilter = 'all' | 'active' | 'inactive';
type LoadStatus = 'idle' | 'loading' | 'success' | 'error';
export type TablesViewMode = 'cards' | 'table';

interface TableSeatingCardProps {
  /** Formatted release countdown (e.g. "24:10") while a release timer runs. */
  releaseIn?: string | null;
  table: TableData;
  busy: boolean;
  onToggleActive: (table: TableData, nextActive: boolean) => void;
  onEdit: (table: TableData) => void;
}

export function TableSeatingCard({
  table,
  busy,
  releaseIn,
  onToggleActive,
  onEdit,
}: TableSeatingCardProps) {
  const { t, locale } = useI18n();
  const tier = getTableSeatingTier(table.capacity);

  return (
    <article
      className={cx(styles.seatingCard, !table.isActive && styles.seatingCardInactive)}
      data-table-active={table.isActive ? 'true' : 'false'}
      data-table-tier={tier}
    >
      <div className={styles.cardStage}>
        <div className={styles.cardStageTop}>
          <span className={styles.tierPill}>{t(TABLE_TIER_LABEL_KEY[tier])}</span>
          <Badge tone={table.isActive ? 'success' : 'neutral'} dot>
            {table.isActive ? t('tables.statusActive') : t('tables.statusInactive')}
          </Badge>
        </div>
        {releaseIn && (
          <div className={styles.releaseBadge} role="status">
            <Timer size={12} strokeWidth={2} aria-hidden="true" />
            {t('tables.releaseIn', { time: releaseIn })}
          </div>
        )}

        <TableVisual
          capacity={table.capacity}
          isActive={table.isActive}
          size="md"
        />
      </div>

      <div className={styles.cardBody}>
        <div className={styles.cardInfo}>
          <h3 className={styles.cardTitle} dir="auto">
            {table.name}
          </h3>
          <span className={styles.capacityCell}>
            <Users size={13} strokeWidth={1.85} aria-hidden="true" />
            {t('tables.seatsCount', { count: formatNumber(table.capacity, locale) })}
          </span>
        </div>

        <div className={styles.actionsCell}>
          <Switch
            checked={table.isActive}
            disabled={busy}
            label={t('tables.toggleActiveAria', { name: table.name })}
            onChange={(next) => onToggleActive(table, next)}
          />
          <IconButton
            label={t('tables.editAria', { name: table.name })}
            size="sm"
            disabled={busy}
            onClick={() => onEdit(table)}
          >
            <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </article>
  );
}

/**
 * Owner-facing Tables management page scoped strictly to the authenticated
 * Owner's trusted Store scope (`useStore().scope`). Defaults to visual top-down
 * seating cards with a quick switcher to table view. Supports list (active &
 * inactive), create, edit, and activate/deactivate. Delete is not exposed.
 */
export default function TablesPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const { scope, store } = useStore();
  const tableTimers = useTableTimers(scope?.storeId);

  const [tables, setTables] = useState<TableData[]>([]);
  const [status, setStatus] = useState<LoadStatus>('idle');
  const [error, setError] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [viewMode, setViewMode] = useState<TablesViewMode>('cards');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<'create' | 'edit'>('create');
  const [editingTable, setEditingTable] = useState<TableData | null>(null);

  const runnerRef = useRef<ScopedRequestRunner | null>(null);
  if (!runnerRef.current) {
    runnerRef.current = new ScopedRequestRunner();
  }
  const togglingRef = useRef(false);

  const scopeKey = scope ? `${scope.ownerId}:${scope.storeId}` : null;
  const activeScopeKeyRef = useRef<string | null>(scopeKey);
  activeScopeKeyRef.current = scopeKey;

  const loadTables = useCallback(
    (force = false): Promise<void> => {
      const runner = runnerRef.current!;
      if (!scope) {
        runner.cancel();
        setTables([]);
        setStatus('idle');
        setError(null);
        return Promise.resolve();
      }

      const expectedScopeKey = `${scope.ownerId}:${scope.storeId}`;
      return runner.run(
        (signal) => getTables(scope, undefined, signal),
        {
          onStart: () => {
            setStatus((current) => (current === 'success' ? current : 'loading'));
            setError(null);
          },
          onSuccess: (list) => {
            if (activeScopeKeyRef.current !== expectedScopeKey) {
              return;
            }
            setTables(list);
            setStatus('success');
          },
          onError: (caught) => {
            if (activeScopeKeyRef.current !== expectedScopeKey) {
              return;
            }
            setTables([]);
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

    setTables([]);
    setError(null);
    setSearch('');
    setFilter('all');
    setDialogOpen(false);
    setEditingTable(null);
    setTogglingId(null);

    if (!scope) {
      setStatus('idle');
      return;
    }

    setStatus('loading');
    void loadTables(true);

    return () => {
      runner.cancel();
    };
  }, [loadTables, scope]);

  const activeCount = useMemo(
    () => tables.filter((item) => item.isActive).length,
    [tables],
  );
  const inactiveCount = tables.length - activeCount;
  const totalCapacity = useMemo(
    () => tables.reduce((sum, item) => sum + item.capacity, 0),
    [tables],
  );

  const filteredTables = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matched = tables.filter((item) => {
      if (filter === 'active' && !item.isActive) {
        return false;
      }
      if (filter === 'inactive' && item.isActive) {
        return false;
      }
      if (!query) {
        return true;
      }
      return item.name.toLowerCase().includes(query);
    });
    return sortTablesBySeatingOrder(matched);
  }, [filter, search, tables]);

  const groupedTables = useMemo(
    () => groupTablesBySeatingTier(filteredTables),
    [filteredTables],
  );

  const openCreate = () => {
    setDialogMode('create');
    setEditingTable(null);
    setDialogOpen(true);
  };

  const openEdit = (table: TableData) => {
    setDialogMode('edit');
    setEditingTable(table);
    setDialogOpen(true);
  };

  const handleSave = async (input: TableInput) => {
    if (!scope) {
      return;
    }

    const requestScopeKey = `${scope.ownerId}:${scope.storeId}`;

    if (dialogMode === 'create') {
      await createTable(scope, input);
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      toast(t('tables.createSuccess'), 'success');
    } else if (dialogMode === 'edit' && editingTable) {
      await updateTable(scope, editingTable.id, input);
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      toast(t('tables.updateSuccess'), 'success');
    } else {
      return;
    }

    setDialogOpen(false);
    setEditingTable(null);
    await loadTables(true);
  };

  const handleToggleActive = async (table: TableData, nextActive: boolean) => {
    if (!scope || togglingRef.current || togglingId !== null) {
      return;
    }

    const requestScopeKey = `${scope.ownerId}:${scope.storeId}`;
    togglingRef.current = true;
    setTogglingId(table.id);

    try {
      await setTableActive(scope, table.id, nextActive);
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      toast(
        nextActive ? t('tables.toggleSuccessActive') : t('tables.toggleSuccessInactive'),
        'success',
      );
      await loadTables(true);
    } catch (caught) {
      if (activeScopeKeyRef.current !== requestScopeKey) {
        return;
      }
      const forbidden =
        caught instanceof ApiError &&
        (caught.kind === 'forbidden' || caught.kind === 'ownership-unverified');
      toast(forbidden ? t('tables.forbiddenError') : t('tables.toggleError'), 'error');
    } finally {
      if (activeScopeKeyRef.current === requestScopeKey) {
        togglingRef.current = false;
        setTogglingId(null);
      }
    }
  };

  const columns: Column<TableData>[] = [
    {
      key: 'name',
      header: t('tables.colName'),
      render: (table) => {
        const tier = getTableSeatingTier(table.capacity);
        return (
          <div className={styles.nameCell}>
            <TableVisual
              capacity={table.capacity}
              isActive={table.isActive}
              size="sm"
              decorative
            />
            <div className={styles.nameCopy}>
              <span className={styles.tableName} dir="auto">
                {table.name}
              </span>
              <span className={styles.tableTierSub}>{t(TABLE_TIER_LABEL_KEY[tier])}</span>
            </div>
          </div>
        );
      },
    },
    {
      key: 'capacity',
      header: t('tables.colCapacity'),
      render: (table) => (
        <span className={styles.capacityCell}>
          <Users size={14} strokeWidth={1.8} aria-hidden="true" />
          {t('tables.seatsCount', { count: formatNumber(table.capacity, locale) })}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('tables.colStatus'),
      render: (table) => (
        <Badge tone={table.isActive ? 'success' : 'neutral'} dot>
          {table.isActive ? t('tables.statusActive') : t('tables.statusInactive')}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: t('tables.colActions'),
      align: 'end',
      render: (table) => (
        <div className={styles.actionsCell}>
          <Switch
            checked={table.isActive}
            disabled={togglingId !== null}
            label={t('tables.toggleActiveAria', { name: table.name })}
            onChange={(next) => void handleToggleActive(table, next)}
          />
          <IconButton
            label={t('tables.editAria', { name: table.name })}
            size="sm"
            disabled={togglingId !== null}
            onClick={() => openEdit(table)}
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
        eyebrow={t('tables.eyebrow')}
        title={t('tables.title')}
        description={t('tables.subtitle')}
        meta={storeName ? <Badge tone="accent">{storeName}</Badge> : undefined}
        actions={
          scope ? (
            <Button
              size="sm"
              icon={<Plus size={15} strokeWidth={2} aria-hidden="true" />}
              onClick={openCreate}
            >
              {t('tables.newTable')}
            </Button>
          ) : undefined
        }
      />

      {status === 'loading' || status === 'idle' ? (
        <div
          className={viewMode === 'cards' ? styles.loadingGrid : styles.loadingList}
          aria-busy="true"
          aria-label={t('tables.loading')}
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
                <h2 className={styles.errorTitle}>{t('tables.loadErrorTitle')}</h2>
                <p className={styles.errorBody}>
                  {isForbiddenError ? t('tables.forbiddenError') : t('tables.loadErrorBody')}
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void loadTables(true)}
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
                icon: <Armchair size={16} strokeWidth={1.8} />,
                label: t('tables.statTotal'),
                value: formatNumber(tables.length, locale),
                tone: 'primary',
              },
              {
                icon: <CheckCircle2 size={16} strokeWidth={1.8} />,
                label: t('tables.statActive'),
                value: formatNumber(activeCount, locale),
                tone: 'success',
              },
              {
                icon: <Users size={16} strokeWidth={1.8} />,
                label: t('tables.statCapacity'),
                value: formatNumber(totalCapacity, locale),
                tone: 'accent',
              },
            ]}
          />

          {tables.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<Armchair size={22} strokeWidth={1.8} aria-hidden="true" />}
                title={t('tables.emptyTitle')}
                body={t('tables.emptyBody')}
                action={
                  scope ? (
                    <Button
                      size="sm"
                      icon={<Plus size={15} strokeWidth={2} aria-hidden="true" />}
                      onClick={openCreate}
                    >
                      {t('tables.newTable')}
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
                  placeholder={t('tables.searchPlaceholder')}
                  ariaLabel={t('tables.searchPlaceholder')}
                />

                <div className={styles.toolbarControls}>
                  <SegmentedControl
                    size="sm"
                    ariaLabel={t('a11y.status')}
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { value: 'all', label: t('tables.filterAll'), count: tables.length },
                      { value: 'active', label: t('tables.filterActive'), count: activeCount },
                      { value: 'inactive', label: t('tables.filterInactive'), count: inactiveCount },
                    ]}
                  />

                  <div
                    className={styles.viewToggle}
                    role="group"
                    aria-label={t('tables.viewModeAria')}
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
                      <span>{t('tables.viewCards')}</span>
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
                      <span>{t('tables.viewTable')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {filteredTables.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={<Armchair size={20} strokeWidth={1.8} aria-hidden="true" />}
                    title={t('tables.noMatchesTitle')}
                    body={t('tables.noMatchesBody')}
                  />
                </Panel>
              ) : viewMode === 'cards' ? (
                <div className={styles.tierSections}>
                  {groupedTables.map((group) => (
                    <section
                      key={group.tier}
                      className={styles.tierSection}
                      data-seating-group={group.tier}
                    >
                      <header className={styles.tierSectionHeader}>
                        <div className={styles.tierSectionHeading}>
                          <TableVisual
                            capacity={TABLE_TIER_SAMPLE_CAPACITY[group.tier]}
                            isActive
                            size="sm"
                            decorative
                          />
                          <h2 className={styles.tierSectionTitle}>
                            {t(TABLE_TIER_LABEL_KEY[group.tier])}
                          </h2>
                          <span className={styles.tierSectionRange}>
                            {t(TABLE_TIER_RANGE_KEY[group.tier])}
                          </span>
                        </div>
                        <span className={styles.tierSectionDivider} aria-hidden="true" />
                        <span className={styles.tierSectionCount}>
                          {t('tables.groupCount', {
                            count: formatNumber(group.tables.length, locale),
                          })}
                        </span>
                      </header>

                      <div className={styles.cardsGrid}>
                        {group.tables.map((table) => (
                          <TableSeatingCard
                            key={table.id}
                            table={table}
                            releaseIn={(() => {
                              const timer = tableTimers.timerFor(table.id);
                              return timer
                                ? formatCountdown(remainingMs(timer, tableTimers.now))
                                : null;
                            })()}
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
                    rows={filteredTables}
                    rowKey={(table) => table.id}
                    caption={t('tables.title')}
                    mobileCard={(table) => (
                      <div className={styles.mobileCard}>
                        <div className={styles.mobileCardTop}>
                          <div className={styles.nameCell}>
                            <TableVisual
                              capacity={table.capacity}
                              isActive={table.isActive}
                              size="sm"
                              decorative
                            />
                            <div className={styles.nameCopy}>
                              <span className={styles.tableName} dir="auto">
                                {table.name}
                              </span>
                              <span className={styles.tableTierSub}>
                                {t(TABLE_TIER_LABEL_KEY[getTableSeatingTier(table.capacity)])}
                              </span>
                            </div>
                          </div>
                          <Badge tone={table.isActive ? 'success' : 'neutral'} dot>
                            {table.isActive
                              ? t('tables.statusActive')
                              : t('tables.statusInactive')}
                          </Badge>
                        </div>

                        <div className={styles.mobileCardBottom}>
                          <span className={styles.capacityCell}>
                            <Users size={14} strokeWidth={1.8} aria-hidden="true" />
                            {t('tables.seatsCount', {
                              count: formatNumber(table.capacity, locale),
                            })}
                          </span>
                          <div className={styles.actionsCell}>
                            <Switch
                              checked={table.isActive}
                              disabled={togglingId !== null}
                              label={t('tables.toggleActiveAria', { name: table.name })}
                              onChange={(next) => void handleToggleActive(table, next)}
                            />
                            <IconButton
                              label={t('tables.editAria', { name: table.name })}
                              size="sm"
                              disabled={togglingId !== null}
                              onClick={() => openEdit(table)}
                            >
                              <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
                            </IconButton>
                          </div>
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
        <TableFormDialog
          open={dialogOpen}
          mode={dialogMode}
          table={editingTable}
          onClose={() => {
            setDialogOpen(false);
            setEditingTable(null);
          }}
          onSubmit={handleSave}
        />
      )}
    </div>
  );
}
