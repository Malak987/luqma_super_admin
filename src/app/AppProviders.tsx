import type { ReactNode } from 'react';
import { ThemeProvider } from '../theme/ThemeProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import { ToastProvider } from '../components/feedback/ToastProvider';
import { NewVersionBanner } from '../components/feedback/NewVersionBanner';
import { SessionProvider } from '../features/auth/session/SessionProvider';
import { PlatformRuntimeProvider } from '../features/platform/PlatformRuntime';

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  return (
    <ThemeProvider>
      <I18nProvider>
        {/* Polls /version.json and prompts a reload when a newer deploy
            exists, so an old tab never keeps running a stale bundle. */}
        <NewVersionBanner />
        <SessionProvider>
          <ToastProvider>
            {/* Centralized platform automation (watchers, notifications,
                audio, multi-tab coordination). Starts only after a
                successful Super Admin authentication and stops on logout. */}
            <PlatformRuntimeProvider>{children}</PlatformRuntimeProvider>
          </ToastProvider>
        </SessionProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
