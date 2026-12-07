import type { CSSProperties } from 'react';
import { Armchair, Bike, Clock3, Printer, Receipt, ArrowUpRight, ShoppingBag } from 'lucide-react';
import { useI18n } from '../../i18n/context';
import { formatCurrency, formatNumber, formatRelativeMinutes } from '../../lib/format';
import { orderStatusMeta } from '../../lib/status';
import { Badge, StatusBadge } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { searchDisplayId, orderMinutesAgo, type Order } from './domain/order';
import styles from './OrdersPage.module.css';

const TYPE_ICON = {
  delivery: Bike,
  dine_in: Armchair,
  pickup: ShoppingBag,
} as const;

export function OrderCard({ order, sequence, selected = false, onOpen, onInvoice, onPrint }: {
  order: Order;
  /** 1-based running number across the orders list, so each order stands out. */
  sequence?: number;
  selected?: boolean;
  onOpen: () => void;
  onInvoice: () => void;
  onPrint: () => void;
}) {
  const { t, locale } = useI18n();
  const minutes = orderMinutesAgo(order);
  const attention = order.status === 'pending' || order.status === 'ready';
  const typeKey = { delivery: 'orders.typeDelivery', pickup: 'orders.typePickup', dine_in: 'orders.typeDineIn' } as const;
  const TypeIcon = TYPE_ICON[order.orderType];
  const statusMeta = orderStatusMeta[order.status];
  return (
    <article
      className={styles.orderCard}
      data-attention={attention || undefined}
      data-selected={selected || undefined}
      data-order-type={order.orderType}
      aria-current={selected || undefined}
      style={{ '--order-neon': statusMeta.color } as CSSProperties}
    >
      <span className={styles.typeWatermark} aria-hidden="true">
        <TypeIcon size={86} strokeWidth={1.1} />
      </span>
      <button type="button" className={styles.cardMain} onClick={onOpen}>
        <span className={styles.cardHeader}>
          <span className={styles.cardRefGroup}>
            {sequence !== undefined && (
              <span className={styles.sequenceBadge} aria-label={t('orders.sequence', { count: sequence })}>
                {formatNumber(sequence, locale)}
              </span>
            )}
            <span className={styles.reference}>{searchDisplayId(order)}</span>
          </span>
          <StatusBadge meta={statusMeta} />
        </span>
        <strong className={styles.cardCustomer}>{order.customerName || t('orders.unknownCustomer')}</strong>
        <span className={styles.cardMeta}>
          <span className={styles.typeChip}>
            <TypeIcon size={14} strokeWidth={2} aria-hidden="true" />
            {t(typeKey[order.orderType])}
          </span>
          <span title={order.createdAt ? new Date(order.createdAt).toLocaleString(locale) : undefined}><Clock3 size={13} /> {minutes === null ? '—' : formatRelativeMinutes(minutes, locale)}</span>
        </span>
        <span className={styles.cardFooter}>
          <strong className={styles.cardTotal}>{formatCurrency(order.total, locale)}</strong>
          <ArrowUpRight size={18} aria-hidden="true" />
        </span>
      </button>
      {attention && <div className={styles.attention}><Badge tone={order.status === 'pending' ? 'primary' : 'accent'}>{t(order.status === 'pending' ? 'orders.newOrder' : 'orders.needsAction')}</Badge></div>}
      <div className={styles.cardActions}>
        <Button variant="secondary" size="sm" icon={<Receipt size={15} />} onClick={onInvoice}>{t('orders.invoice')}</Button>
        <Button variant="secondary" size="sm" icon={<Printer size={15} />} onClick={onPrint}>{t('orders.print')}</Button>
      </div>
    </article>
  );
}
