import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { PhoneState } from '../domain/recorder.ts';
import { autoStart } from './notice.ts';

export const isOnline = (n: Network.NetworkState): boolean | null => n.isInternetReachable ?? n.isConnected ?? null;

/** Lo que no se pueda leer queda en null: es "no se sabe", no "está mal". */
export async function readPhone(full = false): Promise<PhoneState> {
  const ask = <T>(p: Promise<T>): Promise<T | null> => Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(r, 3000, null))]);
  const [fg, bg, services, net, power] = await Promise.all([
    ask(Location.getForegroundPermissionsAsync()), ask(Location.getBackgroundPermissionsAsync()), ask(Location.hasServicesEnabledAsync()), ask(Network.getNetworkStateAsync()), ask(Battery.getPowerStateAsync()),
  ]);
  const [notif, saver] = full ? await Promise.all([ask(Notifications.getPermissionsAsync()), Platform.OS === 'android' ? ask(Battery.isBatteryOptimizationEnabledAsync()) : null]) : [null, null];
  return {
    permission: !fg ? null : !fg.granted ? 'NEGADO' : bg?.granted ? 'SIEMPRE' : 'EN_USO',
    servicesOn: services,
    online: net ? isOnline(net) : null,
    batteryPct: power && power.batteryLevel >= 0 ? Math.round(power.batteryLevel * 100) : null,
    charging: power?.batteryState === Battery.BatteryState.CHARGING || power?.batteryState === Battery.BatteryState.FULL,
    precise: fg?.granted ? isPrecise(fg) : null,
    ...(full ? { notif: notif?.granted ?? null, saver, autostart: autoStart() } : {}),
  };
}

export const isPrecise = (p: Location.LocationPermissionResponse): boolean => (p.android ? p.android.accuracy === 'fine' : p.ios?.accuracy !== 'reduced');
