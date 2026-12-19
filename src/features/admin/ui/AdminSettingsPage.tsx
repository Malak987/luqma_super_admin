import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Crown,
  Database,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  Volume2,
} from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import type { TranslationKey } from '../../../i18n/en';
import { useToast } from '../../../components/feedback/ToastContext';
import { Button } from '../../../components/ui/Button';
import { Input, Select } from '../../../components/ui/Field';
import { EmptyState, PageHeader, SectionCard } from '../../../components/ui/Panel';
import { StatCard } from '../../../components/ui/StatCard';
import { Switch } from '../../../components/ui/Primitives';
import { formatNumber } from '../../../lib/format';
import { getAdminProfile, updateAdminProfile, type AdminProfile } from '../api/admin.api';
import { useAuthenticatedSession } from '../../auth/session/context';
import { usePlatformRuntime } from '../../platform/context';
import { CUSTOMER_APPROVAL_CAPABILITY } from '../../platform/customerWatcher';
import { platformAudio } from '../../platform/audioManager';
import styles from './Admin.module.css';

function formatTime(value: number | null, locale: string): string {
  if (value === null) return '—';
  return formatDateTime(value, locale);
}

function formatDateTime(value: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return new Date(value).toISOString();
  }
}

/**
 * Super Admin settings: profile + the platform automation control surface —
 * monitoring status, sound & native notification controls, and the
 * customer-approval automation section (capability notice, Dry Run, pause,
 * waiting period, stats, manual review queue and the local audit log).
 */
