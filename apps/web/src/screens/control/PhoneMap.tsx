// Botones del mapa en el teléfono: una columna a la derecha, a mano del pulgar.
import { useState } from 'react';
import { House, Layers, LocateFixed } from 'lucide-react';
import { cx } from '../../ui/kit.tsx';
import { Dialog } from '../../ui/dialog.tsx';
import { MapOptions } from '../../ui/MapOptions.tsx';
import { Appear } from '../../ui/motion.tsx';
import { Round } from '../../ui/phone-kit.tsx';
import { tap } from '../../ui/phone.ts';
import { FollowButton } from './Drive.tsx';
import { PoiList } from './Explorer.tsx';

export function MapButtons({ hidden, follow, onFollow, onHome, onMe }: { hidden: boolean; follow: boolean | null; onFollow: () => void; onHome: () => void; /** Se sabe dónde está el teléfono. */ onMe: (() => void) | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div data-in="right" inert={hidden} className={cx('sobre-hoja absolute right-4 z-10 flex flex-col items-center gap-2.5', hidden && 'opacity-0')}>
        {follow !== null && <Appear from={{ y: 20, scale: 0.4 }}><FollowButton on={follow} onClick={() => { tap(); onFollow(); }} /></Appear>}
        <Round label="Mapa y capas" icon={Layers} onClick={() => setOpen(true)} />
        {onMe ? <Round label="Mi ubicación" icon={LocateFixed} onClick={onMe} /> : <Round label="Ver todo el mapa" icon={House} onClick={onHome} />}
      </div>
      {open && <Dialog title="Mapa" icon={<Layers size={19} />} onClose={() => setOpen(false)}><div className="min-h-0 overflow-y-auto px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-2"><MapOptions /><PoiList /></div></Dialog>}
    </>
  );
}
