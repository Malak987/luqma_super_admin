import { useCallback, useEffect, useState } from 'react';
import { Crown, RefreshCw } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Field';
import { PageHeader, SectionCard } from '../../../components/ui/Panel';
import { getAdminProfile, updateAdminProfile, type AdminProfile } from '../api/admin.api';
import { useAuthenticatedSession } from '../../auth/session/context';
import styles from './Admin.module.css';

/** Super Admin's own profile — GetProfile / UpdateProfile. */
export default function AdminSettingsPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const session = useAuthenticatedSession();
  const [profile, setProfile] = useState<AdminProfile | null>(null);
  const [form, setForm] = useState({ userName: '', email: '', phoneNumber: '', address: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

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
    </div>
  );
}
