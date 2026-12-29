// Arma APK mínimos según el formato publicado por Android: alcanza para leerlos, no para instalarlos.
import { generateKeyPairSync, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

const der = (tag: number, ...parts: Buffer[]) => { const b = Buffer.concat(parts), n = b.length, len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]; return Buffer.concat([Buffer.from([tag, ...len]), b]); };
const SHA256_RSA = der(0x30, der(6, Buffer.from('2a864886f70d01010b', 'hex')), der(5));
/** Certificado propio con ese nombre, como el que arma keytool. */
export function certificate(cn: string) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }) as { publicKey: KeyObject; privateKey: KeyObject };
  const name = der(0x30, der(0x31, der(0x30, der(6, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from(cn))))), time = (t: string) => der(0x17, Buffer.from(t));
  const body = der(0x30, der(2, Buffer.from([1])), SHA256_RSA, name, der(0x30, time('260101000000Z'), time('490101000000Z')), name, publicKey.export({ type: 'spki', format: 'der' }));
  return der(0x30, body, SHA256_RSA, der(3, Buffer.from([0]), sign('sha256', body, privateKey)));
}
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }, u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }, u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const sized = (...parts: Buffer[]) => { const b = Buffer.concat(parts); return Buffer.concat([u32(b.length), b]); };
const chunk = (type: number, head: Buffer, body: Buffer) => Buffer.concat([u16(type), u16(8 + head.length), u32(8 + head.length + body.length), head, body]);
function manifest(pkg: string, code: number, name: string, utf8: boolean) {
  const strings = ['versionCode', 'versionName', 'manifest', 'package', pkg, name], data: Buffer[] = [], offsets: number[] = []; let at = 0;
  for (const s of strings) { const b = utf8 ? Buffer.concat([Buffer.from([s.length, Buffer.byteLength(s)]), Buffer.from(s), Buffer.from([0])]) : Buffer.concat([u16(s.length), Buffer.from(s, 'utf16le'), u16(0)]); offsets.push(at); at += b.length; data.push(b); }
  while (at % 4) { data.push(Buffer.from([0])); at++; }
  const pool = chunk(1, Buffer.concat([u32(strings.length), u32(0), u32(utf8 ? 0x100 : 0), u32(28 + strings.length * 4), u32(0)]), Buffer.concat([...offsets.map(u32), ...data])), ids = chunk(0x180, Buffer.alloc(0), Buffer.concat([u32(0x0101021b), u32(0x0101021c)]));
  const attr = (n: number, raw: number, kind: number, v: number) => Buffer.concat([u32(-1), u32(n), u32(raw), u16(8), Buffer.from([0, kind]), u32(v)]);
  const tag = chunk(0x102, Buffer.concat([u32(1), u32(-1)]), Buffer.concat([u32(-1), u32(2), u16(20), u16(20), u16(3), u16(0), u16(0), u16(0), attr(0, -1, 0x10, code), attr(1, 5, 3, 5), attr(3, 4, 3, 4)]));
  return chunk(3, Buffer.alloc(0), Buffer.concat([pool, ids, tag]));
}
export function apk(o: { cert: Buffer | null; code: number; name?: string; pkg?: string; utf8?: boolean; stored?: boolean; padding?: number }): Buffer {
  const xml = manifest(o.pkg ?? 'com.alas.fleet.conductor', o.code, o.name ?? `1.${o.code}`, o.utf8 ?? false), files = [{ name: 'classes.dex', raw: Buffer.alloc(o.padding ?? 64, 7), method: 0 }, { name: 'AndroidManifest.xml', raw: xml, method: o.stored ? 0 : 8 }];
  const out: Buffer[] = [], list: Buffer[] = []; let at = 0;
  for (const f of files) {
    const body = f.method ? deflateRawSync(f.raw) : f.raw, name = Buffer.from(f.name), info = Buffer.concat([u16(20), u16(0), u16(f.method), u32(0), u32(0), u32(body.length), u32(f.raw.length), u16(name.length), u16(0)]);
    list.push(Buffer.concat([u32(0x02014b50), u16(20), info, u16(0), u16(0), u16(0), u32(0), u32(at), name]));
    const local = Buffer.concat([u32(0x04034b50), info, name, body]); out.push(local); at += local.length;
  }
  if (o.cert) {
    const signed = Buffer.concat([sized(sized(u32(0x0103), sized(Buffer.alloc(32)))), sized(sized(o.cert)), sized()]), value = sized(sized(sized(signed), sized(), sized())), pair = Buffer.concat([u64(value.length + 4), u32(0x7109871a), value]), size = pair.length + 24;
    const block = Buffer.concat([u64(size), pair, u64(size), Buffer.from('APK Sig Block 42')]); out.push(block); at += block.length;
  }
  const directory = Buffer.concat(list);
  return Buffer.concat([...out, directory, u32(0x06054b50), u16(0), u16(0), u16(2), u16(2), u32(directory.length), u32(at), u16(0)]);
}
