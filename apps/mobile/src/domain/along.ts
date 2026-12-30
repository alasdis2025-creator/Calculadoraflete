/** Avanza parejo por una línea: 0 = principio, 1 = final. `course` es el rumbo del tramo, o null si la línea no dobla. */
export function along(line: [lon: number, lat: number][]): (x: number) => { lat: number; lon: number; course: number | null } {
  const k = Math.cos((line[0]![1] * Math.PI) / 180), sum = [0];
  for (let i = 1; i < line.length; i++) sum.push(sum[i - 1]! + Math.hypot((line[i]![0] - line[i - 1]![0]) * k, line[i]![1] - line[i - 1]![1]));
  const total = sum.at(-1)!;
  return (x) => {
    const at = Math.min(1, Math.max(0, x)) * total; let i = 1; while (i < line.length - 1 && sum[i]! < at) i++;
    const a = line[i - 1]!, b = line[i]!, l = sum[i]! - sum[i - 1]!, u = l ? Math.min(1, (at - sum[i - 1]!) / l) : 1;
    return { lon: a[0] + (b[0] - a[0]) * u, lat: a[1] + (b[1] - a[1]) * u, course: line.length > 2 && l > 0 ? ((Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI + 360) % 360 : null };
  };
}
/** Lo que falta de una línea desde donde ya está: nunca vuelve atrás a buscar una esquina que pasó. */
export function rest(line: [lon: number, lat: number][], from: [lon: number, lat: number]): [lon: number, lat: number][] {
  const k = Math.cos((from[1] * Math.PI) / 180); let best = Infinity, next = line.length - 1;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, dx = (b[0] - a[0]) * k, dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.min(1, Math.max(0, ((from[0] - a[0]) * k * dx + (from[1] - a[1]) * dy) / l2)) : 0;
    const off = Math.hypot((a[0] - from[0]) * k + dx * t, a[1] - from[1] + dy * t);
    if (off < best) { best = off; next = t > 0 ? i : i - 1; }
  }
  return line.slice(next);
}
