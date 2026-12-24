// @vitest-environment jsdom
/**
 * Regression: the Users page wraps a cached query (adminQueries.users) in
 * useSwrQuery under the SAME key. That used to resolve to `undefined` without
 * any request, so the list went empty after confirm / archive / refresh.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('../i18n/context', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t, locale: 'en' }) };
});
vi.mock('../components/feedback/ToastContext', () => ({ useToast: () => ({ toast: () => {} }) }));
vi.mock('../lib/api/client', () => ({ apiRequest: vi.fn() }));

import { apiRequest } from '../lib/api/client';
import UsersPage from '../features/admin/ui/UsersPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('keeps customers visible after refresh, phone confirmation and archiving', async () => {
  const user = { id: 'u1', userName: 'Customer One', role: 'User', phoneNumber: '0100', phoneNumberConfirmed: false, isArchived: false };
  vi.mocked(apiRequest).mockImplementation(async (path: string) => {
    if (path.includes('GetAllUsers')) return [{ ...user }];
    if (path.includes('ConfirmPhoneNumber')) user.phoneNumberConfirmed = true;
    if (path.includes('/ArchiveUser')) user.isArchived = true;
    return { isSucceeded: true };
  });
  const listCalls = () => vi.mocked(apiRequest).mock.calls.filter(([p]) => String(p).includes('GetAllUsers')).length;

  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    expect(button, label).toBeTruthy();
    await act(async () => { button!.click(); });
    await flush();
  };

  await act(async () => { root.render(<UsersPage />); });
  await flush();
  expect(host.textContent).toContain('Customer One');

  await click('orders.refresh');
  expect(host.textContent).toContain('Customer One');
  expect(listCalls()).toBe(2);

  await click('admin.users.confirmPhone');
  expect(host.textContent).toContain('Customer One');
  expect(host.textContent).toContain('admin.users.phoneConfirmed');

  await click('admin.users.archive');
  expect(host.textContent).toContain('Customer One');
  expect(host.textContent).toContain('admin.users.unarchive');
  expect(listCalls()).toBe(4);

  act(() => root.unmount());
});
