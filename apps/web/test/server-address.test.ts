import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
describe('dirección del servidor', () => {
  it('sin configurar, es la misma del panel', async () => { expect((await import('../src/lib/api.ts')).buildUrl('/live')).toBe('/v1/live'); });
  it('en Vercel, la que se cargó', async () => {
    vi.stubEnv('VITE_API_URL', ' https://fleet.example/ ');
    expect((await import('../src/lib/api.ts')).buildUrl('/trips', { limit: 5 })).toBe('https://fleet.example/v1/trips?limit=5');
    expect((await import('../src/lib/release.ts')).DOWNLOAD).toBe('https://fleet.example/v1/app/android/download');
  });
});
