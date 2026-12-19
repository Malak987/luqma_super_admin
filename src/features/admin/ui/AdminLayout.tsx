import { Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Crown, LogOut, Menu, WifiOff, X } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { Avatar } from '../../../components/ui/Primitives';
import { IconButton } from '../../../components/ui/IconButton';
import { LanguageSwitch } from '../../../components/ui/LanguageSwitch';
import { ThemeToggle } from '../../../components/ui/ThemeToggle';
import { Logo } from '../../../components/brand/Logo';
import { useToast } from '../../../components/feedback/ToastContext';
import { PageSkeleton } from '../../../app/PageSkeleton';
import { ErrorBoundary, RouteErrorFallback } from '../../../app/ErrorBoundary';
import { cx } from '../../../lib/cx';
import { currentNavItem, navigation } from '../../dashboard/navigation';
import { getPendingAdsQueue } from '../api/adminQueries';
import { OverdueOrderMonitor } from './OverdueOrderMonitor';
import { PlatformAlertsBell } from '../../platform/ui/PlatformAlertsBell';
import { usePlatformRuntime } from '../../platform/context';
import { platformOrderStore, type OrderStoreState } from '../../platform/orderStore';
import { formatNumber } from '../../../lib/format';
import { useSession, useAuthenticatedSession } from '../../auth/session/context';
import layoutStyles from '../../dashboard/DashboardLayout.module.css';
import sidebarStyles from '../../dashboard/Sidebar.module.css';
import styles from './Admin.module.css';

/**
 * Super Admin shell — same Luqma chrome as the Owner dashboard, but the
 * sidebar identity card is the platform itself (no single restaurant).
 */
