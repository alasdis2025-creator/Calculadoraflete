import { useMedia } from './kit.tsx';

/** Pantalla de teléfono: menú abajo y controles al alcance del pulgar. */
export const usePhone = () => useMedia('(max-width: 767px)');
/** Lugar del menú de abajo donde el mapa pone su botón principal. */
export const ACTION = 'accion-movil';
/** Toque corto, donde el teléfono lo permite. */
export const tap = () => { try { navigator.vibrate?.(8); } catch { /* sin vibración */ } };
