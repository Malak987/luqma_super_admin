import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { mapOrder } from '../features/orders/api/order.api';
import { OrderReceipt } from '../features/orders/OrderInvoice';
import { I18nContext } from '../i18n/context';
import { en } from '../i18n/en';

const dto = {
  id: '11af08ba-0a33-485c-8c37-2bf190c6ad03',
  userId: 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44',
  orderType: 2,
  status: 3,
  subTotal: 50,
  deliveryFee: 10,
  totalAmount: 60,
  createdDateTime: '2026-12-02T00:51:37Z',
  items: [{
    nameAr: 'وجبة',
    quantity: 1,
    addons: [{ nameAr: 'أرز', nameEn: 'Rice', price: 30 }],
  }],
};

it('maps the measured OrderDto without inventing item prices or customer details', () => {
  const order = mapOrder(dto);
  expect(order.orderType).toBe('delivery');
  expect(order.lines[0].unitPrice).toBeNull();
  expect(order.lines[0].addons).toEqual(dto.items[0].addons);
  expect(order.total).toBe(60);
  expect(order.createdAt).toBe('2026-12-02T00:51:37.000Z');
  expect(order.customerName).toBe('');
});

it('renders invoice totals, addons and the missing-location message with escaped notes', () => {
  const order = mapOrder({ ...dto, notes: '<script>injected</script>' });
  const markup = renderToStaticMarkup(
    <I18nContext.Provider value={{
      locale: 'en', dir: 'ltr', t: (key) => en[key],
      setLocale: () => undefined, toggleLocale: () => undefined,
    }}>
      <OrderReceipt order={order} />
    </I18nContext.Provider>,
  );
  expect(markup).toContain('Rice');
  expect(markup).toContain(en['orders.missingLocation']);
  expect(markup).toContain(en['orders.unknownPrice']);
  expect(markup).toContain('Luqma');
  expect(markup).toContain('&lt;script&gt;');
  expect(markup).not.toContain('<script>');
  expect(markup).not.toContain('maps.google');
});

it('rejects unknown order types instead of treating them as delivery', () => {
  expect(() => mapOrder({ ...dto, orderType: 99 })).toThrow();
});
