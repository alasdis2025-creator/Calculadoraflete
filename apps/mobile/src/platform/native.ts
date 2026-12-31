import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { TripNotice } from '../domain/notice.ts';

/** Módulo propio, en `modules/aviso-viaje`. En iPhone no existe. */
interface Native {
  mostrar(n: TripNotice): boolean; pedirBateria(): boolean; inicioAutomatico(): boolean | null; abrirInicioAutomatico(): boolean;
  /** Versión del navegador interno, que dibuja el panel. */ visor?(): number;
  /** Notas seguidas: frecuencia, inicio, duración y volumen de cada una. */ sonar?(notas: number[]): void;
  derivar?(clave: string, sal: string, vueltas: number): Promise<string | null>;
}
export const native = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('AvisoViaje') : null;
