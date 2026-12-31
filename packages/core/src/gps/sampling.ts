import type { TrackingConfig } from '../types.ts';

/** Segundos hasta la próxima captura. */
export function nextIntervalS(s: { speedKmh: number | null; accuracyM: number | null; batteryPct: number | null; charging: boolean }, cfg: TrackingConfig): number {
  // Sin velocidad confiable se captura como en movimiento: es peor perder recorrido que gastar batería.
  const unreliable = s.speedKmh === null || (s.accuracyM !== null && s.accuracyM > cfg.maxAccuracyM);
  const base = !unreliable && s.speedKmh! < cfg.stopSpeedKmh ? cfg.stoppedIntervalS : cfg.movingIntervalS;
  if (s.charging || s.batteryPct === null || s.batteryPct > cfg.lowBatteryPct) return base;
  // El ahorro no puede espaciar tanto los puntos que cada intervalo se lea como hueco de señal.
  return Math.min(base * Math.max(1, cfg.lowBatteryFactor), Math.max(base, 0.75 * cfg.gapS));
}

/** `attempt` desde 0. Entre la mitad y el total del retraso exponencial, para que los teléfonos no reintenten a la vez. */
export function retryDelayS(attempt: number, cfg: Pick<TrackingConfig, 'syncRetryBaseS' | 'syncRetryMaxS'>, rand: number): number {
  const full = Math.min(cfg.syncRetryMaxS, cfg.syncRetryBaseS * 2 ** Math.min(30, Math.max(0, Math.floor(attempt))));
  return full * (0.5 + 0.5 * rand);
}
