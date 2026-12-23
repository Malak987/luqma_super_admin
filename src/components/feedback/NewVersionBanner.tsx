import { useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useI18n } from '../../i18n/context';
import { useDeployVersion } from '../../lib/version';
import styles from './NewVersionBanner.module.css';

/**
 * Shown when a newer deploy is detected while this tab is still running
 * the previous bundle (see `useDeployVersion`). Reloading fetches the
 * fresh index.html + assets, so fixes actually reach the user instead
 * of an old tab silently keeping stale behavior.
 */
export function NewVersionBanner() {
  const { t } = useI18n();
  const { hasNewVersion } = useDeployVersion();
  const [dismissed, setDismissed] = useState(false);

  if (!hasNewVersion || dismissed) return null;

  return (
    <div className={styles.banner} role="alert">
      <span className={styles.text}>
        <strong>{t('app.newVersion.title')}</strong>
        <span>{t('app.newVersion.body')}</span>
      </span>
      <span className={styles.actions}>
        <button
          type="button"
          className={styles.primary}
          onClick={() => window.location.reload()}
        >
          <RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />
          {t('app.newVersion.action')}
        </button>
        <button
          type="button"
          className={styles.ghost}
          aria-label={t('app.newVersion.dismiss')}
          onClick={() => setDismissed(true)}
        >
          <X size={16} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}
