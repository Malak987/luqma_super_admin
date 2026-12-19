import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Bell, BellOff, BellRing, Check, Play, Volume2, VolumeX, X } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import type { TranslationKey } from '../../../i18n/en';
import { formatNumber } from '../../../lib/format';
import { useOnClickOutside } from '../../../lib/hooks';
import { platformAudio } from '../audioManager';
import { platformNotifications, type NotificationsState } from '../notificationsManager';
import { usePlatformRuntime } from '../context';
import styles from './PlatformAlerts.module.css';

function subscribeNotifications(listener: () => void): () => void {
  return platformNotifications.subscribe(listener);
}

function getNotificationsSnapshot(): NotificationsState {
  return platformNotifications.getState();
}

function subscribeAudio(listener: () => void): () => void {
  return platformAudio.subscribe(listener);
}

function getAudioSnapshot() {
  return platformAudio.getState();
}

function notificationTime(createdAt: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(createdAt));
  } catch {
    return '';
  }
}

/**
 * Topbar notification bell: unread counter, history, acknowledgment,
 * mark-all-read, sound controls (mute / stop ringing / test), native
 * permission opt-in (user gesture), autoplay-blocked warning, and direct
 * navigation to the related record.
 */
export function PlatformAlertsBell() {
  const { t, locale } = useI18n();
  const runtime = usePlatformRuntime();
  const notifications = useSyncExternalStore(
    subscribeNotifications,
    getNotificationsSnapshot,
    getNotificationsSnapshot,
  );
  const audio = useSyncExternalStore(subscribeAudio, getAudioSnapshot, getAudioSnapshot);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useOnClickOutside(wrapRef, () => setOpen(false), open);

  const nativePermission =
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

  // Close the panel with Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const unread = notifications.unread;
  const entries = notifications.entries;

  const chip = (label: string, active: boolean, onClick: () => void, icon: ReactNode) => (
    <button
      type="button"
      className={styles.controlChip}
      data-active={active}
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        className={styles.bell}
        data-ringing={audio.ringing}
        aria-label={
          unread > 0
            ? `${t('platform.alerts.title')} — ${t('platform.alerts.unread', { count: formatNumber(unread, locale) })}`
            : t('platform.alerts.open')
        }
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {audio.ringing ? (
          <BellRing size={17} strokeWidth={1.9} aria-hidden="true" />
        ) : (
          <Bell size={17} strokeWidth={1.9} aria-hidden="true" />
        )}
        {unread > 0 && (
          <span className={styles.badge}>{unread > 99 ? '99+' : formatNumber(unread, locale)}</span>
        )}
      </button>

      {open && (
        <div className={styles.panel} role="dialog" aria-label={t('platform.alerts.title')}>
          <div className={styles.panelHeader}>
            <p className={styles.panelTitle}>{t('platform.alerts.title')}</p>
            <div className={styles.panelActions}>
              {unread > 0 && (
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={() => runtime.markAllNotificationsRead()}
                >
                  {t('platform.alerts.markAllRead')}
                </button>
              )}
              <button
                type="button"
                className={styles.linkButton}
                aria-label={t('common.close')}
                onClick={() => setOpen(false)}
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className={styles.controls}>
            {chip(
              audio.preferences.muted ? t('platform.alerts.unmute') : t('platform.alerts.mute'),
              !audio.preferences.muted,
              () => platformAudio.toggleMuted(),
              audio.preferences.muted ? (
                <VolumeX size={13} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <Volume2 size={13} strokeWidth={1.9} aria-hidden="true" />
              ),
            )}
            {chip(
              audio.preferences.enabled
                ? t('platform.alerts.disableAlerts')
                : t('platform.alerts.enableAlerts'),
              audio.preferences.enabled,
              () => platformAudio.setPreferences({ enabled: !audio.preferences.enabled }),
              <BellOff size={13} strokeWidth={1.9} aria-hidden="true" />,
            )}
            {audio.ringing &&
              chip(
                t('platform.alerts.stopRinging'),
                false,
                () => {
                  platformAudio.stopRinging();
                  runtime.markAllNotificationsRead();
                },
                <X size={13} strokeWidth={1.9} aria-hidden="true" />,
              )}
            {chip(
              t('platform.alerts.testSound'),
              false,
              () => platformAudio.testSound(),
              <Play size={13} strokeWidth={1.9} aria-hidden="true" />,
            )}
            {nativePermission !== 'granted' && nativePermission !== 'unsupported' && (
              chip(
                t('platform.alerts.nativeEnable'),
                false,
                () => void runtime.requestNativePermission(),
                <Bell size={13} strokeWidth={1.9} aria-hidden="true" />,
              )
            )}
          </div>

          {audio.autoplayBlocked && (
            <div className={styles.warningStrip} role="status">
              <BellRing size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>{t('platform.alerts.soundBlocked')}</span>
            </div>
          )}
          {nativePermission === 'denied' && (
            <div className={styles.warningStrip} role="status">
              <BellOff size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>{t('platform.alerts.nativeDenied')}</span>
            </div>
          )}
          {nativePermission === 'unsupported' && (
            <div className={styles.warningStrip} role="status">
              <BellOff size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>{t('platform.alerts.nativeUnsupported')}</span>
            </div>
          )}

          {entries.length === 0 ? (
            <div className={styles.empty}>{t('platform.alerts.empty')}</div>
          ) : (
            <ul className={styles.list}>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    className={styles.item}
                    data-read={entry.read}
                    onClick={() => {
                      runtime.openNotification(entry.id);
                    }}
                  >
                    <span
                      className={styles.itemDot}
                      data-severity={entry.severity}
                      aria-hidden="true"
                    />
                    <span className={styles.itemBody}>
                      <span className={styles.itemTitle}>
                        {t(entry.titleKey as TranslationKey, entry.params)}
                        {entry.count > 1 ? ` ×${formatNumber(entry.count, locale)}` : ''}
                      </span>
                      <span className={styles.itemText}>
                        {t(entry.bodyKey as TranslationKey, entry.params)} ·{' '}
                        {notificationTime(entry.createdAt, locale)}
                      </span>
                    </span>
                    {entry.read && (
                      <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
