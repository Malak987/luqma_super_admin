import {
  Building2,
  LayoutDashboard,
  Megaphone,
  Settings,
  ShoppingBag,
  Tags,
  TicketPercent,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { TranslationKey } from '../../i18n/en';

export interface NavItem {
  to: string;
  labelKey: TranslationKey;
  icon: LucideIcon;
  end?: boolean;
  badge?: number;
}

export interface NavGroup {
  titleKey: TranslationKey;
  items: NavItem[];
}

/** Super Admin navigation — the whole Luqma platform, nothing store-scoped. */
export const navigation: NavGroup[] = [
  {
    titleKey: 'admin.section.platform',
    items: [{ to: '/', labelKey: 'admin.nav.overview', icon: LayoutDashboard, end: true }],
  },
  {
    titleKey: 'admin.section.management',
    items: [
      { to: '/stores', labelKey: 'admin.nav.stores', icon: Building2 },
      { to: '/orders', labelKey: 'admin.nav.orders', icon: ShoppingBag },
      { to: '/advertisements', labelKey: 'admin.nav.ads', icon: Megaphone },
      { to: '/users', labelKey: 'admin.nav.users', icon: Users },
      { to: '/commission', labelKey: 'admin.nav.commission', icon: Wallet },
      { to: '/catalog', labelKey: 'admin.nav.catalog', icon: Tags },
      { to: '/offers', labelKey: 'admin.nav.offers', icon: TicketPercent },
    ],
  },
  {
    titleKey: 'nav.section.account',
    items: [{ to: '/settings', labelKey: 'admin.nav.settings', icon: Settings }],
  },
];

export function currentNavItem(pathname: string): NavItem | undefined {
  return navigation
    .flatMap((group) => group.items)
    .find((item) => (item.end ? pathname === item.to : pathname.startsWith(item.to)));
}
