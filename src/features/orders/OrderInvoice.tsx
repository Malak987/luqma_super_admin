import logo from '../../assets/brand/luqma-logo-on-light-480.png';
import { useRef } from 'react';
import { Bike, MapPin, Phone, Printer } from 'lucide-react';
import { useI18n } from '../../i18n/context';
import { formatCurrency } from '../../lib/format';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { orderLineName, searchDisplayId, type Order, type OrderLine } from './domain/order';
import { OrderLocation } from './OrderLocation';
import './OrderInvoice.css';
import { printOrderElement } from './printOrder';

function optionName(line: OrderLine, locale: 'ar' | 'en'): string | null {
  return (
    (locale === 'ar'
      ? line.optionNameAr || line.optionNameEn
      : line.optionNameEn || line.optionNameAr) ?? null
  );
}

export function OrderReceipt({ order, variant = 'invoice' }: { order: Order; variant?: 'invoice' | 'ticket' }) {
  const { t, locale, dir } = useI18n();
  const ticket = variant === 'ticket';
  const storeName = locale === 'ar' ? order.storeNameAr || order.storeNameEn : order.storeNameEn || order.storeNameAr;
  const dateLabel = order.createdAt
    ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-EG', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(order.createdAt))
    : '—';

  return (
    <article className="order-receipt" data-layout={variant} dir={dir}>
      <header className="receipt-heading">
        <div className="receipt-brand">
          <img src={logo} alt="Luqma · لقمة" width={110} />
          <div>
            <strong className="receipt-store" dir="auto">{storeName || t('orders.store')}</strong>
            {order.storeAddress && <p className="receipt-muted" dir="auto">{order.storeAddress}</p>}
            {order.storePhone && <p className="receipt-muted" dir="ltr">{order.storePhone}</p>}
          </div>
        </div>
        <div className="receipt-meta">
          <span className="receipt-title">{t(ticket ? 'orders.ticket' : 'orders.invoice')}</span>
          <strong className="receipt-number">{searchDisplayId(order)}</strong>
          <span className="receipt-muted">{dateLabel}</span>
        </div>
      </header>

      <section className="receipt-parties">
        <div className="receipt-party">
          <h3>{t('orders.customerDetails')}</h3>
          <p className="receipt-party-name" dir="auto">{order.customerName || t('orders.unknownCustomer')}</p>
          {order.customerPhone && (
            <p><Phone size={12} aria-hidden="true" /> <bdi>{order.customerPhone}</bdi></p>
          )}
          {order.address && (
            <p><MapPin size={12} aria-hidden="true" /> <span dir="auto">{order.address}</span></p>
          )}
          {order.tableName && <p>{t('orders.table')} · <span dir="auto">{order.tableName}</span></p>}
          {order.paymentMethod && <p>{t('orders.paymentMethod')} · {order.paymentMethod}</p>}
        </div>
        {order.deliveryDriver && (
          <div className="receipt-party">
            <h3>{t('orders.driverTitle')}</h3>
            <p className="receipt-party-name" dir="auto">
              <Bike size={14} aria-hidden="true" /> {order.deliveryDriver.name}
            </p>
            {order.deliveryDriver.phoneNumber && (
              <p><Phone size={12} aria-hidden="true" /> <bdi>{order.deliveryDriver.phoneNumber}</bdi></p>
            )}
            {order.deliveryDriver.motorcycleNumber && (
              <p>{t('orders.driverMotorcycle')} · <bdi>{order.deliveryDriver.motorcycleNumber}</bdi></p>
            )}
          </div>
        )}
      </section>

      {ticket ? (
        <ol className="ticket-items">
          {order.lines.map((line, index) => (
            <li key={index}>
              <strong>{line.quantity} × {orderLineName(line, locale) || t('orders.unavailable')}</strong>
              {optionName(line, locale) && <p>{t('orders.option')}: {optionName(line, locale)}</p>}
              {line.addons?.map((addon, i) => (
                <p key={i}>+ {locale === 'ar' ? addon.nameAr || addon.nameEn : addon.nameEn || addon.nameAr}</p>
              ))}
            </li>
          ))}
        </ol>
      ) : (
        <table className="receipt-table">
          <thead>
            <tr>
              <th>{t('orders.itemsLabel')}</th>
              <th>{t('orders.quantity')}</th>
              <th>{t('orders.unitPrice')}</th>
              <th>{t('orders.table.total')}</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((line, index) => (
              <tr key={index}>
                <td>
                  <span className="receipt-item-name" dir="auto">{orderLineName(line, locale) || t('orders.unavailable')}</span>
                  {optionName(line, locale) && (
                    <span className="receipt-item-sub">{t('orders.option')}: {optionName(line, locale)}</span>
                  )}
                  {line.addons?.map((addon, i) => (
                    <span className="receipt-item-sub" key={i}>
                      + {locale === 'ar' ? addon.nameAr || addon.nameEn : addon.nameEn || addon.nameAr} · {formatCurrency(addon.price, locale)}
                    </span>
                  ))}
                </td>
                <td>{line.quantity}</td>
                <td>{line.unitPrice === null ? t('orders.unknownPrice') : formatCurrency(line.unitPrice, locale)}</td>
                <td>{line.unitPrice === null ? '—' : formatCurrency(line.unitPrice * line.quantity, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <dl className="receipt-totals">
        {order.subtotal !== null && <div><dt>{t('orders.subtotal')}</dt><dd>{formatCurrency(order.subtotal, locale)}</dd></div>}
        {order.deliveryFee !== null && <div><dt>{t('orders.deliveryFee')}</dt><dd>{formatCurrency(order.deliveryFee, locale)}</dd></div>}
        {order.serviceFee !== null && <div><dt>{t('orders.serviceFee')}</dt><dd>{formatCurrency(order.serviceFee, locale)}</dd></div>}
        {order.discount !== null && order.discount > 0 && <div><dt>{t('orders.discount')}</dt><dd>−{formatCurrency(order.discount, locale)}</dd></div>}
        <div className="receipt-total"><dt>{t('orders.total')}</dt><dd>{formatCurrency(order.total, locale)}</dd></div>
      </dl>

      {order.notes && (
        <section className="receipt-notes">
          <h3>{t('orders.notes')}</h3>
          <p dir="auto">{order.notes}</p>
        </section>
      )}

      <OrderLocation order={order} />

      <footer className="receipt-footer">{t('orders.invoiceThankYou')}</footer>
    </article>
  );
}

export function OrderInvoice({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useI18n();
  const receipt = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      title={t('orders.invoice')}
      closeLabel={t('dialog.close')}
      onClose={onClose}
      size="lg"
      footer={
        <Button
          icon={<Printer size={16} />}
          onClick={() => {
            if (receipt.current) printOrderElement(receipt.current, 'invoice');
          }}
        >
          {t('orders.printInvoice')}
        </Button>
      }
    >
      <div ref={receipt}><OrderReceipt order={order} /></div>
    </Dialog>
  );
}
