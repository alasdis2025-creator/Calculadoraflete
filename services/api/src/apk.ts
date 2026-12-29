// Lee un APK sin herramientas de Android: qué app es, qué versión y con qué certificado está firmado.
// No comprueba la firma en sí: eso lo hace Android al instalar.
import { createHash, X509Certificate } from 'node:crypto';
import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

export interface ApkInfo { package: string; versionCode: number; versionName: string; /** SHA-256 del certificado. */ signer: string; /** Firmado con la clave de prueba de Android. */ debug: boolean }
export class ApkError extends Error { code: 'APK_INVALIDO' | 'SIN_FIRMA'; constructor(code: 'APK_INVALIDO' | 'SIN_FIRMA', m: string) { super(m); this.code = code; } }
const wrong = () => new ApkError('APK_INVALIDO', 'El archivo no es un APK válido.');
const MAX_MANIFEST = 4 * 1024 * 1024, MAX_DIRECTORY = 32 * 1024 * 1024, MAX_SIGNATURE = 16 * 1024 * 1024;

async function read(f: FileHandle, at: number, length: number) {
  if (at < 0 || length < 0) throw wrong();
  const b = Buffer.alloc(length), { bytesRead } = await f.read(b, 0, length, at);
  if (bytesRead !== length) throw wrong();
  return b;
}

/** Atributos de la etiqueta <manifest>, del XML binario de Android. */
export function readManifest(b: Buffer): { package: string; versionCode: number; versionName: string } {
  let at = b.readUInt16LE(2), strings: string[] = [], ids: number[] = [];
  while (at + 8 <= b.length) {
    const type = b.readUInt16LE(at), head = b.readUInt16LE(at + 2), size = b.readUInt32LE(at + 4);
    if (size < 8) throw wrong();
    if (type === 0x0001) strings = readStrings(b.subarray(at, at + size));
    else if (type === 0x0180) ids = Array.from({ length: (size - head) / 4 }, (_, i) => b.readUInt32LE(at + head + i * 4));
    else if (type === 0x0102) {
      const body = at + head;
      if (strings[b.readUInt32LE(body + 4)] !== 'manifest') throw wrong();
      const first = body + b.readUInt16LE(body + 8), each = b.readUInt16LE(body + 10), count = b.readUInt16LE(body + 12), out = { package: '', versionCode: 0, versionName: '' };
      for (let i = 0; i < count; i++) {
        const a = first + i * each, name = b.readUInt32LE(a + 4), raw = b.readUInt32LE(a + 8), kind = b.readUInt8(a + 15), data = b.readUInt32LE(a + 16);
        const text = kind === 3 ? strings[data] : raw === 0xffffffff ? undefined : strings[raw], id = ids[name], key = strings[name];
        if (id === 0x0101021b || (!id && key === 'versionCode')) out.versionCode = data;
        else if (id === 0x0101021c || (!id && key === 'versionName')) out.versionName = text ?? '';
        else if (!id && key === 'package') out.package = text ?? '';
      }
      return out;
    }
    at += size;
  }
  throw wrong();
}
function readStrings(b: Buffer): string[] {
  const count = b.readUInt32LE(8), utf8 = (b.readUInt32LE(16) & 0x100) !== 0, start = b.readUInt32LE(20), head = b.readUInt16LE(2);
  if (count > 100_000) throw wrong();
  return Array.from({ length: count }, (_, i) => {
    let p = start + b.readUInt32LE(head + i * 4);
    if (utf8) {
      // Primero el largo en letras y después en bytes. Con el bit alto, ocupa dos.
      p += b.readUInt8(p) & 0x80 ? 2 : 1;
      let n = b.readUInt8(p++);
      if (n & 0x80) n = ((n & 0x7f) << 8) | b.readUInt8(p++);
      return b.toString('utf8', p, p + n);
    }
    let n = b.readUInt16LE(p); p += 2;
    if (n & 0x8000) { n = ((n & 0x7fff) << 16) | b.readUInt16LE(p); p += 2; }
    return b.toString('utf16le', p, p + n * 2);
  });
}

/** Primer certificado del bloque de firma v2 o v3. */
function readCertificate(block: Buffer): Buffer | null {
  let at = 0, best: Buffer | null = null;
  const part = (b: Buffer) => { const n = b.readUInt32LE(0); if (n + 4 > b.length) throw wrong(); return [b.subarray(4, 4 + n), b.subarray(4 + n)] as const; };
  while (at + 12 <= block.length) {
    const n = Number(block.readBigUInt64LE(at)), id = block.readUInt32LE(at + 8);
    if (n < 4 || at + 8 + n > block.length) throw wrong();
    if (id === 0x7109871a || id === 0xf05368c0) {
      const [signers] = part(block.subarray(at + 12, at + 8 + n)), [signer] = part(signers), [signed] = part(signer), [, rest] = part(signed), [certificates] = part(rest), [certificate] = part(certificates);
      // Con las dos, manda v3: es la que mira un Android nuevo.
      if (id === 0xf05368c0 || !best) best = certificate;
    }
    at += 8 + n;
  }
  return best;
}

export async function readApk(path: string): Promise<ApkInfo> {
  const f = await open(path, 'r');
  try {
    const { size } = await f.stat(), tail = await read(f, Math.max(0, size - 65_557), Math.min(size, 65_557)), end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    // El final tiene que cerrar justo: si no, el archivo llegó cortado.
    if (end < 0 || end + 22 > tail.length || end + 22 + tail.readUInt16LE(end + 20) !== tail.length) throw wrong();
    const length = tail.readUInt32LE(end + 12), directory = tail.readUInt32LE(end + 16);
    if (length > MAX_DIRECTORY || directory + length > size) throw wrong();
    const list = await read(f, directory, length);
    let xml: Buffer | null = null;
    for (let p = 0; p + 46 <= list.length && list.readUInt32LE(p) === 0x02014b50;) {
      const n = list.readUInt16LE(p + 28), next = p + 46 + n + list.readUInt16LE(p + 30) + list.readUInt16LE(p + 32);
      if (list.toString('latin1', p + 46, p + 46 + n) === 'AndroidManifest.xml') {
        const method = list.readUInt16LE(p + 10), packed = list.readUInt32LE(p + 20), local = list.readUInt32LE(p + 42);
        if (packed > MAX_MANIFEST) throw wrong();
        const head = await read(f, local, 30), data = await read(f, local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
        xml = method === 8 ? inflateRawSync(data, { maxOutputLength: MAX_MANIFEST }) : data;
        break;
      }
      p = next;
    }
    if (!xml) throw wrong();
    const info = readManifest(xml);
    if (!info.package || !info.versionCode || info.versionCode > 2_100_000_000) throw wrong();
    const foot = directory >= 32 ? await read(f, directory - 24, 24) : null;
    if (foot?.toString('latin1', 8) !== 'APK Sig Block 42') throw new ApkError('SIN_FIRMA', 'El APK no está firmado.');
    const total = Number(foot.readBigUInt64LE(0));
    if (total < 24 || total > MAX_SIGNATURE) throw wrong();
    const certificate = readCertificate(await read(f, directory - total, total - 24));
    if (!certificate) throw new ApkError('SIN_FIRMA', 'El APK no está firmado.');
    return { ...info, versionName: info.versionName || String(info.versionCode), signer: createHash('sha256').update(certificate).digest('hex'), debug: /CN=Android Debug/.test(new X509Certificate(certificate).subject) };
  } catch (e) {
    // Un archivo cortado o armado a mano da lecturas fuera de lugar.
    throw e instanceof ApkError ? e : wrong();
  } finally { await f.close(); }
}
