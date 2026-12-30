import * as Notifications from 'expo-notifications';

const ID = 'alas-falta-enviar', EVERY_S = 30 * 60;
/** null: recién abre y no se sabe si quedó un aviso de antes. */
let armed: boolean | null = null;

/**
 * Terminado el viaje se apaga el seguimiento, que era lo que mantenía viva la app: si no había señal, nadie envía hasta que la abran.
 * Queda un aviso programado mientras haya algo sin enviar. En viaje no hace falta: la app sigue despierta y envía sola.
 */
export async function remindUnsent(waiting: boolean): Promise<void> {
  if (armed === waiting) return;
  armed = waiting;
  if (!waiting) {
    await Notifications.cancelScheduledNotificationAsync(ID).catch(() => {});
    await Notifications.dismissNotificationAsync(ID).catch(() => {});
    return;
  }
  await Notifications.scheduleNotificationAsync({
    identifier: ID, content: { title: 'Falta enviar tu viaje', body: 'Abrí la app con internet.' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: EVERY_S, repeats: true, channelId: 'avisos' },
  });
}
