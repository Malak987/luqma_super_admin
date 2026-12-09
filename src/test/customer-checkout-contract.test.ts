import { expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

it('documents Checkout as a customer-only write endpoint with its schema contract', () => {
  const contract = fs.readFileSync(path.resolve(process.cwd(), 'docs/api/customer-order-endpoints.md'), 'utf8');
  expect(contract).toContain('POST /api/Order/Checkout');
  expect(contract).toContain('"orderType": 2');
  expect(contract).toContain('"addressId"');
  expect(contract).toContain('User` role → Checkout');
  expect(contract).toContain('intentionally **not** used by the Owner dashboard');
});
