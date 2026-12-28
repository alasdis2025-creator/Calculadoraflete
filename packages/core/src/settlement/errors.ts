export type SettlementErrorCode =
  | 'KM_INVALIDO' | 'PRECIO_INVALIDO' | 'MONEDA_INVALIDA' | 'ADICIONAL_INVALIDO' | 'TOTAL_NEGATIVO'
  | 'FECHA_INVALIDA' | 'DISTANCIA_INVALIDA' | 'CONFIGURACION_INVALIDA';

/** Entrada que no se puede calcular sin adivinar. `code` es estable para la API; `message` se puede mostrar. */
export class SettlementError extends Error {
  readonly code: SettlementErrorCode;
  constructor(code: SettlementErrorCode, message: string) {
    super(message);
    this.name = 'SettlementError';
    this.code = code;
  }
}
