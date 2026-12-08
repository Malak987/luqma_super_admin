import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { useSilentRefresh } from '../../../lib/hooks';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Crown, LogOut, Menu, X } from 'lucide-react';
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
import { getAllStores, getStoreAdvertisementsAdmin } from '../api/admin.api';
import { OverdueOrderMonitor } from './OverdueOrderMonitor';
import { adDisplayStatus, mergeAdvertisements } from '../domain/admin';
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
          <span className={styles.consoleChip} aria-label={t('admin.console')} title={t('admin.console')}>
            <Crown size={13} strokeWidth={2} aria-hidden="true" />
            <span className={styles.consoleLabel}>{t('admin.console')}</span>
          </span>
          <LanguageSwitch />
          <ThemeToggle />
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
  const [pendingAds, setPendingAds] = useState(0);

  // Pending-approvals badge on the Ads nav item. The public ads feed hides
  // pending ads, so the count merges every store's pending queue (same
  // approach as the overview + AdsReviewPage). Best-effort: any failure
  // just hides the badge. Refreshed silently every 60s like the pages.
  const refreshPendingAds = useCallback(async () => {
    try {
      const storesPage = await getAllStores({ pageSize: 100 });
      const lists = await Promise.all(
        storesPage.items.map((store) => getStoreAdvertisementsAdmin(store.id, false).catch(() => [])),
      );
      const merged = mergeAdvertisements([], lists.flat());
      setPendingAds(merged.filter((ad) => adDisplayStatus(ad) === 'pending').length);
    } catch {
      /* badge stays hidden */
    }
  }, []);

  useEffect(() => {
    void refreshPendingAds();
  }, [refreshPendingAds]);

  useSilentRefresh(refreshPendingAds);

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
