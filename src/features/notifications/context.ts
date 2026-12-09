import { createContext, useContext } from 'react';

export type DashboardNotificationKind = 'new-order' | 'ready-order';

export interface DashboardNotification {
  id: string;
  kind: DashboardNotificationKind;
  orderId: string;
  orderRef: string;
  customerName: string;
  total: number;
  createdAt: number;
  read: boolean;
}

export interface NotificationsContextValue {
  notifications: DashboardNotification[];
  unreadCount: number;
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  backgroundNotificationsEnabled: boolean;
  setBackgroundNotificationsEnabled: (enabled: boolean) => Promise<boolean>;
  notificationPermission: NotificationPermission | 'unsupported';
  markRead: (id: string) => void;
  markAllRead: () => void;
}

export const NotificationsContext = createContext<NotificationsContextValue | null>(null);

const FALLBACK_NOTIFICATIONS: NotificationsContextValue = {
  notifications: [],
  unreadCount: 0,
  soundEnabled: false,
  setSoundEnabled: () => undefined,
  backgroundNotificationsEnabled: false,
  setBackgroundNotificationsEnabled: async () => false,
  notificationPermission: 'unsupported',
  markRead: () => undefined,
  markAllRead: () => undefined,
};

export function useNotifications(): NotificationsContextValue {
  return useContext(NotificationsContext) ?? FALLBACK_NOTIFICATIONS;
}
