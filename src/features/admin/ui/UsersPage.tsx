import { useCallback, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Eye, RefreshCw, UserPlus, Users } from 'lucide-react';
import { useSwrQuery } from '../../../lib/cache/useSwrQuery';
import { cacheKeys, TTL } from '../../../lib/cache/policies';
import { adminQueries } from '../api/adminQueries';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { formatNumber, formatShortDate } from '../../../lib/format';
import { Avatar, SegmentedControl } from '../../../components/ui/Primitives';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Select } from '../../../components/ui/Field';
import { EmptyState, PageHeader } from '../../../components/ui/Panel';
import { StatCard } from '../../../components/ui/StatCard';
import { SearchBox } from '../../../components/ui/SearchBox';
import { archiveUser, confirmUserPhoneNumber, getUserByIdAdmin, unarchiveUser } from '../api/admin.api';
import type { AdminUser } from '../domain/admin';
import { countUsersSince, newestUsers } from '../domain/analytics';
import styles from './Admin.module.css';

type RoleFilter = 'all' | 'User' | 'Owner' | 'admin';
type StatusFilter = 'all' | 'active' | 'archived';
type SortMode = 'newest' | 'oldest' | 'name';

function roleGroup(user: AdminUser): RoleFilter {
  if (user.role === 'Owner') return 'Owner';
  if (user.role === 'Admin' || user.role === 'SuperAdmin') return 'admin';
  return 'User';
}

/** Display order on the page: regular customers first, then store
 *  owners, and Super Admins / platform admins always LAST. */
function roleRank(user: AdminUser): number {
  const group = roleGroup(user);
  if (group === 'User') return 0;
  if (group === 'Owner') return 1;
  return 2;
}

function roleLabelKey(
  user: AdminUser,
): 'admin.users.roleAdmin' | 'admin.users.roleOwner' | 'admin.users.roleUser' {
  const group = roleGroup(user);
  if (group === 'admin') return 'admin.users.roleAdmin';
  if (group === 'Owner') return 'admin.users.roleOwner';
  return 'admin.users.roleUser';
}

function rolePillClass(user: AdminUser): string {
  const group = roleGroup(user);
  if (group === 'admin') return styles.pillBurgundy;
  if (group === 'Owner') return styles.pillWarning;
  return styles.pillMuted;
}

function isNewThisWeek(user: AdminUser): boolean {
  return countUsersSince([user], 7) === 1;
}

/**
 * Platform accounts — organized: role/status filters, sorting, and live
 * counts (GET /api/Account/GetAllUsers + archive/restore + GetUserById).
 */
