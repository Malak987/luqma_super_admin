import { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useI18n } from '../../i18n/context';
import { useBodyScrollLock, useEscapeKey, useMediaQuery } from '../../lib/hooks';
import { PageSkeleton } from '../../app/PageSkeleton';
import { ErrorBoundary, RouteErrorFallback } from '../../app/ErrorBoundary';
import { NotificationsProvider } from '../notifications/NotificationsProvider';
import { TableTimerWatcher } from '../tables/ui/TableTimerWatcher';
import { PromoExpiryWatcher } from '../advertisements/ui/PromoExpiryWatcher';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { prefetchRouteWhenIdle } from './routePrefetch';
import styles from './DashboardLayout.module.css';

export function DashboardLayout() {
  const { t } = useI18n();
  const location = useLocation();
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useBodyScrollLock(sidebarOpen && !isDesktop);
  useEscapeKey(() => setSidebarOpen(false), sidebarOpen);

  useEffect(() => {
    setSidebarOpen(false);
    window.scrollTo(0, 0);
    mainRef.current?.focus();
  }, [location.pathname]);

  // Orders is the most-visited page: warm its chunk while the browser is
  // idle so opening it later is instant, at zero cost to the first paint.
  useEffect(() => {
    prefetchRouteWhenIdle('/orders');
  }, []);

  useEffect(() => {
    if (!sidebarOpen || isDesktop) {
      return;
    }

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const sidebar = document.getElementById('app-sidebar');
    const timer = window.setTimeout(() => {
      document.getElementById('sidebar-close-button')?.focus();
    }, 60);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !sidebar) {
        return;
      }
      const focusable = Array.from(
        sidebar.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => item.offsetParent !== null);
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [isDesktop, sidebarOpen]);

  useEffect(() => {
    if (isDesktop) {
      setSidebarOpen(false);
    }
  }, [isDesktop]);

  return (
    <NotificationsProvider>
    <TableTimerWatcher />
    <PromoExpiryWatcher />
    <div className={styles.app}>
      <a className="skip-link" href="#main-content">
        {t('a11y.skipToContent')}
      </a>

      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {sidebarOpen && (
        <button
          type="button"
          className={styles.overlay}
          aria-label={t('a11y.closeSidebar')}
          tabIndex={-1}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className={styles.main}>
        <Topbar onOpenMenu={() => setSidebarOpen(true)} />

        <main ref={mainRef} id="main-content" className={styles.content} tabIndex={-1}>
          <ErrorBoundary fallback={<RouteErrorFallback />}>
            <Suspense fallback={<PageSkeleton />}>
              <div key={location.pathname} className={styles.pageTransition}>
                <Outlet />
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>

        <footer className={styles.footer}>
          <p>
            {t('footer.support')}:{' '}
            <a className={styles.footerLink} href="tel:+201555631439">
              <bdi>01555631439</bdi>
            </a>{' '}
            ·{' '}
            <a
              className={styles.footerLink}
              href="https://wa.me/201555631439"
              target="_blank"
              rel="noreferrer"
            >
              {t('footer.whatsapp')}
            </a>
          </p>
          <p className={styles.copyright}>{t('footer.rights')}</p>
        </footer>
      </div>
    </div>
    </NotificationsProvider>
  );
}
