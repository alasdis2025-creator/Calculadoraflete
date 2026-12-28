export class ApiError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
export const bad = (code: string, m: string) => new ApiError(400, code, m);
export const conflict = (code: string, m: string) => new ApiError(409, code, m);
export const notFound = (what: string) => new ApiError(404, 'NO_ENCONTRADO', `No se encontró ${what}.`);