export default function UsersPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const usersQ = useSwrQuery<AdminUser[]>(cacheKeys.users(), () => adminQueries.users(), {
    ttlMs: TTL.users,
  });
  const users = useMemo(() => usersQ.data ?? [], [usersQ.data]);
  const loading = usersQ.isLoading;
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<SortMode>('newest');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmingPhoneId, setConfirmingPhoneId] = useState<string | null>(null);
  const [detailsUser, setDetailsUser] = useState<AdminUser | null>(null);

  const openDetails = async (user: AdminUser) => {
    setDetailsUser(user);
    try {
      setDetailsUser(await getUserByIdAdmin(user.id));
    } catch {
      /* keep the list copy */
    }
  };

  const load = useCallback(async () => {
    try {
      await usersQ.refresh();
    } catch {
      toast(t('admin.loadError'), 'error');
    }
  }, [usersQ, toast, t]);

  const counts = useMemo(
    () => ({
      total: users.length,
      customers: users.filter((user) => roleGroup(user) === 'User').length,
      owners: users.filter((user) => roleGroup(user) === 'Owner').length,
      newThisWeek: countUsersSince(users, 7),
    }),
    [users],
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = users.filter((user) => {
      if (roleFilter !== 'all' && roleGroup(user) !== roleFilter) return false;
      if (statusFilter === 'active' && user.isArchived) return false;
      if (statusFilter === 'archived' && !user.isArchived) return false;
      if (!needle) return true;
      return [user.userName, user.email, user.phoneNumber, user.role]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
    // Role grouping is ALWAYS the primary order (users → owners →
    // admins last); the chosen sort only applies inside each group.
    const byRole = (a: AdminUser, b: AdminUser) => roleRank(a) - roleRank(b);
    if (sort === 'name') {
      return [...filtered].sort(
        (a, b) =>
          byRole(a, b) ||
          (a.userName || a.email || '').localeCompare(
            b.userName || b.email || '',
            locale === 'ar' ? 'ar' : 'en',
          ),
      );
    }
    const sorted = newestUsers(filtered, filtered.length);
    const ordered = sort === 'oldest' ? sorted.reverse() : sorted;
    return [...ordered].sort(byRole);
  }, [users, search, roleFilter, statusFilter, sort, locale]);

  const confirmPhone = async (user: AdminUser) => {
    setConfirmingPhoneId(user.id);
    try {
      await confirmUserPhoneNumber(user.id);
      const confirmed = { ...user, phoneNumberConfirmed: true };
      // The mutation already invalidated the users cache, so its refetch
      // is authoritative. Patch locally only when a cached list is still
      // present — writing `(current ?? [])` here fabricated an EMPTY list
      // (fresh for the whole 5-minute TTL) and blanked every customer.
      usersQ.mutate((current) =>
        current === null
          ? current
          : current.map((row) => (row.id === user.id ? confirmed : row)),
      );
      setDetailsUser((current) => (current?.id === user.id ? confirmed : current));
      toast(t('admin.users.phoneConfirmedSuccess'), 'success');
    } catch (error) {
      console.error('[UsersPage] phone confirmation failed', error);
      toast(t('admin.users.phoneConfirmedError'), 'error');
    } finally {
      setConfirmingPhoneId(null);
    }
  };

  const toggleArchive = async (user: AdminUser) => {
    setBusyId(user.id);
    try {
      if (user.isArchived) {
        await unarchiveUser(user.id);
        toast(t('admin.users.unarchived'), 'success');
      } else {
        await archiveUser(user.id);
        toast(t('admin.users.archived'), 'success');
      }
      // Same guard as confirmPhone: after invalidation `current` is null
      // and the refetch owns the truth — never fabricate `(current ?? [])`.
      usersQ.mutate((current) =>
        current === null
          ? current
          : current.map((row) =>
              row.id === user.id ? { ...row, isArchived: !row.isArchived } : row,
            ),
      );
    } catch (error) {
      console.error('[UsersPage] archive toggle failed', error);
      toast(t('admin.users.actionError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.users.title')}
        description={t('admin.users.subtitle')}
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

      <div className={styles.statsGrid}>
        <StatCard
          label={t('admin.kpiUsers')}
          value={formatNumber(counts.total, locale)}
          delta={0}
          icon={<Users size={18} strokeWidth={1.8} aria-hidden="true" />}
          tone="primary"
        />
        <StatCard
          label={t('admin.users.roleUser')}
          value={formatNumber(counts.customers, locale)}
          delta={0}
          icon={<Users size={18} strokeWidth={1.8} aria-hidden="true" />}
          tone="info"
        />
        <StatCard
          label={t('admin.users.roleOwner')}
          value={formatNumber(counts.owners, locale)}
          delta={0}
          icon={<Users size={18} strokeWidth={1.8} aria-hidden="true" />}
          tone="accent"
        />
        <StatCard
          label={t('admin.users.newThisWeek')}
          value={formatNumber(counts.newThisWeek, locale)}
          delta={0}
          icon={<UserPlus size={18} strokeWidth={1.8} aria-hidden="true" />}
          tone="success"
        />
      </div>

      <div className={styles.toolbar}>
        <span className={styles.searchWrap}>
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t('admin.users.search')}
            ariaLabel={t('admin.users.search')}
          />
        </span>
        <Select
          label={t('admin.users.sortName')}
          value={sort}
          onChange={(event) => setSort(event.target.value as SortMode)}
          options={[
            { value: 'newest', label: t('admin.users.sortNewest') },
            { value: 'oldest', label: t('admin.users.sortOldest') },
            { value: 'name', label: t('admin.users.sortName') },
          ]}
        />
      </div>
      <div className={styles.toolbar}>
        <SegmentedControl<RoleFilter>
          size="sm"
          ariaLabel={t('admin.users.role')}
          value={roleFilter}
          onChange={setRoleFilter}
          options={[
            { value: 'all', label: t('admin.users.filterAllRoles') },
            { value: 'User', label: t('admin.users.roleUser') },
            { value: 'Owner', label: t('admin.users.roleOwner') },
            { value: 'admin', label: t('admin.users.roleAdmin') },
          ]}
        />
        <SegmentedControl<StatusFilter>
          size="sm"
          ariaLabel={t('admin.users.statusActive')}
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: t('admin.users.filterAllStatus') },
            { value: 'active', label: t('admin.users.statusActive') },
            { value: 'archived', label: t('admin.users.statusArchived') },
          ]}
        />
        <span className={styles.listMeta}>
          {formatNumber(visible.length, locale)} / {formatNumber(users.length, locale)}
        </span>
      </div>

      {!loading && users.length === 0 && usersQ.error ? (
        <EmptyState
          icon={<Users size={22} aria-hidden="true" />}
          title={t('admin.loadError')}
          body={usersQ.error instanceof Error ? usersQ.error.message : ''}
        />
      ) : !loading && visible.length === 0 ? (
        <EmptyState icon={<Users size={22} aria-hidden="true" />} title={t('admin.users.empty')} body="" />
      ) : (
        <ul className={styles.cardsGrid}>
          {visible.map((user) => (
            <li className={styles.entityCard} key={user.id} data-archived={user.isArchived || undefined}>
              <div className={styles.cardTop}>
                <Avatar name={user.userName || user.email || '?'} tone={0} size="md" />
                <div className={styles.cardIdentity}>
                  <span className={styles.cardTitle}>{user.userName || user.email || user.id}</span>
                  <span className={styles.cardSub}>{user.email ?? ''}</span>
                  {user.phoneNumber && <span className={styles.cardSub}>{user.phoneNumber}</span>}
                </div>
              </div>
              <div className={styles.cardPills}>
                <span className={`${styles.pill} ${rolePillClass(user)}`}>
                  {t('admin.users.roleMark')}: {t(roleLabelKey(user))}
                </span>
                <span
                  className={`${styles.pill} ${user.isArchived ? styles.pillDanger : styles.pillSuccess}`}
                >
                  {user.isArchived ? t('admin.users.statusArchived') : t('admin.users.statusActive')}
                </span>
                {user.phoneNumber && (
                  <span className={`${styles.pill} ${user.phoneNumberConfirmed ? styles.pillSuccess : styles.pillWarning}`}>
                    {user.phoneNumberConfirmed ? t('admin.users.phoneConfirmed') : t('admin.users.phoneUnconfirmed')}
                  </span>
                )}
                {isNewThisWeek(user) && (
                  <span className={`${styles.pill} ${styles.pillSuccess}`}>{t('admin.users.newBadge')}</span>
                )}
              </div>
              <div className={styles.cardStats}>
                <div className={styles.cardStat}>
                  <span className={styles.cardStatLabel}>{t('admin.users.joined')}</span>
                  <span className={styles.cardStatValue}>
                    {user.createdAt ? formatShortDate(user.createdAt, locale) : '—'}
                  </span>
                </div>
                <div className={styles.cardStat}>
                  <span className={styles.cardStatLabel}>{t('admin.users.role')}</span>
                  <span className={styles.cardStatValue}>{user.role ?? t(roleLabelKey(user))}</span>
                </div>
              </div>
              <div className={styles.cardActions}>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Eye size={14} strokeWidth={1.8} aria-hidden="true" />}
                  onClick={() => void openDetails(user)}
                >
                  {t('common.view')}
                </Button>
                {user.phoneNumber && user.phoneNumberConfirmed !== true && !user.isArchived && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={confirmingPhoneId === user.id}
                    onClick={() => void confirmPhone(user)}
                  >
                    {t('admin.users.confirmPhone')}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyId === user.id}
                  icon={
                    user.isArchived ? (
                      <ArchiveRestore size={14} strokeWidth={1.8} aria-hidden="true" />
                    ) : (
                      <Archive size={14} strokeWidth={1.8} aria-hidden="true" />
                    )
                  }
                  onClick={() => void toggleArchive(user)}
                >
                  {user.isArchived ? t('admin.users.unarchive') : t('admin.users.archive')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={detailsUser !== null}
        onClose={() => setDetailsUser(null)}
        title={t('admin.users.details')}
        closeLabel={t('common.close')}
      >
        {detailsUser && (
          <ul className={styles.list}>
            <li className={styles.listItem}>
              <Avatar name={detailsUser.userName || detailsUser.email || '?'} tone={0} size="sm" />
              <div className={styles.listMain}>
                <span className={styles.listTitle}>{detailsUser.userName || detailsUser.id}</span>
                <span className={styles.listMeta}>{detailsUser.email ?? ''}</span>
              </div>
              {detailsUser.role && (
                <span className={`${styles.pill} ${rolePillClass(detailsUser)}`}>{detailsUser.role}</span>
              )}
            </li>
            <li className={styles.listItem}>
              <div className={styles.listMain}>
                <span className={styles.listTitle}>{t('admin.driver.phone')}</span>
                <span className={styles.listMeta}>{detailsUser.phoneNumber ?? '—'}</span>
                {detailsUser.phoneNumber && (
                  <span className={`${styles.pill} ${detailsUser.phoneNumberConfirmed ? styles.pillSuccess : styles.pillWarning}`}>
                    {detailsUser.phoneNumberConfirmed ? t('admin.users.phoneConfirmed') : t('admin.users.phoneUnconfirmed')}
                  </span>
                )}
              </div>
              <div className={styles.listMain}>
                <span className={styles.listTitle}>{t('admin.users.joined')}</span>
                <span className={styles.listMeta}>
                  {detailsUser.createdAt ? formatShortDate(detailsUser.createdAt, locale) : '—'}
                </span>
              </div>
              <span
                className={`${styles.pill} ${detailsUser.isArchived ? styles.pillDanger : styles.pillSuccess}`}
              >
                {detailsUser.isArchived
                  ? t('admin.users.statusArchived')
                  : t('admin.users.statusActive')}
              </span>
              {detailsUser.phoneNumber && detailsUser.phoneNumberConfirmed !== true && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={confirmingPhoneId === detailsUser.id}
                  onClick={() => void confirmPhone(detailsUser)}
                >
                  {t('admin.users.confirmPhone')}
                </Button>
              )}
            </li>
          </ul>
        )}
      </Dialog>
    </div>
  );
}
