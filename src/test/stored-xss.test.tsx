import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { ToastContext } from '../components/feedback/ToastContext';
import { OrdersCubit, initialOrdersState } from '../features/orders/cubit/ordersCubit';
import { useOrdersCubit } from '../features/orders/cubit/useOrdersCubit';
import type { Order } from '../features/orders/domain/order';
import OrdersPage from '../features/orders/OrdersPage';
import { StoreContext } from '../features/store/session/context';
import { I18nContext } from '../i18n/context';
import { en } from '../i18n/en';

vi.mock('../features/orders/cubit/useOrdersCubit', () => ({ useOrdersCubit: vi.fn() }));

// Payloads a malicious customer could store in their name, address, or
// order notes. The dashboard renders these for the Owner — they must be
// displayed as inert text, never as markup.
const PAYLOAD = '<img src=x onerror=alert(1)><script>alert(2)</script>';

const maliciousOrder: Order = {
  id: '33cf08ba-0a33-485c-8c37-2bf190c6ad03',
  orderNumber: 'ORD-666',
  storeId: null,
  customerName: PAYLOAD,
  customerPhone: '01001234567',
  orderType: 'delivery',
  status: 'pending',
  lines: [{ name: PAYLOAD, quantity: 1, unitPrice: 100 }],
  subtotal: 100,
  deliveryFee: null,
  serviceFee: null,
  discount: null,
  total: 100,
  createdAt: '2026-12-03T10:00:00.000Z',
  address: PAYLOAD,
  notes: PAYLOAD,
  paymentMethod: 'cash',
};

it('renders stored customer data as escaped text (no stored XSS)', () => {
  const cubit = new OrdersCubit({
    getOrders: vi.fn(),
    updateOrderStatus: vi.fn(),
  });
  vi.mocked(useOrdersCubit).mockReturnValue({
    cubit,
    state: {
      ...initialOrdersState,
      orders: [maliciousOrder],
      pageNumber: 1,
      pageSize: 10,
      totalCount: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
      status: 'success',
    },
  });

  const markup = renderToStaticMarkup(
    <I18nContext.Provider
      value={{
        locale: 'en',
        dir: 'ltr',
        t: (key) => en[key],
        setLocale: vi.fn(),
        toggleLocale: vi.fn(),
      }}
    >
      <ToastContext.Provider value={{ toast: vi.fn(), dismiss: vi.fn() }}>
        <StoreContext.Provider
          value={{
            store: null,
            scope: null,
            status: 'idle',
            error: null,
            saving: false,
            saveError: null,
            reload: vi.fn(),
            updateStore: vi.fn(),
            uploadIcon: vi.fn(),
            clearSaveError: vi.fn(),
          }}
        >
          <MemoryRouter>
            <OrdersPage />
          </MemoryRouter>
        </StoreContext.Provider>
      </ToastContext.Provider>
    </I18nContext.Provider>,
  );

  // The order is really rendered (the payload reached the page)...
  expect(markup).toContain('ORD-666');
  // ...but only in escaped form: no live <script>, no injected <img> tag.
  expect(markup).not.toContain('<script>alert(2)</script>');
  expect(markup).not.toContain('<img src=x onerror=alert(1)>');
  expect(markup).not.toContain('<script>');
  expect(markup).toContain('&lt;img');
  expect(markup).toContain('&lt;script&gt;');
});
