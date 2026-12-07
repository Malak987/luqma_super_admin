import { afterEach, expect, it, vi } from 'vitest';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  uploadMultipartFile,
  validateImageFile,
} from '../lib/api/upload';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import { resolveAssetUrl } from '../lib/api/media';

afterEach(() => {
  vi.unstubAllGlobals();
  resetApiAuth();
});

it('accepts the raster image types the backend allows', () => {
  expect(validateImageFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull();
  expect(validateImageFile(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toBeNull();
  expect(validateImageFile(new File(['x'], 'a.webp', { type: 'image/webp' }))).toBeNull();
});

it('rejects script-carrying and non-image files before upload', () => {
  // SVG can embed script when served or opened directly — never upload it.
  expect(
    validateImageFile(new File(['<svg><script>alert(1)</script></svg>'], 'x.svg', { type: 'image/svg+xml' })),
  ).toBe('invalid-type');
  expect(validateImageFile(new File(['MZ'], 'x.exe', { type: 'application/x-msdownload' }))).toBe(
    'invalid-type',
  );
  expect(validateImageFile(new File(['GIF89a'], 'x.gif', { type: 'image/gif' }))).toBe('invalid-type');
  expect(validateImageFile('not-a-file')).toBe('invalid-type');
});

it('rejects oversized images before they leave the browser', () => {
  const big = new File([new Uint8Array(MAX_IMAGE_UPLOAD_BYTES + 1)], 'big.png', {
    type: 'image/png',
  });
  expect(validateImageFile(big)).toBe('too-large');
});

it('uploadMultipartFile never sends a rejected file to the network', async () => {
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);

  await expect(
    uploadMultipartFile(
      '/api/Advertisement/UploadImage',
      new File(['<svg><script>alert(1)</script></svg>'], 'x.svg', { type: 'image/svg+xml' }),
    ),
  ).rejects.toThrowError(/invalid/);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('image URL resolution rejects dangerous schemes', () => {
  expect(resolveAssetUrl('javascript:alert(1)')).toBeNull();
  expect(resolveAssetUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
  expect(resolveAssetUrl('//evil.example/x.png')).toBeNull();
  expect(resolveAssetUrl('https://images.example/x.png')).toBe('https://images.example/x.png');
  expect(resolveAssetUrl('/uploads/advertisements/a.png')).toContain('/uploads/advertisements/a.png');
});
