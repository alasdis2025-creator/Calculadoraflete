export interface SseEvent { event: string; data: string }

/** Lector incremental de Server-Sent Events: acepta trozos cortados en cualquier lado y fin de línea \n, \r\n o \r. */
export function createSseParser(onEvent: (e: SseEvent) => void): (chunk: string) => void {
  let buffer = '', event = '', data: string[] = [];
  const line = (l: string) => {
    if (l === '') { if (data.length) onEvent({ event: event || 'message', data: data.join('\n') }); event = ''; data = []; return; }
    if (l.startsWith(':')) return; // latido
    const i = l.indexOf(':');
    const field = i < 0 ? l : l.slice(0, i), value = i < 0 ? '' : l.slice(i + 1).replace(/^ /, '');
    if (field === 'event') event = value; else if (field === 'data') data.push(value);
  };
  return (chunk) => {
    buffer += chunk;
    for (;;) {
      const m = /\r\n|\n|\r/.exec(buffer);
      // Un \r al final puede ser la mitad de un \r\n: se espera al próximo trozo.
      if (!m || (m[0] === '\r' && m.index === buffer.length - 1)) return;
      line(buffer.slice(0, m.index));
      buffer = buffer.slice(m.index + m[0].length);
    }
  };
}

export interface StreamOptions {
  open: (signal: AbortSignal) => Promise<Response>;
  onEvent: (e: SseEvent) => void;
  onState: (connected: boolean) => void;
  /** true = no reintentar (sesión vencida o sin permiso). */
  isFatal: (e: unknown) => boolean;
  /** Sin un solo byte por este tiempo, la conexión se da por muerta. */
  silenceMs?: number;
  rand?: () => number;
}
export const backoffMs = (attempt: number, rand: number) => Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 10)) * (0.5 + rand / 2);

/** Mantiene abierto el canal en vivo y reconecta solo. Devuelve cómo cerrarlo. */
export function keepStream(o: StreamOptions): () => void {
  const stop = new AbortController();
  const silence = o.silenceMs ?? 60_000;
  const wait = (ms: number) => new Promise<void>((r) => { const t = setTimeout(done, ms); function done() { clearTimeout(t); stop.signal.removeEventListener('abort', done); r(); } stop.signal.addEventListener('abort', done); });
  void (async () => {
    let attempt = 0;
    while (!stop.signal.aborted) {
      const conn = new AbortController();
      const abort = () => conn.abort();
      stop.signal.addEventListener('abort', abort);
      let watchdog = setTimeout(abort, silence);
      const alive = () => { clearTimeout(watchdog); watchdog = setTimeout(abort, silence); };
      try {
        const res = await o.open(conn.signal);
        if (!res.body) throw new Error('sin cuerpo');
        alive();
        o.onState(true);
        const reader = res.body.getReader(), dec = new TextDecoder(), feed = createSseParser(o.onEvent);
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          attempt = 0;
          alive();
          feed(dec.decode(value, { stream: true }));
        }
      } catch (e) {
        if (!stop.signal.aborted && o.isFatal(e)) { o.onState(false); return; }
      } finally { clearTimeout(watchdog); stop.signal.removeEventListener('abort', abort); }
      if (stop.signal.aborted) return;
      o.onState(false);
      await wait(backoffMs(attempt++, (o.rand ?? Math.random)()));
    }
  })();
  return () => stop.abort();
}
