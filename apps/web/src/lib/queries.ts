import { useMemo } from 'react';
import { useInfiniteQuery, useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, useMe } from './session.tsx';
import { ApiError, type Params } from './api.ts';
import { deviceId } from './tracker.ts';
import type { Dashboard, DeviceRow, Driver, LiveTruck, Page, PlaceRow, Provider, RouteRow, Settings, StartOptions, TariffRow, Trail, Truck, TruckSize, UserRow } from './types.ts';

interface Catalogs { providers: Provider; trucks: Truck; drivers: Driver; places: PlaceRow; routes: RouteRow; tariffs: TariffRow; users: UserRow; devices: DeviceRow }
export type CatalogName = keyof Catalogs;
/** Lista completa de un maestro. Se comparte entre pantallas. */
export const useCatalog = <K extends CatalogName>(name: K, enabled = true) => useQuery({
  queryKey: ['catalog', name], staleTime: 60_000, enabled,
  queryFn: ({ signal }) => (name === 'users' ? api.get<Page<Catalogs[K]>>('/users', undefined, signal).then((r) => r.items) : api.all<Catalogs[K]>(`/${name}`, undefined, signal)),
});
export const useOptions = <T extends { id: string }>(rows: T[] | undefined, label: (r: T) => string) => useMemo(() => (rows ?? []).map((r) => ({ value: r.id, label: label(r) })), [rows]); // eslint-disable-line react-hooks/exhaustive-deps

export const useDashboard = (enabled = true) => useQuery({ queryKey: ['dashboard'], enabled: useMe().can('dashboard.view') && enabled, refetchInterval: 30_000, queryFn: ({ signal }) => api.get<Dashboard>('/dashboard', undefined, signal) });
export function useSettings() { const me = useMe(); return useQuery({ queryKey: ['settings'], enabled: me.can('params.view'), staleTime: 60_000, queryFn: ({ signal }) => api.get<Settings>('/settings', undefined, signal) }); }

/** Camiones, conductores y viajes programados para salir. Se pide de nuevo cada vez: otro teléfono pudo tomar un camión. */
export const useStartOptions = (enabled: boolean) => useQuery({ queryKey: ['start-options'], enabled, staleTime: 0, refetchInterval: 10_000, queryFn: ({ signal }) => api.get<StartOptions>('/trips/start-options', { deviceId: deviceId() }, signal) });

/** Recorridos de los viajes en curso. Una API que todavía no los tiene equivale a ninguno. */
export function useTrails() {
  const me = useMe();
  return useQuery({
    queryKey: ['live-tracks'], enabled: me.can('live.view'), refetchInterval: 30_000,
    queryFn: ({ signal }) => api.get<{ items: Trail[] }>('/live/tracks', undefined, signal).then((r) => r.items).catch((e: unknown) => { if (e instanceof ApiError && e.status === 404) return []; throw e; }),
  });
}

interface SizeChange { id: string; size: TruckSize }
const SIZE_KEY = ['truck-size'];
/** Cambia el tamaño de un camión. Los cambios van de a uno: gana el último que se tocó. */
export function useSaveSize() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: SIZE_KEY, scope: { id: 'truck-size' }, mutationFn: ({ id, size }: SizeChange) => api.patch(`/trucks/${id}`, { size }),
    onSuccess: async (_, { id, size }) => {
      // Una consulta que salió antes del cambio traería el tamaño viejo.
      await qc.cancelQueries({ queryKey: ['live'] });
      qc.setQueryData<LiveTruck[]>(['live'], (old) => old?.map((t) => (t.truckId === id ? { ...t, size } : t)));
      void refresh(qc, 'live', 'catalog');
    },
  });
}
export const useSavingSizes = () => useMutationState({ filters: { mutationKey: SIZE_KEY, status: 'pending' }, select: (m) => m.state.variables as SizeChange });

/** Lista por páginas; `rows` junta lo ya traído. Se refresca sola mientras no se haya bajado mucho: refrescar pide todas las páginas. */
export function usePaged<T extends { id: string | number }>(path: string, params: Params, opts: { refetchMs?: number; enabled?: boolean } = {}) {
  const q = useInfiniteQuery({
    queryKey: [path, params], initialPageParam: null as string | null, enabled: opts.enabled ?? true,
    queryFn: ({ pageParam, signal }) => api.get<Page<T>>(path, { ...params, limit: 100, cursor: pageParam }, signal),
    getNextPageParam: (p) => p.nextCursor, refetchInterval: (x) => (opts.refetchMs && (x.state.data?.pages.length ?? 0) <= 2 ? opts.refetchMs : false),
  });
  // Si entró algo nuevo entre una página y la siguiente, la API repite filas: queda una sola.
  const rows = useMemo(() => q.data && [...new Map(q.data.pages.flatMap((p) => p.items).map((r) => [r.id, r])).values()], [q.data]);
  return { rows, pages: q.data?.pages, error: q.error, retry: () => (q.isFetchNextPageError ? q.fetchNextPage() : q.refetch()), hasMore: q.hasNextPage, loadMore: q.fetchNextPage, loadingMore: q.isFetchingNextPage };
}

/** Después de cambiar algo se vuelve a pedir todo lo que pudo cambiar con eso. */
export const refresh = (qc: QueryClient, ...keys: string[]) => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));