export default function AdminSettingsPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const session = useAuthenticatedSession();
  const runtime = usePlatformRuntime();
  const [profile, setProfile] = useState<AdminProfile | null>(null);
  const [form, setForm] = useState({ userName: '', email: '', phoneNumber: '', address: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getAdminProfile();
      setProfile(data);
      setForm({
        userName: data.userName ?? session.user.userName,
        email: data.email ?? '',
        phoneNumber: data.phoneNumber ?? '',
        address: data.address ?? '',
      });
    } catch {
      toast(t('admin.loadError'), 'error');
    } finally {
      setLoading(false);
    }
  }, [session.user.userName, t, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    try {
      await updateAdminProfile(form);
      toast(t('admin.settings.saved'), 'success');
      await load();
    } catch {
      toast(t('admin.settings.saveError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const approve = async (customerId: string) => {
    setApprovingId(customerId);
    try {
      const result = await runtime.approveCustomer(customerId);
      if (result.ok) toast(t('platform.approval.approved'), 'success');
      else toast(t('platform.approval.approveError', { reason: result.reason }), 'error');
    } finally {
      setApprovingId(null);
    }
  };

  const audio = platformAudio.getState();
  const approval = runtime.approvalSettings;
  const queue = runtime.customerQueue;
  const regularQueue = queue.filter((entry) => !entry.backlog);
  const backlog = queue.filter((entry) => entry.backlog);

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.settings.title')}
        description={t('admin.settings.subtitle')}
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

      <SectionCard title={t('admin.settings.title')} subtitle={t('admin.settings.subtitle')}>
        <p className={styles.banner}>
          <Crown size={16} strokeWidth={1.9} aria-hidden="true" />
          {t('admin.settings.role')}: {profile?.role ?? session.user.role}
        </p>
        <div className={styles.formGrid}>
          <Input label={t('admin.settings.name')} value={form.userName} onChange={(e) => setForm({ ...form, userName: e.target.value })} />
          <Input label={t('admin.settings.email')} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label={t('admin.settings.phone')} value={form.phoneNumber} onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })} />
          <Input label={t('admin.settings.address')} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </div>
        <div className={styles.dialogActions}>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </div>
      </SectionCard>

      {/* ---------------- Platform monitoring ---------------- */}
      <SectionCard title={t('platform.monitoring.title')} subtitle={t('platform.monitoring.sub')}>
        <div className={styles.statsGrid}>
          <StatCard
            label={t('platform.monitoring.connectivity')}
            value={runtime.online ? t('platform.monitoring.online') : t('platform.monitoring.offline')}
            delta={0}
            icon={<Activity size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone={runtime.online ? 'success' : 'primary'}
          />
          <StatCard
            label={t('platform.monitoring.mode')}
            value={t(
              (runtime.leaderMode === 'locks'
                ? 'platform.monitoring.modeLocks'
                : runtime.leaderMode === 'heartbeat'
                  ? 'platform.monitoring.modeHeartbeat'
                  : runtime.leaderMode === 'local'
                    ? 'platform.monitoring.modeLocal'
                    : 'platform.monitoring.modeNone') as TranslationKey,
            )}
            delta={0}
            icon={<ShieldAlert size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone={runtime.isLeader ? 'accent' : 'info'}
            hint={runtime.isLeader ? t('platform.monitoring.leader') : t('platform.monitoring.follower')}
          />
          <StatCard
            label={t('platform.monitoring.orderPhase')}
            value={t(
              (`platform.monitoring.phase.${runtime.orderStats.phase}` as TranslationKey),
            )}
            delta={0}
            icon={<RefreshCw size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone={runtime.orderStats.phase === 'running' ? 'success' : 'accent'}
            hint={`${t('platform.monitoring.requests')}: ${formatNumber(runtime.orderStats.requests, locale)}`}
          />
          <StatCard
            label={t('platform.monitoring.customerWatcher')}
            value={runtime.customerStats.running ? t('platform.approval.statusRunning') : t('platform.approval.statusStopped')}
            delta={0}
            icon={<Database size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone={runtime.customerStats.running ? 'success' : 'info'}
            hint={`${t('platform.monitoring.customerChecks')}: ${formatNumber(runtime.customerStats.checks, locale)}`}
          />
        </div>

        <ul className={styles.list}>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.monitoring.lastPoll')}</span>
              <span className={styles.listMeta}>
                {formatTime(runtime.orderStats.lastPollAt, locale)} ·{' '}
                {t('platform.monitoring.polls')}: {formatNumber(runtime.orderStats.polls, locale)} ·{' '}
                {t('platform.monitoring.failures')}: {formatNumber(runtime.orderStats.consecutiveFailures, locale)}
              </span>
            </span>
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.monitoring.nextPoll')}</span>
              <span className={styles.listMeta}>{formatTime(runtime.orderStats.nextPollAt, locale)}</span>
            </span>
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.approval.lastCheck')}</span>
              <span className={styles.listMeta}>
                {formatTime(runtime.customerStats.lastCheckAt, locale)} ·{' '}
                {t('platform.monitoring.customerReq')}:{' '}
                {formatNumber(runtime.customerStats.requests, locale)}
              </span>
            </span>
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.approval.nextCheck')}</span>
              <span className={styles.listMeta}>{formatTime(runtime.customerStats.nextCheckAt, locale)}</span>
            </span>
          </li>
        </ul>

        <div className={styles.dialogActions}>
          <Button variant="secondary" size="sm" onClick={() => runtime.reconcileOrdersNow()}>
            {t('platform.monitoring.reconcileNow')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => runtime.checkCustomersNow()}>
            {t('platform.monitoring.checkNow')}
          </Button>
        </div>
      </SectionCard>

      {/* ---------------- Sound & alerts ---------------- */}
      <SectionCard title={t('platform.audio.title')} subtitle={t('platform.audio.sub')}>
        <ul className={styles.list}>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.alerts.enableAlerts')}</span>
              <span className={styles.listMeta}>
                {audio.preferences.muted ? t('platform.alerts.mute') : t('platform.alerts.unmute')}
                {' · '}
                {t('platform.alerts.repeatInterval')}:{' '}
                {t(
                  (audio.preferences.repeatMs === 5_000
                    ? 'platform.alerts.repeat5s'
                    : audio.preferences.repeatMs === 15_000
                      ? 'platform.alerts.repeat15s'
                      : audio.preferences.repeatMs === 30_000
                        ? 'platform.alerts.repeat30s'
                        : audio.preferences.repeatMs === 60_000
                          ? 'platform.alerts.repeat60s'
                          : 'platform.alerts.repeat10s') as TranslationKey,
                )}
              </span>
            </span>
            <Switch
              checked={audio.preferences.enabled}
              label={t('platform.alerts.enableAlerts')}
              onChange={(next) => platformAudio.setPreferences({ enabled: next })}
            />
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.alerts.mute')}</span>
              <span className={styles.listMeta}>{t('platform.alerts.testSound')}</span>
            </span>
            <Switch
              checked={!audio.preferences.muted}
              label={t('platform.alerts.mute')}
              onChange={() => platformAudio.toggleMuted()}
            />
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.alerts.categoryOrder')}</span>
            </span>
            <Switch
              checked={audio.preferences.categories.order}
              label={t('platform.alerts.categoryOrder')}
              onChange={(next) =>
                platformAudio.setPreferences({ categories: { ...audio.preferences.categories, order: next } })
              }
            />
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.alerts.categoryRegistration')}</span>
            </span>
            <Switch
              checked={audio.preferences.categories.registration}
              label={t('platform.alerts.categoryRegistration')}
              onChange={(next) =>
                platformAudio.setPreferences({
                  categories: { ...audio.preferences.categories, registration: next },
                })
              }
            />
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.alerts.categoryAdmin')}</span>
            </span>
            <Switch
              checked={audio.preferences.categories.admin}
              label={t('platform.alerts.categoryAdmin')}
              onChange={(next) =>
                platformAudio.setPreferences({ categories: { ...audio.preferences.categories, admin: next } })
              }
            />
          </li>
        </ul>

        <div className={styles.dialogActions}>
          <Select
            label={t('platform.alerts.repeatInterval')}
            value={String(audio.preferences.repeatMs)}
            onChange={(event) => platformAudio.setPreferences({ repeatMs: Number(event.target.value) })}
            options={[
              { value: '5000', label: t('platform.alerts.repeat5s') },
              { value: '10000', label: t('platform.alerts.repeat10s') },
              { value: '15000', label: t('platform.alerts.repeat15s') },
              { value: '30000', label: t('platform.alerts.repeat30s') },
              { value: '60000', label: t('platform.alerts.repeat60s') },
            ]}
          />
          <Button variant="secondary" size="sm" icon={<Volume2 size={14} strokeWidth={1.8} aria-hidden="true" />} onClick={() => platformAudio.testSound()}>
            {t('platform.alerts.testSound')}
          </Button>
          {audio.ringing && (
            <Button variant="danger" size="sm" onClick={() => platformAudio.stopRinging()}>
              {t('platform.alerts.stopRinging')}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => void runtime.requestNativePermission()}>
            {t('platform.alerts.nativeEnable')}
          </Button>
        </div>
        {audio.autoplayBlocked && (
          <p className={styles.banner} role="status">
            {t('platform.alerts.soundBlocked')}
          </p>
        )}
        {typeof Notification !== 'undefined' && Notification.permission === 'denied' && (
          <p className={styles.banner} role="status">
            {t('platform.alerts.nativeDenied')}
          </p>
        )}
      </SectionCard>

      {/* ---------------- Customer approval automation ---------------- */}
      <SectionCard title={t('platform.approval.title')} subtitle={t('platform.approval.sub')}>
        <p className={styles.banner}>
          <ShieldAlert size={16} strokeWidth={1.9} aria-hidden="true" />
          {t(CUSTOMER_APPROVAL_CAPABILITY.reasonKey)}
        </p>

        <ul className={styles.list}>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.approval.autoToggle')}</span>
              <span className={styles.listMeta}>{t('platform.approval.unsupportedReason')}</span>
            </span>
            <Switch
              checked={approval.enabled && CUSTOMER_APPROVAL_CAPABILITY.autoApprovalSupported}
              disabled={!CUSTOMER_APPROVAL_CAPABILITY.autoApprovalSupported}
              label={t('platform.approval.autoToggle')}
              onChange={(next) => runtime.updateApprovalSettings({ enabled: next })}
            />
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('platform.approval.dryRun')}</span>
              <span className={styles.listMeta}>{t('platform.approval.dryRunNotice')}</span>
            </span>
            <Switch
              checked={approval.dryRun}
              label={t('platform.approval.dryRun')}
              onChange={(next) => runtime.updateApprovalSettings({ dryRun: next })}
            />
          </li>
          <li className={styles.listItem}>
            <span className={styles.listMain}>
              <span className={styles.listTitle}>
                {approval.paused ? t('platform.approval.resume') : t('platform.approval.pause')}
              </span>
              <span className={styles.listMeta}>
                {approval.paused ? t('platform.approval.statusStopped') : t('platform.approval.statusRunning')}
              </span>
            </span>
            <Button
              variant="secondary"
              size="sm"
              icon={
                approval.paused ? (
                  <PlayCircle size={14} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <PauseCircle size={14} strokeWidth={1.8} aria-hidden="true" />
                )
              }
              onClick={() => runtime.updateApprovalSettings({ paused: !approval.paused })}
            >
              {approval.paused ? t('platform.approval.resume') : t('platform.approval.pause')}
            </Button>
          </li>
        </ul>

        <div className={styles.formGrid}>
          <Input
            label={t('platform.approval.waitMinutes')}
            type="number"
            min={1}
            max={1440}
            value={String(approval.waitMinutes)}
            onChange={(event) =>
              runtime.updateApprovalSettings({ waitMinutes: Number(event.target.value) || 10 })
            }
          />
        </div>

        <div className={styles.statsGrid}>
          <StatCard
            label={t('platform.approval.eligibleCount')}
            value={formatNumber(runtime.customerStats.queueCount, locale)}
            delta={0}
            icon={<ShieldAlert size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone="accent"
          />
          <StatCard
            label={t('platform.approval.backlogCount')}
            value={formatNumber(runtime.customerStats.backlogCount, locale)}
            delta={0}
            icon={<Database size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone="info"
          />
          <StatCard
            label={t('platform.approval.approvedCount')}
            value={formatNumber(runtime.customerStats.approvedCount, locale)}
            delta={0}
            icon={<PlayCircle size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone="success"
          />
          <StatCard
            label={t('platform.approval.failedCount')}
            value={formatNumber(runtime.customerStats.failedCount, locale)}
            delta={0}
            icon={<PauseCircle size={18} strokeWidth={1.8} aria-hidden="true" />}
            tone="primary"
          />
        </div>

        <h3 className={styles.detailHeading}>{t('platform.approval.queueTitle')}</h3>
        {regularQueue.length === 0 ? (
          <EmptyState
            icon={<ShieldAlert size={22} aria-hidden="true" />}
            title={t('platform.approval.queueEmpty')}
            body=""
          />
        ) : (
          <ul className={styles.list}>
            {regularQueue.map((entry) => (
              <li className={styles.listItem} key={entry.id}>
                <span className={styles.listMain}>
                  <span className={styles.listTitle}>{entry.userName || entry.email || entry.id}</span>
                  <span className={styles.listMeta}>
                    {entry.registeredAtMs !== null
                      ? `${t('platform.approval.registered')}: ${formatDateTime(entry.registeredAtMs, locale)}`
                      : t('platform.approval.reason.missingTimestamp')}
                    {' · '}
                    {t('platform.approval.reason.overdue')}
                    {entry.unknownStatus ? ` · ${t('platform.approval.reason.unknownStatus')}` : ''}
                    {entry.missingTimestamp ? ` · ${t('platform.approval.reason.missingTimestamp')}` : ''}
                  </span>
                </span>
                <Button
                  variant="primary"
                  size="sm"
                  loading={approvingId === entry.id}
                  disabled={entry.unknownStatus || entry.missingTimestamp}
                  onClick={() => void approve(entry.id)}
                >
                  {approvingId === entry.id
                    ? t('platform.approval.approving')
                    : t('platform.approval.approve')}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {backlog.length > 0 && (
          <>
            <h3 className={styles.detailHeading}>{t('platform.approval.backlogTitle')}</h3>
            <ul className={styles.list}>
              {backlog.map((entry) => (
                <li className={styles.listItem} key={entry.id}>
                  <span className={styles.listMain}>
                    <span className={styles.listTitle}>{entry.userName || entry.email || entry.id}</span>
                    <span className={styles.listMeta}>
                      {entry.registeredAtMs !== null
                        ? `${t('platform.approval.registered')}: ${formatDateTime(entry.registeredAtMs, locale)}`
                        : t('platform.approval.reason.missingTimestamp')}{' '}
                      · {t('platform.approval.reason.backlog')}
                    </span>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={approvingId === entry.id}
                    onClick={() => void approve(entry.id)}
                  >
                    {approvingId === entry.id
                      ? t('platform.approval.approving')
                      : t('platform.approval.approve')}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}

        <h3 className={styles.detailHeading}>{t('platform.approval.auditTitle')}</h3>
        <p className={styles.listMeta}>{t('platform.approval.auditNote')}</p>
        {runtime.approvalAudit.length === 0 ? (
          <p className={styles.listMeta}>{t('platform.approval.auditEmpty')}</p>
        ) : (
          <ul className={styles.list}>
            {runtime.approvalAudit.slice(0, 20).map((entry, index) => (
              <li className={styles.listItem} key={`${entry.customerId}-${entry.attemptedAtMs}-${index}`}>
                <span className={styles.listMain}>
                  <span className={styles.listTitle}>
                    {entry.result} · {entry.action}
                  </span>
                  <span className={styles.listMeta}>
                    {entry.customerId} · {formatDateTime(entry.attemptedAtMs, locale)}
                    {entry.reason ? ` · ${entry.reason}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
