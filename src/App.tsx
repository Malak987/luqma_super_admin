import { lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import { LoginRoute } from './features/auth/routes/LoginRoute';
import { RequireAuth } from './features/auth/routes/RequireAuth';
import { AdminLayout } from './features/admin/ui/AdminLayout';
import { NotFoundPage } from './features/not-found/NotFoundPage';

const AdminOverviewPage = lazy(() => import('./features/admin/ui/AdminOverviewPage'));
const StoresPage = lazy(() => import('./features/admin/ui/StoresPage'));
const PlatformOrdersPage = lazy(() => import('./features/admin/ui/PlatformOrdersPage'));
const AdsReviewPage = lazy(() => import('./features/admin/ui/AdsReviewPage'));
const UsersPage = lazy(() => import('./features/admin/ui/UsersPage'));
const AdminCommissionPage = lazy(() => import('./features/admin/ui/AdminCommissionPage'));
const CatalogPage = lazy(() => import('./features/admin/ui/CatalogPage'));
const AdminOffersPage = lazy(() => import('./features/admin/ui/AdminOffersPage'));
const AdminSettingsPage = lazy(() => import('./features/admin/ui/AdminSettingsPage'));

/**
 * Luqma Super Admin console — platform-wide routes only. Restaurant-scoped
 * Owner screens intentionally do not exist here; the Super Admin reaches
 * every restaurant through the platform endpoints instead.
 */
export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginRoute />} />
      <Route element={<RequireAuth />}>
        <Route element={<AdminLayout />}>
          <Route index element={<AdminOverviewPage />} />
          <Route path="stores" element={<StoresPage />} />
          <Route path="orders" element={<PlatformOrdersPage />} />
          <Route path="advertisements" element={<AdsReviewPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="commission" element={<AdminCommissionPage />} />
          <Route path="catalog" element={<CatalogPage />} />
          <Route path="offers" element={<AdminOffersPage />} />
          <Route path="settings" element={<AdminSettingsPage />} />
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
