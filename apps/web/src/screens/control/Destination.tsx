import { useRef, useState } from 'react';
import { MapPin, MapPinned, X } from 'lucide-react';
import { sameName } from '@alas/core/links';
import { GEO_KIND, useGeoSearch } from '../../lib/geo.ts';
import { api } from '../../lib/session.tsx';
import { Button, IconButton, Input, useDebounced } from '../../ui/kit.tsx';
import { useTracker } from '../../lib/tracker.ts';

export interface Spot { lat: number; lon: number }
/** Destino que no es un lugar de ALAS: se busca, se toca en el mapa o queda solo escrito. Con ubicación se ve en el mapa y avisa al llegar. */
export function DestinationPicker({ text, spot, onChange, onPickOnMap }: { text: string; spot: Spot | null; onChange: (text: string, spot: Spot | null) => void; onPickOnMap: (done: (s: Spot) => void) => void }) {
  const { fix } = useTracker(), [typing, setTyping] = useState(false), q = useDebounced(text.trim().toLowerCase(), 200), found = useGeoSearch(typing && !spot ? q : '', () => fix), items = typing && !spot && q.length >= 2 ? found.data?.items.slice(0, 5) ?? [] : [];
  const now = useRef(spot); now.current = spot;
  const onMap = () => onPickOnMap((at) => {
    setTyping(false);
    if (sameName(text, spot, at)) { onChange(text, at); return; }
    onChange('Punto en el mapa', at);
    // Con nombre se entiende en los reportes; sin respuesta queda como punto.
    void api.get<{ item: { name: string } | null }>('/geo/near', { lat: at.lat, lon: at.lon }).then(({ item }) => { if (item && now.current === at) onChange(`Cerca de ${item.name}`, at); }, () => undefined);
  });
  if (spot) return <div className="flex min-h-12 items-center gap-2.5 rounded-xl bg-brand-50 pl-3 pr-1 ring-1 ring-inset ring-brand-300"><MapPinned size={18} aria-hidden className="shrink-0 text-brand-700" /><b className="min-w-0 flex-1 truncate text-body font-semibold text-ink-900">{text}</b><Button small kind="ghost" className="shrink-0" icon={<MapPin size={15} aria-hidden />} onClick={onMap}>Mover</Button><IconButton label="Quitar destino" onClick={() => { onChange('', null); }}><X size={16} aria-hidden /></IconButton></div>;
  return (
    <div>
      <div className="flex gap-2"><Input aria-label="Buscar destino" placeholder="Ciudad o calle" maxLength={200} autoComplete="off" value={text} onChange={(e) => { setTyping(true); onChange(e.target.value, null); }} /><Button className="shrink-0" icon={<MapPin size={16} aria-hidden />} onClick={onMap}>En el mapa</Button></div>
      {items.length > 0 && <ul aria-label="Resultados" className="mt-1.5 rounded-xl border border-ink-100 p-1">{items.map((p) => <li key={p.id}><button type="button" onClick={() => { setTyping(false); onChange(p.name, { lat: p.lat, lon: p.lon }); }} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-tint"><MapPin size={16} aria-hidden className="shrink-0 text-brand-600" /><span className="min-w-0"><b className="block truncate text-body font-semibold text-ink-900">{p.name}</b><span className="block truncate text-meta text-ink-500">{[GEO_KIND[p.kind], p.detail].filter(Boolean).join(' · ')}</span></span></button></li>)}</ul>}
    </div>
  );
}
