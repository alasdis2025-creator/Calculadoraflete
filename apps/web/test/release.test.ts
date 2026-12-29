import { describe, expect, it } from 'vitest';
import { targetName } from '../src/lib/audit.ts';
import { actionLabel } from '../src/lib/diff.ts';
import { can } from '../src/lib/perms.ts';
import { qr } from '../src/lib/qr.ts';
import { checkApk, installUrl, mainScript, megabytes, onlyHere, whatsapp } from '../src/lib/release.ts';

describe('app Android', () => {
  it('el enlace es siempre el mismo y va entero por WhatsApp', () => {
    const url = installUrl('https://fleet.alas.test');
    expect(url).toBe('https://fleet.alas.test/app');
    expect(new URL(whatsapp(url)).searchParams.get('text')).toBe(`ALAS Fleet para Android\n${url}`);
  });
  it('avisa si el enlace no sirve en otro teléfono', () => {
    for (const h of ['localhost', '127.0.0.1', '[::1]', 'a.localhost']) expect(onlyHere(h)).toBe(true);
    for (const h of ['192.168.0.10', 'fleet.alas.test']) expect(onlyHere(h)).toBe(false);
  });
  it('revisa el archivo antes de subirlo', () => {
    expect(checkApk({ name: 'app.APK', size: 10 })).toBeNull();
    expect(checkApk({ name: 'app.zip', size: 10 })).toMatch(/apk/);
    expect(checkApk({ name: 'app.apk', size: 251 * 1_048_576 })).toMatch(/250 MB/);
    expect(megabytes(5_767_168)).toBe('5,5 MB'); expect(megabytes(88_604_672)).toBe('85 MB');
  });
  it('reconoce la versión del panel; en desarrollo no hay', () => {
    expect(mainScript('<head><script type="module" crossorigin src="/assets/index-Ab12.js"></script>')).toBe('/assets/index-Ab12.js');
    expect(mainScript('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
  });
  it('solo el administrador publica, y en la auditoría se entiende', () => {
    expect((['ADMIN', 'OPERADOR', 'FINANZAS', 'PROVEEDOR', 'CONDUCTOR'] as const).filter((r) => can(r, 'app.publish'))).toEqual(['ADMIN']);
    expect(actionLabel('PUBLICAR_APP')).toBe('Publicó la app');
    expect(targetName({ id: '1', at: '', userId: 'u', userName: 'Ana', action: 'PUBLICAR_APP', entity: 'app_releases', entityId: 'x', before: null, after: { versionName: '1.2.0' }, ip: null }, {})).toBe('1.2.0');
  });
});
const TEXT = 'https://fleet.alas.test/app?v=2';
/** Calculado con otra librería (toqr 0.1.1) para el mismo texto: cada fila, en binario, como número. */
const REF = [532824703, 273911617, 390735709, 390763357, 392076893, 273119041, 534074751, 864000, 356718866, 95336777, 349730295, 8904578, 427321419, 353660361, 181503419, 429205962, 350690251, 194624717, 399995987, 145414170, 356875760, 1926423, 532847451, 273288473, 391973362, 390564916, 391350585, 273628018, 534032243];
describe('código QR', () => {
  it('crece con el texto y no arma uno que no entra', () => {
    expect(qr('a')).toHaveLength(21); expect(qr('https://fleet.alas.test/app')).toHaveLength(29); expect(qr('x'.repeat(106))).toHaveLength(41); expect(qr('x'.repeat(107))).toBeNull();
  });
  it('coincide con el de referencia', () => { expect(qr(TEXT)!.map((r) => parseInt(r.map(Number).join(''), 2))).toEqual(REF); });
});
