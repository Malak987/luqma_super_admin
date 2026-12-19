import { createContext, useContext } from 'react';
import type {
  ApprovalAuditEntry,
  CustomerAutomationSettings,
  CustomerWatcherStats,
  ReviewQueueEntry,
} from './customerWatcher';
import type { LeadershipHandle } from './crossTab';
import type { OrderWatcherStats } from './orderWatcher';
import type { NotificationsState } from './notificationsManager';

export interface PlatformRuntimeValue {
  online: boolean;
  isLeader: boolean;
  leaderMode: LeadershipHandle['mode'] | 'none';
  orderStats: OrderWatcherStats;
  customerStats: CustomerWatcherStats;
  customerQueue: ReviewQueueEntry[];
  approvalAudit: ApprovalAuditEntry[];
  approvalSettings: CustomerAutomationSettings;
  updateApprovalSettings: (patch: Partial<CustomerAutomationSettings>) => void;
  approveCustomer: (customerId: string) => Promise<{ ok: boolean; reason: string }>;
  checkCustomersNow: () => void;
  reconcileOrdersNow: () => void;
  notifications: NotificationsState;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  openNotification: (id: string) => void;
  requestNativePermission: () => Promise<NotificationPermission | 'unsupported'>;
}

export const PlatformRuntimeContext = createContext<PlatformRuntimeValue | null>(null);

export function usePlatformRuntime(): PlatformRuntimeValue {
  const value = useContext(PlatformRuntimeContext);
  if (!value) throw new Error('usePlatformRuntime must be used inside PlatformRuntimeProvider');
  return value;
}
