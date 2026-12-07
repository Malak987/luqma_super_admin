import { useI18n } from '../../i18n/context';
import { Dialog } from '../../components/ui/Dialog';
import type { DeliveryDriverData } from '../deliveryDrivers/api/deliveryDriver.types';
import type { Order } from './domain/order';
import type { OrderStatus } from './domain/orderStatus';
import { OrderDetailsPanel } from './OrderDetails';

interface OrderDrawerProps {
  order: Order | null;
  updating?: boolean;
  previewMinutesAgo?: number;
  onClose: () => void;
  onUpdateStatus?: (
    id: string,
    status: OrderStatus,
    driver?: DeliveryDriverData,
  ) => Promise<boolean>;
}

/**
 * Dialog wrapper kept for secondary surfaces (e.g. Overview recent orders).
 * The Orders page itself uses {@link OrderDetailsPanel} inline — split view
 * on desktop, full page on small screens — not a side drawer.
 */
export function OrderDrawer({
  order,
  updating = false,
  previewMinutesAgo,
  onClose,
  onUpdateStatus,
}: OrderDrawerProps) {
  const { t } = useI18n();

  if (!order) {
    return null;
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('orders.drawerTitle')}
      description={t('orders.drawerSubtitle')}
      closeLabel={t('dialog.close')}
      placement="center"
      size="lg"
    >
      <OrderDetailsPanel
        order={order}
        updating={updating}
        previewMinutesAgo={previewMinutesAgo}
        onUpdateStatus={onUpdateStatus}
      />
    </Dialog>
  );
}
