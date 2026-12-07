import {
  AlertTriangle,
  Info,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Shield,
  User,
} from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { SectionCard } from '../../../components/ui/Panel';
import { Avatar, Badge } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import { useProfile } from '../session/context';
import styles from './ProfileSettingsCard.module.css';

/**
 * Strictly read-only Owner profile card backed by GET /api/Account/GetProfile
 * via `useProfile()`. Never renders editable inputs, photo uploads, or
 * UpdateProfile actions, and never exposes internal User IDs.
 */
export function ProfileSettingsCard() {
  const { t } = useI18n();
  const { profile, status, reload } = useProfile();

  if (status === 'loading' || status === 'idle') {
    return (
      <SectionCard
        title={t('settings.profileTitle')}
        subtitle={t('settings.profileSubtitle')}
        className={styles.card}
      >
        <div className={styles.loading} aria-busy="true" aria-label={t('profile.loading')}>
          <span className={styles.skeletonAvatar} />
          <span className={styles.skeletonLine} />
          <span className={styles.skeletonLine} />
          <span className={styles.skeletonLineShort} />
        </div>
      </SectionCard>
    );
  }

  if (status === 'error' || !profile) {
    return (
      <SectionCard
        title={t('settings.profileTitle')}
        subtitle={t('settings.profileSubtitle')}
        className={styles.card}
      >
        <div className={styles.loadError} role="alert">
          <span className={styles.errorIcon} aria-hidden="true">
            <AlertTriangle size={18} strokeWidth={1.8} />
          </span>
          <div>
            <p className={styles.errorTitle}>{t('profile.loadErrorTitle')}</p>
            <p className={styles.errorBody}>{t('profile.loadErrorBody')}</p>
          </div>
        </div>
        <div className={styles.errorActions}>
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void reload()}
          >
            {t('profile.retry')}
          </Button>
        </div>
      </SectionCard>
    );
  }

  return (
    <SectionCard
      title={t('settings.profileTitle')}
      subtitle={t('settings.profileSubtitle')}
      className={styles.card}
      action={
        <div className={styles.headerActions}>
          <Badge tone="neutral">{t('profile.readOnlyBadge')}</Badge>
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void reload()}
          >
            {t('profile.refresh')}
          </Button>
        </div>
      }
    >
      <div className={styles.profileHead}>
        <Avatar name={profile.name} tone={0} size="lg" />
        <div className={styles.profileCopy}>
          <p className={styles.profileName} dir="auto">
            {profile.name}
          </p>
          <p className={styles.profileEmail} dir="ltr">
            {profile.email}
          </p>
          <div className={styles.profileMeta}>
            <span className={styles.role}>{t('role.Owner')}</span>
            <Badge tone={profile.emailConfirmed ? 'success' : 'warning'} dot>
              {profile.emailConfirmed ? t('profile.emailConfirmed') : t('profile.emailPending')}
            </Badge>
          </div>
        </div>
      </div>

      <dl className={styles.detailsGrid}>
        <div className={styles.detailRow}>
          <span className={styles.detailIcon} aria-hidden="true">
            <User size={15} strokeWidth={1.8} />
          </span>
          <div className={styles.detailContent}>
            <dt className={styles.detailLabel}>{t('settings.fullName')}</dt>
            <dd className={styles.detailValue} dir="auto">
              {profile.name || t('profile.notProvided')}
            </dd>
          </div>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.detailIcon} aria-hidden="true">
            <Mail size={15} strokeWidth={1.8} />
          </span>
          <div className={styles.detailContent}>
            <dt className={styles.detailLabel}>{t('settings.email')}</dt>
            <dd className={styles.detailValue} dir="ltr">
              {profile.email || t('profile.notProvided')}
            </dd>
          </div>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.detailIcon} aria-hidden="true">
            <Phone size={15} strokeWidth={1.8} />
          </span>
          <div className={styles.detailContent}>
            <dt className={styles.detailLabel}>{t('settings.phone')}</dt>
            <dd className={styles.detailValue} dir="ltr">
              {profile.phoneNumber.trim() || t('profile.notProvided')}
            </dd>
          </div>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.detailIcon} aria-hidden="true">
            <Shield size={15} strokeWidth={1.8} />
          </span>
          <div className={styles.detailContent}>
            <dt className={styles.detailLabel}>{t('settings.role')}</dt>
            <dd className={styles.detailValue}>{t('role.Owner')}</dd>
          </div>
        </div>

        <div className={styles.detailRowFull}>
          <span className={styles.detailIcon} aria-hidden="true">
            <MapPin size={15} strokeWidth={1.8} />
          </span>
          <div className={styles.detailContent}>
            <dt className={styles.detailLabel}>{t('settings.address')}</dt>
            <dd className={styles.detailValue} dir="auto">
              {profile.address.trim() || t('profile.notProvided')}
            </dd>
          </div>
        </div>
      </dl>

      <p className={styles.readOnlyNote}>
        <Info size={13} strokeWidth={1.8} aria-hidden="true" />
        <span>{t('profile.readOnlyNote')}</span>
      </p>
    </SectionCard>
  );
}
