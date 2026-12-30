import { Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import type { NeedId } from '../domain/ready.ts';
import { askBattery, openAutoStart } from './notice.ts';

/** Android deja de mostrar el cartel después de dos negativas: ahí solo queda la pantalla del sistema. */
const ask = async (get: () => Promise<{ canAskAgain: boolean }>, request: () => Promise<unknown>): Promise<unknown> => ((await get()).canAskAgain ? request() : Linking.openSettings());

/** Lleva directo a lo que resuelve cada falta. */
export async function resolveNeed(id: NeedId): Promise<void> {
  switch (id) {
    case 'GPS':
      if (Platform.OS !== 'android') { await Linking.openSettings(); return; }
      // Primero el cartel de Google, que lo enciende sin salir de la app.
      await Location.enableNetworkProviderAsync().catch(() => Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS')); return;
    case 'PERMISO': await ask(Location.getForegroundPermissionsAsync, Location.requestForegroundPermissionsAsync); return;
    case 'PRECISION': await Linking.openSettings(); return;
    case 'SIEMPRE': await ask(Location.getBackgroundPermissionsAsync, Location.requestBackgroundPermissionsAsync); return;
    case 'AVISOS': await ask(Notifications.getPermissionsAsync, Notifications.requestPermissionsAsync); return;
    // Primero el cartel de un solo toque; si el teléfono no lo tiene, la lista del sistema.
    case 'BATERIA': if (askBattery()) return; await Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => Linking.openSettings()); return;
    case 'INICIO': if (!openAutoStart()) await Linking.openSettings(); return;
  }
}
