// Código QR de un enlace, según ISO/IEC 18004: bytes, corrección M, versiones 1 a 6 (hasta 106 letras).
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x << 1 ^ (x & 128 ? 285 : 0); }
/** Por versión: códigos en total, de corrección por bloque y bloques. */
const SIZES = [[26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4]] as const;

function correction(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = [...gen, 0]; gen.forEach((g, j) => { if (g) next[j + 1]! ^= EXP[LOG[g]! + i]!; }); gen = next; }
  const rest = [...data, ...Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const lead = rest[i]!; if (lead) for (let j = 1; j <= n; j++) if (gen[j]) rest[i + j]! ^= EXP[LOG[gen[j]!]! + LOG[lead]!]!; }
  return rest.slice(data.length);
}
const MASKS: ((y: number, x: number) => boolean)[] = [(y, x) => (y + x) % 2 === 0, (y) => y % 2 === 0, (_, x) => x % 3 === 0, (y, x) => (y + x) % 3 === 0, (y, x) => ((y >> 1) + Math.floor(x / 3)) % 2 === 0, (y, x) => (y * x) % 2 + (y * x) % 3 === 0, (y, x) => ((y * x) % 2 + (y * x) % 3) % 2 === 0, (y, x) => ((y + x) % 2 + (y * x) % 3) % 2 === 0];

/** Qué tan difícil es de leer: rayas largas, bloques, dibujos parecidos a las esquinas y desbalance. */
function penalty(m: boolean[][]): number {
  const n = m.length; let p = 0, dark = 0;
  for (const g of [m, m.map((_, i) => m.map((r) => r[i]!))]) for (const row of g) {
    for (let i = 0, run = 1; i < n; i++) { if (i + 1 < n && row[i + 1] === row[i]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
    const s = row.map(Number).join('');
    for (let i = 0; i + 11 <= n; i++) { const w = s.slice(i, i + 11); if (w === '10111010000' || w === '00001011101') p += 40; }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { if (m[y]![x]) dark++; if (y + 1 < n && x + 1 < n && m[y]![x] === m[y]![x + 1] && m[y]![x] === m[y + 1]![x] && m[y]![x] === m[y + 1]![x + 1]) p += 3; }
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

/** Cuadrados negros por fila, sin margen. Null si el texto no entra. */
export function qr(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)], v = SIZES.findIndex(([all, ec, blocks]) => all - ec * blocks - 2 >= bytes.length);
  if (v < 0) return null;
  const [all, ec, blocks] = SIZES[v]!, room = all - ec * blocks, n = 21 + v * 4;
  const bits = ['0100', bytes.length.toString(2).padStart(8, '0'), ...bytes.map((b) => b.toString(2).padStart(8, '0')), '0000'].join(''), data = Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
  for (let i = 0; data.length < room; i++) data.push(i % 2 ? 17 : 236);
  // En estas versiones todos los bloques miden lo mismo.
  const size = room / blocks, parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size)), codes = parts.map((d) => correction(d, ec));
  const stream = [...Array.from({ length: size }, (_, i) => parts.map((d) => d[i]!)).flat(), ...Array.from({ length: ec }, (_, i) => codes.map((c) => c[i]!)).flat()];

  const base = Array.from({ length: n }, () => Array<boolean>(n).fill(false)), fixed = base.map((r) => [...r]);
  const put = (y: number, x: number, on: boolean) => { if (y >= 0 && x >= 0 && y < n && x < n) { base[y]![x] = on; fixed[y]![x] = true; } };
  for (let i = 0; i < n; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
  const square = (cy: number, cx: number, reach: number) => { for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) { const d = Math.max(Math.abs(y), Math.abs(x)); put(cy + y, cx + x, reach === 4 ? d !== 2 && d !== 4 : d !== 1); } };
  square(3, 3, 4); square(3, n - 4, 4); square(n - 4, 3, 4);
  if (v) square(n - 7, n - 7, 2);
  const format = (m: boolean[][], mask: number) => {
    let r = mask << 10; for (let i = 14; i >= 10; i--) if (r >> i & 1) r ^= 0x537 << (i - 10);
    const f = (mask << 10 | r) ^ 0x5412, on = (i: number) => (f >> i & 1) === 1, set = (y: number, x: number, i: number) => { m[y]![x] = on(i); fixed[y]![x] = true; };
    for (let i = 0; i < 15; i++) {
      if (i < 6) set(i, 8, i); else if (i < 8) set(i + 1, 8, i); else if (i === 8) set(8, 7, i); else set(8, 14 - i, i);
      if (i < 8) set(8, n - 1 - i, i); else set(n - 15 + i, 8, i);
    }
    m[n - 8]![8] = true; fixed[n - 8]![8] = true;
  };
  format(base, 0);
  let k = 0;
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < n; i++) for (const x of [right, right - 1]) { const y = up ? n - 1 - i : i; if (!fixed[y]![x]) { base[y]![x] = ((stream[k >> 3] ?? 0) >> (7 - (k & 7)) & 1) === 1; k++; } }
  }
  let best: boolean[][] | null = null, least = Infinity;
  MASKS.forEach((mask, i) => { const m = base.map((row, y) => row.map((on, x) => (fixed[y]![x] ? on : on !== mask(y, x)))); format(m, i); const p = penalty(m); if (p < least) { least = p; best = m; } });
  return best;
}
