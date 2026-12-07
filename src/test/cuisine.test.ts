import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCuisines } from '../features/catalog/api/cuisine.api';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

const fetchMock = vi.fn();

afterEach(() => {
  resetApiAuth();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('Cuisine read-only service', () => {
  it('loads active cuisines sorted by displayOrder via GET /api/Cuisine/GetAll?onlyActive=true', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'OK',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: [
          {
            id: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c55',
            nameAr: 'إيطالي',
            nameEn: 'Italian',
            imageUrl: null,
            displayOrder: 2,
            isActive: true,
          },
          {
            id: 'e6b2d4f8-7a1c-4e9b-8d30-2f5c6a1b7e66',
            nameAr: 'شرقي',
            nameEn: 'Oriental',
            imageUrl: '/images/cuisines/oriental.png',
            displayOrder: 1,
            isActive: true,
          },
          {
            id: 'f2c4e6a8-1b3d-4f5a-9c70-2e4b6d8f1a99',
            nameAr: 'متوقف',
            nameEn: 'Inactive',
            imageUrl: null,
            displayOrder: 0,
            isActive: false,
          },
        ],
      }),
    );

    const cuisines = await getCuisines(true);
    expect(cuisines).toHaveLength(2);
    expect(cuisines.map((c) => c.nameEn)).toEqual(['Oriental', 'Italian']);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://luqma-api.runasp.net/api/Cuisine/GetAll?onlyActive=true');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer owner-token');
  });

  it('rejects malformed or failed cuisine responses', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    fetchMock.mockResolvedValueOnce(
      response({ message: 'Failed', isSucceeded: false, timestamp: '', data: null }),
    );
    await expect(getCuisines()).rejects.toMatchObject({ kind: 'business' });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'OK',
        isSucceeded: true,
        timestamp: '',
        data: [{ id: 'not-a-uuid', nameAr: 'x', nameEn: 'x', isActive: true }],
      }),
    );
    await expect(getCuisines()).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});
