/** Error con un mensaje corto que se puede mostrar. Cualquier otro se muestra con un texto general y va a la consola. */
export class AppError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