export function AdminLayout() {
  const { t } = useI18n();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    setSidebarOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const current = currentNavItem(location.pathname);

  return (
    <div className={layoutStyles.app}>
      <AdminSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      {sidebarOpen && (
        <button
          type="button"
          className={layoutStyles.overlay}
          aria-label={t('a11y.closeSidebar')}
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <div className={layoutStyles.main}>
        <header className={styles.topbar}>
          <span className={styles.menuButton}>
            <IconButton label={t('a11y.openSidebar')} onClick={() => setSidebarOpen(true)}>
              <Menu size={18} strokeWidth={1.8} aria-hidden="true" />
            </IconButton>
          </span>
          <h1 className={styles.topbarTitle}>
            {current ? t(current.labelKey) : t('admin.console')}
          </h1>
          <span className={styles.topbarSpacer} />
          <PlatformAlertsBanners />
          <span className={styles.consoleChip} aria-label={t('admin.console')} title={t('admin.console')}>
            <Crown size={13} strokeWidth={2} aria-hidden="true" />
            <span className={styles.consoleLabel}>{t('admin.console')}</span>
          </span>
          <LanguageSwitch />
          <ThemeToggle />
          <PlatformAlertsBell />
        </header>
        <OverdueOrderMonitor />
        <main className={layoutStyles.content}>
          {/* Keyed by route: a crash on one screen must never stick to the
              rest of the console — leaving the page remounts the boundary. */}
          <ErrorBoundary key={location.pathname} fallback={<RouteErrorFallback />}>
            <Suspense fallback={<PageSkeleton />}>
              <div className={layoutStyles.pageTransition} key={location.pathname}>
                <Outlet />
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>
        <footer className={layoutStyles.footer}>
          <span className={layoutStyles.copyright}>
            {t('app.name')} · {t('admin.console')}
          </span>
        </footer>
      </div>
    </div>
  );
}

function AdminSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const session = useAuthenticatedSession();
  const { signOut } = useSession();
  const roleKey = session.user.role === 'Admin' ? 'role.Admin' : 'role.SuperAdmin';

  // Pending-approvals badge on the Ads nav item. Shares the ONE cached
  // pending-ads queue with the overview and the ads page (SWR — a cold
  // cache costs the bounded per-store fan-out once per TTL, warm mounts
  // cost zero requests; there is no 60s polling loop here anymore).
  const [pendingAds, setPendingAds] = useState(0);
  useEffect(() => {
    let alive = true;
    getPendingAdsQueue()
      .then((queue) => {
        if (alive) setPendingAds(queue.pendingCount);
      })
      .catch(() => {
        /* badge stays hidden */
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <aside
      id="app-sidebar"
      className={cx(sidebarStyles.sidebar, open && sidebarStyles.open)}
      aria-label={t('a11y.mainNavigation')}
    >
      <div className={sidebarStyles.brandRow}>
        <Link to="/" className={sidebarStyles.brandLink} onClick={onClose} aria-label={t('admin.nav.overview')}>
          <Logo className={sidebarStyles.logo} />
        </Link>
        <IconButton
          id="sidebar-close-button"
          label={t('a11y.closeSidebar')}
          className={sidebarStyles.closeButton}
          onClick={onClose}
        >
          <X size={18} strokeWidth={1.8} aria-hidden="true" />
        </IconButton>
      </div>

      <nav className={sidebarStyles.nav}>
        {navigation.map((group) => (
          <div key={group.titleKey}>
            <p className={sidebarStyles.groupLabel}>{t(group.titleKey)}</p>
            <ul className={sidebarStyles.list}>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onClose}
                      className={({ isActive }) =>
                        cx(sidebarStyles.navItem, isActive && sidebarStyles.navItemActive)
                      }
                    >
                      <Icon className={sidebarStyles.navIcon} size={18} strokeWidth={1.8} aria-hidden="true" />
                      <span className={sidebarStyles.navLabel}>{t(item.labelKey)}</span>
                      {item.to === '/advertisements' && pendingAds > 0 && (
                        <span className={sidebarStyles.navBadge}>{formatNumber(pendingAds, locale)}</span>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className={sidebarStyles.bottom}>
        <div className={sidebarStyles.previewCard}>
          <span className={sidebarStyles.previewIcon} aria-hidden="true">
            <Crown size={15} strokeWidth={1.8} />
          </span>
          <div className={sidebarStyles.previewCopy}>
            <p className={sidebarStyles.previewTitle}>{t('admin.console')}</p>
            <p className={sidebarStyles.previewText}>{t('app.tagline')}</p>
          </div>
        </div>

        <button
          type="button"
          className={sidebarStyles.backToLogin}
          onClick={() => {
            const logoutResult = signOut();
            onClose();
            toast(t('auth.signedOut'), 'info');
            navigate('/login');
            void logoutResult.then((remoteSucceeded) => {
              if (!remoteSucceeded) {
                toast(t('auth.remoteLogoutFailed'), 'error');
              }
            });
          }}
        >
          <LogOut size={15} strokeWidth={1.8} aria-hidden="true" />
          <span>{t('topbar.signOut')}</span>
        </button>

        <Link to="/settings" className={sidebarStyles.profile} onClick={onClose}>
          <Avatar name={session.user.userName} tone={0} />
          <span className={sidebarStyles.profileCopy}>
            <span className={sidebarStyles.profileName} dir="auto">
              {session.user.userName}
            </span>
            <span className={sidebarStyles.profileRole}>{t(roleKey)}</span>
          </span>
        </Link>
      </div>
    </aside>
  );
}

export function AdminPageShell({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/**
 * Global connectivity + synchronization-health banners. Reads the shared
 * order store (no requests) and the runtime's connectivity state.
 */
function subscribeOrderStore(listener: () => void): () => void {
  return platformOrderStore.subscribe(listener);
}

function getOrderStoreState(): OrderStoreState {
  return platformOrderStore.getSnapshot();
}

function PlatformAlertsBanners() {
  const { t, locale } = useI18n();
  const { online, reconcileOrdersNow } = usePlatformRuntime();
  const storeState = useSyncExternalStore(subscribeOrderStore, getOrderStoreState, getOrderStoreState);

  if (!online) {
    return (
      <span className={styles.offlineChip} role="status">
        <WifiOff size={13} strokeWidth={2} aria-hidden="true" />
        {t('platform.offline.title')}
      </span>
    );
  }
  if (storeState.degraded) {
    return (
      <button
        type="button"
        className={styles.degradedChip}
        role="status"
        title={t('platform.degraded.body', { reason: storeState.degraded.reason })}
        onClick={() => reconcileOrdersNow()}
      >
        {t('platform.degraded.title')}
      </button>
    );
  }
  if (storeState.unresolved.size > 0) {
    return (
      <Link className={styles.degradedChip} to="/orders">
        {t('platform.unresolved.title', { count: formatNumber(storeState.unresolved.size, locale) })}
      </Link>
    );
  }
  return null;
}
